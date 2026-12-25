const { UniqueConstraintError, Op } = require('sequelize');
const { StatusCodes } = require('http-status-codes');
const { Booking, Flight, BookingConfirmation, sequelize } = require('../models');
const BookingRepository = require('../repositories/booking-repository');
const axios = require('axios');
const { ServerConfig } = require('../config');
const AppError = require('../utils/errors/app-error');
const { BOOKED, CANCELLED, INITIATED, PENDING } = require('../utils/common/enums').BOOKING_STATUS;

const stripe = require('./stripe-payment');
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

async function makePayment(data, paymentKey) {
    validateId(data.bookingId, 'bookingId');
    validateId(data.userId, 'userId');
    validateKey(paymentKey);

    let result;
    try {
        result = await sequelize.transaction(async transaction => {
            const booking = await bookings.get(data.bookingId, transaction);
            if (booking.userId !== data.userId || booking.totalCost !== data.totalCost) {
                throw new AppError('Payment user or amount does not match booking', StatusCodes.BAD_REQUEST);
            }
            if (booking.status === CANCELLED) return null;
            if (booking.paymentKey && booking.paymentKey !== paymentKey) {
                throw new AppError('Booking already has a payment', StatusCodes.CONFLICT);
            }
            if (booking.status === BOOKED) return { status: BOOKED };
            if (isExpired(booking)) {
                await releaseSeats(booking, transaction);
                return booking;
            }
            if (booking.seatState !== 'held') throw new AppError('Reservation is still pending', 409);
            if (booking.totalCost <= 0) throw new AppError('Invalid booking amount', 400);
            // ponytail: bounded Stripe calls under the booking lock. Use a durable
            // payment job if creating intents starts competing with inventory transactions.
            if (!booking.stripeAccountId && !booking.stripeIntentId) {
                throw new AppError('Booking has no selling airline', StatusCodes.CONFLICT);
            }
            if (!booking.paymentKey) await booking.update({ paymentKey }, { transaction });
            const intent = await stripe.start(booking, transaction);
            verifyIntent(booking, intent);
            if (!intent.client_secret) throw new AppError('Stripe client secret unavailable', 502);
            if (!booking.stripeIntentId) {
                await booking.update({
                    stripeIntentId: intent.id, status: PENDING, paymentStatus: PENDING
                }, { transaction });
            }
            return { status: booking.paymentStatus, clientSecret: intent.client_secret, stripeAccountId: booking.stripeAccountId };
        });
    } catch (error) {
        if (error instanceof UniqueConstraintError) {
            throw new AppError('Payment key already used for another booking', StatusCodes.CONFLICT);
        }
        throw error;
    }

    // Report expiry only after the transaction has committed the seat release.
    if (result?.seatState === 'release_pending') await syncSeats(result);
    if (!result || result.status === CANCELLED) throw new AppError('The booking was cancelled or has expired', StatusCodes.BAD_REQUEST);
    return result;
}

function verifyIntent(booking, intent) {
    if (intent.livemode !== false || !intent.id || intent.currency !== 'inr' ||
        intent.amount !== booking.totalCost * 100 || intent.metadata?.bookingId !== String(booking.id) ||
        intent.metadata?.userId !== String(booking.userId) ||
        (booking.stripeIntentId && booking.stripeIntentId !== intent.id)) {
        throw new AppError('Payment does not match booking', 400);
    }
}

async function applyPaymentEvent(type, intent, accountId) {
    if (!intent?.id || intent.livemode !== false) throw new AppError('Invalid payment', 400);
    const cancelled = await sequelize.transaction(async transaction => {
        const booking = await Booking.findOne({
            where: { stripeIntentId: intent.id }, transaction, lock: transaction.LOCK.UPDATE
        });
        if (!booking) return; // Unrelated test payments in the same Stripe account.
        if ((booking.stripeAccountId ?? null) !== (accountId ?? null)) {
            throw new AppError('Payment account does not match booking', 400);
        }
        verifyIntent(booking, intent);
        if (booking.status === BOOKED || ['refunded', 'refund_pending', 'refund_due'].includes(booking.paymentStatus)) return;
        if (type === 'payment_intent.payment_failed') {
            if (booking.status === PENDING) await booking.update({ paymentStatus: 'failed' }, { transaction });
            return;
        }
        if (type !== 'payment_intent.succeeded' || intent.status !== 'succeeded' ||
            intent.amount_received !== intent.amount) throw new AppError('Incomplete payment', 400);
        if (booking.status === CANCELLED || isExpired(booking)) {
            await releaseSeats(booking, transaction);
            await booking.update({ paymentStatus: 'refund_due' }, { transaction });
            return booking;
        }
        await booking.update({ status: BOOKED, paymentStatus: 'succeeded', invoiceStatus: 'pending' }, { transaction });
        await BookingConfirmation.create({ bookingId: booking.id, nextAttemptAt: new Date() }, { transaction });
    });
    if (cancelled) await settleCancellation(cancelled);
}

async function settleCancellation(booking) {
    if (booking.seatState === 'release_pending') await syncSeats(booking);
    if (booking.paymentStatus !== 'refund_due') return;
    await sequelize.transaction(async transaction => {
        const current = await bookings.get(booking.id, transaction);
        if (current.paymentStatus !== 'refund_due') return;
        await current.update({ paymentStatus: await stripe.refund(current) }, { transaction });
    });
    await booking.reload();
}

async function cancelBookking(bookingId, expiredOnly = false) {
    const cancelled = await sequelize.transaction(async transaction => {
        const booking = await bookings.get(bookingId, transaction);
        if (expiredOnly && !isExpired(booking)) return;
        if (await releaseSeats(booking, transaction)) return booking;
    });
    if (!cancelled) return false;
    await settleCancellation(cancelled);
    return cancelled.seatState === 'released';
}

function publicBooking(booking, flight) {
    const data = booking.toJSON();
    delete data.seatFailure;
    delete data.reservationKey;
    delete data.paymentKey;
    delete data.stripeIntentId;
    delete data.stripeAccountId;
    delete data.stripeInvoiceId;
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
    const booking = await bookings.findOwned(id, userId);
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
    const booking = await sequelize.transaction(async transaction => {
        const owned = await bookings.findOwned(id, userId, transaction);
        if (!owned || owned.seatState === 'rejected') throw new AppError('Booking not found', 404);
        await releaseSeats(owned, transaction, true);
        return owned;
    });
    await settleCancellation(booking);
    return publicBooking(booking, await Flight.findByPk(booking.flightId));
}

async function recoverOperations() {
    const pending = await Booking.findAll({
        where: { [Op.or]: [
            { seatState: ['reserve_pending', 'release_pending'] },
            { paymentStatus: 'refund_due' }
        ] },
        order: [['updatedAt', 'ASC']], limit: 50
    });
    for (const booking of pending) {
        try {
            if (booking.seatState === 'reserve_pending') await syncSeats(booking);
            else await settleCancellation(booking);
        } catch (error) {
            console.error('Booking recovery will retry', booking.id, error.name);
            await Booking.update({ updatedAt: new Date() }, { where: { id: booking.id }, silent: true });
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

module.exports = { recoverOperations, downloadInvoice, createBooking, makePayment, applyPaymentEvent, cancelBookking, cancelOldBookking, getOwnedBooking, listBookings, cancelCustomerBooking };
