const { randomUUID } = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const { UniqueConstraintError, Op } = require('sequelize');
const { StatusCodes } = require('http-status-codes');
const { Booking, Flight, BookingConfirmation, sequelize } = require('../models');
const BookingRepository = require('../repositories/booking-repository');
const axios = require('axios');
const { ServerConfig } = require('../config');
const AppError = require('../utils/errors/app-error');
const { BOOKED, CANCELLED, INITIATED, PENDING } = require('../utils/common/enums').BOOKING_STATUS;

const stripe = require('./stripe-payment');
const { paymentAccount, paymentTotal } = require('./itinerary');
const bookings = new BookingRepository();

const HOLD_MS = 5 * 60 * 1000;

function validateKey(key) {
    if (typeof key !== 'string' || !/^[!-~]{1,255}$/.test(key)) {
        throw new AppError('Invalid x-idempotency-key', StatusCodes.BAD_REQUEST);
    }
}

function validateId(value, name) {
    if (!Number.isSafeInteger(value) || value <= 0 || value > 2147483647) {
        throw new AppError(name + ' must be a positive integer', StatusCodes.BAD_REQUEST);
    }
}

function journeyDetails(body) {
    const { flightIds, passengers, phone, email } = body || {};
    const validName = value => typeof value === 'string' && value.trim() && value.length <= 80;
    if (!Array.isArray(flightIds) || ![1, 2].includes(flightIds.length) ||
        flightIds.some(id => !Number.isSafeInteger(id) || id < 1) || new Set(flightIds).size !== flightIds.length ||
        !Array.isArray(passengers) || !passengers.length || passengers.length > 9 ||
        passengers.some(p => !p || !validName(p.firstName) || !validName(p.lastName) ||
            !['Adult', 'Child', 'Infant'].includes(p.type)) ||
        !passengers.some(p => p.type === 'Adult') ||
        typeof email !== 'string' || email.length > 254 || !/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@]+$/.test(email) ||
        typeof phone !== 'string' || !/^\+?[0-9]{7,15}$/.test(phone)) {
        throw new AppError('Check flight, passenger and contact details.', 400);
    }
    return { flightIds, ...(body.seats === undefined ? {} : { seats: body.seats }), passengers: passengers.map(({firstName, lastName, type}) => ({
        firstName: firstName.trim(), lastName: lastName.trim(), type
    })), email, phone };
}

async function checkout(body, userId, key) {
    validateKey(key);
    if (key.length > 200) throw new AppError('Checkout key is too long', 400);
    const details = journeyDetails(body);
    const { flightIds, passengers } = details;
    const keys = flightIds.map((_, i) => 'checkout:' + key + ':' + i);
    const journey = { ...details, id: randomUUID() };
    // Commit both pending operations together before making any inventory requests.
    let legs;
    try {
        legs = await sequelize.transaction(async transaction => {
            // Serialize seat claims before taking the first consistent read of active holds.
            const flights = await Flight.findAll({
                where: { id: flightIds }, order: [['id', 'ASC']], transaction, lock: transaction.LOCK.UPDATE
            });
            const existing = await Booking.findOne({ where: { reservationKey: keys[0] }, transaction });
            if (existing) return null;
            const [out, back] = flightIds.map(id => flights.find(f => f.id === id));
            if (flights.length !== flightIds.length || flights.some(f => +f.departureTime <= Date.now()) ||
                (back && (out.departureAirportId !== back.arrivalAirportId ||
                    out.arrivalAirportId !== back.departureAirportId || back.departureTime <= out.arrivalTime))) {
                throw new AppError('Recheck your itinerary.', 409);
            }
            await require('./seat-map').checkSeats(back ? [out, back] : [out], details, transaction);
            const records = [];
            for (const [index, flightId] of flightIds.entries()) {
                records.push(await Booking.create({ userId, flightId, journey,
                    reservationKey: keys[index], noOfSeats: passengers.length,
                    totalCost: 0, seatState: 'reserve_pending' }, { transaction }));
            }
            if (records.length === 2) {
                const bookingIds = records.map(record => record.id);
                for (const record of records) {
                    await record.update({ journey: { ...journey, bookingIds } }, { transaction });
                }
            }
            return records;
        });
    } catch (error) {
        if (!(error instanceof UniqueConstraintError)) throw error;
    }
    if (!legs) {
        legs = await Booking.findAll({ where: { userId, reservationKey: keys }, order: [['id','ASC']] });
        if (legs.length !== flightIds.length || legs.some(leg => {
            const { id, bookingIds, total, split, ...original } = leg.journey || {};
            return !id || id !== legs[0].journey.id || !isDeepStrictEqual(original, details);
        })) {
            throw new AppError('Checkout key already used for a different request.', 409);
        }
    }
    for (const leg of legs) {
        if (leg.seatState === 'reserve_pending') await syncSeats(leg);
        if (leg.seatState === 'rejected') {
            await cancelBookking(leg.id);
            throw new AppError('One flight is unavailable. The other hold has been cancelled.', 409);
        }
    }
    return Promise.all(legs.map(leg => getOwnedBooking(leg.id, userId)));
}

function replayReservation(booking, data) {
    if (booking.userId !== data.userId || booking.flightId !== data.flightId ||
        booking.noOfSeats !== data.noOfSeats) {
        throw new AppError('Reservation key already used for another request', StatusCodes.CONFLICT);
    }
    return booking;
}

async function createBooking(data, reservationKey) {
    const { flightId, userId, noOfSeats } = data;
    validateId(flightId, 'flightId');
    validateId(userId, 'userId');
    validateId(noOfSeats, 'noOfSeats');
    if (reservationKey !== undefined) validateKey(reservationKey);

    let booking;
    try {
        // Commit the operation before the first HTTP request. The booking ID is its stable key.
        booking = await Booking.create({ flightId, userId, noOfSeats, reservationKey,
            totalCost: 0, seatState: 'reserve_pending' });
    } catch (error) {
        if (!reservationKey || !(error instanceof UniqueConstraintError)) throw error;
        const existing = await bookings.findByKey('reservationKey', reservationKey);
        if (!existing) throw error;
        booking = replayReservation(existing, data);
    }
    if (booking.seatState === 'reserve_pending') await syncSeats(booking);
    if (booking.seatState === 'rejected') {
        const [code, message] = booking.seatFailure.split('|');
        throw new AppError(message, Number(code));
    }
    return booking;
}

async function syncSeats(booking) {
    const state = booking.seatState;
    const reserve = state === 'reserve_pending';
    if (!reserve && state !== 'release_pending') return;
    if (reserve && isExpired(booking)) {
        await cancelBookking(booking.id, true);
        return booking.reload();
    }
    const action = reserve ? 'reserve' : 'release';
    let changes;
    try {
        const { data } = await axios.post(ServerConfig.FLIGHT_SERVICE_URL + '/api/v1/internal/seats/' + action, {
            bookingId: booking.id, flightId: booking.flightId, noOfSeats: booking.noOfSeats
        }, {
            headers: { 'x-flight-service-token': process.env.FLIGHT_SERVICE_TOKEN },
            timeout: 2500, maxRedirects: 0, proxy: false
        });
        if (reserve && Number.isInteger(data.totalCost) && data.totalCost > 0 && data.stripeAccountId) {
            changes = { seatState: 'held', totalCost: data.totalCost, stripeAccountId: data.stripeAccountId };
        } else if (!reserve && data.released === true) {
            changes = { seatState: 'released' };
        }
    } catch (error) {
        const response = error.response;
        if (reserve && [400, 404, 409].includes(response?.status) && response.data?.message) {
            changes = { status: CANCELLED, seatState: 'rejected',
                seatFailure: response.status + '|' + response.data.message };
        }
    }
    // A cancellation can win while the reserve request is in flight.
    await Booking.update(changes || { updatedAt: new Date() }, {
        where: { id: booking.id, seatState: state }, silent: !changes
    });
    await booking.reload();
    if (booking.seatState === 'reserve_pending') {
        throw new AppError('Flight service unavailable. Retry with the same reservation key', 503);
    }
}

function isExpired(booking) {
    return Date.now() - booking.createdAt.getTime() >= HOLD_MS;
}

async function releaseSeats(booking, transaction, includeBooked = false) {
    if (booking.status !== INITIATED && booking.status !== PENDING &&
        !(includeBooked && booking.status === BOOKED)) return false;
    const changes = { status: CANCELLED, seatState: 'release_pending' };
    if (booking.status === BOOKED && booking.stripeIntentId) changes.paymentStatus = 'refund_due';
    if (booking.paymentStatus === PENDING) changes.paymentStatus = CANCELLED;
    await booking.update(changes, { transaction });
    return true;
}

// Only new round trips carry bookingIds. Older reservations keep their original billing.
async function groupFor(booking, transaction) {
    const ids = booking.journey?.bookingIds;
    if (!ids) return [booking];
    const legs = await Booking.findAll({
        where: { id: ids, userId: booking.userId }, order: [['id', 'ASC']],
        transaction, lock: transaction.LOCK.UPDATE
    });
    if (legs.length !== 2 || legs.some(leg => leg.journey?.id !== booking.journey.id)) {
        throw new AppError('Incomplete round trip', 409);
    }
    return legs;
}

async function lockedGroup(id, transaction, userId) {
    const record = await Booking.findByPk(id, { transaction });
    if (!record || (userId && record.userId !== userId)) throw new AppError('Booking not found', 404);
    // All operations lock the same rows in the same order, even when called through the return leg.
    if (record.journey?.bookingIds) return groupFor(record, transaction);
    return [await bookings.get(id, transaction)];
}

async function releaseGroup(legs, transaction, includeBooked = false) {
    for (const leg of legs) {
        if (!await releaseSeats(leg, transaction, includeBooked)) continue;
        if (leg.transferState === 'pending') await leg.update({ transferState: null }, { transaction });
        if (['sending', 'sent'].includes(leg.transferState)) {
            await leg.update({ transferState: 'reverse_due' }, { transaction });
        }
    }
}

async function makePayment(data, paymentKey) {
    validateId(data.bookingId, 'bookingId');
    validateId(data.userId, 'userId');
    validateKey(paymentKey);
    let result;
    try {
        result = await sequelize.transaction(async transaction => {
            const legs = await lockedGroup(data.bookingId, transaction);
            const [booking] = legs;
            const total = legs.reduce((sum, leg) => sum + leg.totalCost, 0);
            if (booking.userId !== data.userId || total !== data.totalCost) {
                throw new AppError('Payment user or amount does not match booking', 400);
            }
            if (legs.some(leg => leg.status === CANCELLED)) return null;
            if (booking.paymentKey && booking.paymentKey !== paymentKey) {
                throw new AppError('Booking already has a payment', 409);
            }
            if (booking.status === BOOKED) return { status: BOOKED };
            if (legs.some(isExpired)) {
                await releaseGroup(legs, transaction);
                return legs;
            }
            if (legs.some(leg => leg.seatState !== 'held' || leg.totalCost <= 0)) {
                throw new AppError('Reservation is still pending', 409);
            }
            if (legs.some(leg => !leg.stripeAccountId) && !booking.stripeIntentId) {
                throw new AppError('Booking has no selling airline', 409);
            }
            if (!booking.paymentKey) {
                const split = legs.some(leg => leg.stripeAccountId !== booking.stripeAccountId);
                if (legs.length > 1) {
                    for (const leg of legs) {
                        await leg.update({ journey: { ...leg.journey, total, split } }, { transaction });
                    }
                }
                await booking.update({ paymentKey }, { transaction });
            }
            const intent = await stripe.start(booking, transaction, legs);
            verifyIntent(booking, intent);
            if (!intent.client_secret) throw new AppError('Stripe client secret unavailable', 502);
            if (!booking.stripeIntentId) {
                await booking.update({ stripeIntentId: intent.id }, { transaction });
                for (const leg of legs) {
                    await leg.update({ status: PENDING, paymentStatus: PENDING }, { transaction });
                }
            }
            return { status: booking.paymentStatus, clientSecret: intent.client_secret,
                stripeAccountId: paymentAccount(booking) || null };
        });
    } catch (error) {
        if (error instanceof UniqueConstraintError) {
            throw new AppError('Payment key already used for another booking', 409);
        }
        throw error;
    }
    if (Array.isArray(result)) await settleGroup(result);
    if (!result || Array.isArray(result)) throw new AppError('The booking was cancelled or has expired', 400);
    return result;
}

function verifyIntent(booking, intent) {
    if (intent.livemode !== false || !intent.id || intent.currency !== 'inr' ||
        intent.amount !== paymentTotal(booking) * 100 || intent.metadata?.bookingId !== String(booking.id) ||
        intent.metadata?.userId !== String(booking.userId) ||
        (booking.stripeIntentId && booking.stripeIntentId !== intent.id)) {
        throw new AppError('Payment does not match booking', 400);
    }
}

async function applyPaymentEvent(type, intent, accountId) {
    if (!intent?.id || intent.livemode !== false) throw new AppError('Invalid payment', 400);
    const cancelled = await sequelize.transaction(async transaction => {
        const match = await Booking.findOne({ where: { stripeIntentId: intent.id }, transaction });
        if (!match) return;
        const legs = await lockedGroup(match.id, transaction);
        const [booking] = legs;
        if (paymentAccount(booking) !== (accountId ?? undefined)) {
            throw new AppError('Payment account does not match booking', 400);
        }
        verifyIntent(booking, intent);
        if (booking.status === BOOKED || ['refunded', 'refund_pending', 'refund_due'].includes(booking.paymentStatus)) return;
        if (type === 'payment_intent.payment_failed') {
            for (const leg of legs) {
                if (leg.status === PENDING) await leg.update({ paymentStatus: 'failed' }, { transaction });
            }
            return;
        }
        if (type !== 'payment_intent.succeeded' || intent.status !== 'succeeded' ||
            intent.amount_received !== intent.amount) throw new AppError('Incomplete payment', 400);
        if (legs.some(leg => leg.status === CANCELLED || isExpired(leg))) {
            await releaseGroup(legs, transaction);
            await booking.update({ paymentStatus: 'refund_due' }, { transaction });
            return legs;
        }
        for (const leg of legs) {
            await leg.update({ status: BOOKED, paymentStatus: 'succeeded',
                transferState: booking.journey?.split ? 'pending' : null }, { transaction });
        }
        await booking.update({ invoiceStatus: 'pending' }, { transaction });
        await BookingConfirmation.create({ bookingId: booking.id, nextAttemptAt: new Date() }, { transaction });
    });
    if (cancelled) await settleGroup(cancelled);
}

async function settleGroup(legs) {
    for (const leg of legs) {
        if (leg.seatState === 'release_pending') await syncSeats(leg);
    }
    if (legs[0].paymentStatus !== 'refund_due') return;
    await sequelize.transaction(async transaction => {
        const current = await lockedGroup(legs[0].id, transaction);
        if (current[0].paymentStatus !== 'refund_due') return;
        const paymentStatus = await stripe.refund(current[0]);
        for (const leg of current) await leg.update({ paymentStatus }, { transaction });
    });
    await Promise.all(legs.map(leg => leg.reload()));
}

async function cancelBookking(bookingId, expiredOnly = false) {
    const cancelled = await sequelize.transaction(async transaction => {
        const legs = await lockedGroup(bookingId, transaction);
        if (expiredOnly && !legs.some(isExpired)) return;
        if (!legs.some(leg => [INITIATED, PENDING].includes(leg.status))) return;
        await releaseGroup(legs, transaction);
        return legs;
    });
    if (!cancelled) return false;
    await settleGroup(cancelled);
    return cancelled.every(leg => leg.seatState === 'released');
}

function publicBooking(booking, flight) {
    const data = booking.toJSON();
    delete data.seatFailure;
    delete data.reservationKey;
    delete data.paymentKey;
    delete data.paymentCheckedAt;
    delete data.stripeIntentId;
    delete data.stripeAccountId;
    delete data.stripeInvoiceId;
    delete data.transferId;
    delete data.transferState;
    data.expiresAt = new Date(+booking.createdAt + HOLD_MS);
    data.invoiceUrl = booking.invoiceStatus === 'ready' ? '/api/v1/bookings/' + booking.id + '/invoice' : null;
    const details = flight?.toJSON();
    data.flight = details ? {
        id: details.id,
        flightNumber: details.flightNumber,
        departureAirportId: details.departureAirportId,
        arrivalAirportId: details.arrivalAirportId,
        departureTime: details.departureTime,
        arrivalTime: details.arrivalTime
    } : null;
    return data;
}

async function downloadInvoice(id, userId) {
    validateId(id, 'bookingId');
    validateId(userId, 'userId');
    let booking = await bookings.findOwned(id, userId);
    if (booking?.journey?.bookingIds) booking = await bookings.findOwned(booking.journey.bookingIds[0], userId);
    if (!booking || !booking.invoiceStatus) throw new AppError('Invoice not found', 404);
    if (booking.invoiceStatus !== 'ready') throw new AppError('Invoice is being prepared', 409);
    return stripe.invoicePdf(booking);
}

async function getOwnedBooking(id, userId) {
    validateId(id, 'bookingId');
    validateId(userId, 'userId');
    const booking = await bookings.findOwned(id, userId);
    if (!booking || booking.seatState === 'rejected') throw new AppError('Booking not found', StatusCodes.NOT_FOUND);
    return publicBooking(booking, await Flight.findByPk(booking.flightId));
}

async function listBookings(userId) {
    validateId(userId, 'userId');
    const list = await bookings.listOwned(userId);
    if (!list.length) return [];
    const flights = await Flight.findAll({ where: { id: [...new Set(list.map(booking => booking.flightId))] } });
    const byId = new Map(flights.map(flight => [flight.id, flight]));
    return list.map(booking => publicBooking(booking, byId.get(booking.flightId)));
}

async function cancelCustomerBooking(id, userId) {
    validateId(id, 'bookingId');
    validateId(userId, 'userId');
    const legs = await sequelize.transaction(async transaction => {
        const group = await lockedGroup(id, transaction, userId);
        if (group.some(leg => leg.seatState === 'rejected')) throw new AppError('Booking not found', 404);
        await releaseGroup(group, transaction, true);
        return group;
    });
    await settleGroup(legs);
    const result = await getOwnedBooking(id, userId);
    if (legs.some(leg => leg.seatState === 'release_pending')) result.seatState = 'release_pending';
    return result;
}

async function settleTransfer(id) {
    // Persist the attempt before Stripe so cancellation can reconcile a lost response.
    await Booking.update({ transferState: 'sending' }, { where: { id, transferState: 'pending' } });
    await sequelize.transaction(async transaction => {
        const legs = await lockedGroup(id, transaction);
        const leg = legs.find(row => row.id === id);
        if (leg.transferState === 'sending' && leg.status === BOOKED) {
            const transferId = await stripe.transfer(legs[0], leg);
            await leg.update({ transferId, transferState: 'sent' }, { transaction });
        } else if (leg.transferState === 'reverse_due') {
            if (!leg.transferId) leg.transferId = await stripe.transfer(legs[0], leg);
            await stripe.reverseTransfer(leg);
            await leg.update({ transferState: 'reversed' }, { transaction });
        }
    });
}

async function recoverOperations() {
    const pending = await Booking.findAll({
        where: { [Op.or]: [
            { seatState: ['reserve_pending', 'release_pending'] },
            { paymentStatus: 'refund_due' },
            { transferState: ['pending', 'sending', 'reverse_due'] }
        ] },
        order: [['updatedAt', 'ASC']], limit: 50
    });
    for (const booking of pending) {
        try {
            if (booking.seatState === 'reserve_pending') {
                await syncSeats(booking);
                if (booking.seatState === 'rejected' && booking.journey?.bookingIds) await cancelBookking(booking.id);
            } else if (booking.seatState === 'release_pending' || booking.paymentStatus === 'refund_due') {
                const legs = await sequelize.transaction(transaction => lockedGroup(booking.id, transaction));
                await settleGroup(legs);
            } else {
                await settleTransfer(booking.id);
            }
        } catch (error) {
            console.error('Booking recovery will retry', booking.id, error.name);
            await Booking.update({ updatedAt: new Date() }, { where: { id: booking.id }, silent: true });
        }
    }
}

async function reconcilePayments() {
    const candidates = await Booking.findAll({
        where: {
            stripeIntentId: { [Op.ne]: null },
            status: [PENDING, CANCELLED],
            paymentStatus: ['pending', 'failed', 'cancelled'],
            [Op.or]: [{ paymentCheckedAt: null }, { paymentCheckedAt: { [Op.lt]: new Date(Date.now() - 300000) } }]
        },
        order: [['paymentCheckedAt', 'ASC'], ['id', 'ASC']], limit: 50
    });
    for (const candidate of candidates) {
        try {
            const intent = await stripe.retrieveIntent(candidate);
            if (intent.status === 'succeeded') {
                await applyPaymentEvent('payment_intent.succeeded', intent, paymentAccount(candidate));
            }
        } catch (error) {
            console.error('Payment reconciliation failed for booking', candidate.id, error.code || error.name);
        } finally {
            await Booking.update({ paymentCheckedAt: new Date() }, { where: { id: candidate.id }, silent: true });
        }
    }
}

async function cancelOldBookking() {
    const ids = await bookings.expiredIds(new Date(Date.now() - HOLD_MS));
    let released = 0;
    for (const id of ids) {
        try {
            if (await cancelBookking(id, true)) released++;
        } catch (error) {
            // Leave failed holds eligible for the next run and continue with other bookings.
            console.error('Failed to expire booking', id, error.message);
        }
    }
    return released;
}

module.exports = { reconcilePayments, checkout, recoverOperations, downloadInvoice, createBooking, makePayment, applyPaymentEvent, cancelBookking, cancelOldBookking, getOwnedBooking, listBookings, cancelCustomerBooking };
