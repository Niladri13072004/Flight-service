const { UniqueConstraintError } = require('sequelize');
const { StatusCodes } = require('http-status-codes');
const { Booking, Flight, BookingConfirmation, sequelize } = require('../models');
const BookingRepository = require('../repositories/booking-repository');
const FlightRepository = require('../repositories/flight-repository');
const AppError = require('../utils/errors/app-error');
const { BOOKED, CANCELLED, INITIATED, PENDING } = require('../utils/common/enums').BOOKING_STATUS;

const stripe = require('./stripe-payment');
const bookings = new BookingRepository();
const flights = new FlightRepository();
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

    try {
        return await sequelize.transaction(async transaction => {
            const { flight, updated } = await flights.updateRemainingSeats(flightId, noOfSeats, true, transaction);
            if (!flight) throw new AppError('Flight not found', StatusCodes.NOT_FOUND);
            if (!updated) throw new AppError('Not enough seats available', StatusCodes.BAD_REQUEST);

            if (!flight.airlineId) throw new AppError('Flight has no selling airlineId', StatusCodes.CONFLICT);
            const airline = await flights.requireAirline(flight.airlineId, transaction);
            return Booking.create({
                stripeAccountId: airline.stripeAccountId,
                flightId, userId, noOfSeats, reservationKey,
                totalCost: noOfSeats * flight.price
            }, { transaction });
        });
    } catch (error) {
        // A concurrent retry can reach the seat limit before the unique index.
        if (reservationKey && (error instanceof UniqueConstraintError || error instanceof AppError)) {
            const existing = await bookings.findByKey('reservationKey', reservationKey);
            if (existing) return replayReservation(existing, data);
        }
        throw error;
    }
}

function isExpired(booking) {
    return Date.now() - booking.createdAt.getTime() >= HOLD_MS;
}

async function releaseSeats(booking, transaction, includeBooked = false) {
    if (booking.status !== INITIATED && booking.status !== PENDING &&
        !(includeBooked && booking.status === BOOKED)) return false;
    validateId(booking.noOfSeats, 'noOfSeats');
    const result = await flights.updateRemainingSeats(booking.flightId, booking.noOfSeats, false, transaction);
    if (!result.updated) throw new AppError('Cannot restore seats: flight not found', StatusCodes.NOT_FOUND);
    const changes = { status: CANCELLED };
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
                return null;
            }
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
    if (!result) throw new AppError('The booking was cancelled or has expired', StatusCodes.BAD_REQUEST);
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
    return sequelize.transaction(async transaction => {
        const booking = await Booking.findOne({
            where: { stripeIntentId: intent.id }, transaction, lock: transaction.LOCK.UPDATE
        });
        if (!booking) return; // Unrelated test payments in the same Stripe account.
        if ((booking.stripeAccountId ?? null) !== (accountId ?? null)) {
            throw new AppError('Payment account does not match booking', 400);
        }
        verifyIntent(booking, intent);
        if (booking.status === BOOKED || ['refunded', 'refund_pending'].includes(booking.paymentStatus)) return;
        if (type === 'payment_intent.payment_failed') {
            if (booking.status === PENDING) await booking.update({ paymentStatus: 'failed' }, { transaction });
            return;
        }
        if (type !== 'payment_intent.succeeded' || intent.status !== 'succeeded' ||
            intent.amount_received !== intent.amount) throw new AppError('Incomplete payment', 400);
        if (booking.status === CANCELLED || isExpired(booking)) {
            await releaseSeats(booking, transaction);
            await booking.update({ paymentStatus: await stripe.refund(booking) }, { transaction });
            return;
        }
        await booking.update({ status: BOOKED, paymentStatus: 'succeeded', invoiceStatus: 'pending' }, { transaction });
        await BookingConfirmation.create({ bookingId: booking.id, nextAttemptAt: new Date() }, { transaction });
    });
}

async function cancelBookking(bookingId, expiredOnly = false) {
    return sequelize.transaction(async transaction => {
        const booking = await bookings.get(bookingId, transaction);
        if (expiredOnly && !isExpired(booking)) return false;
        return releaseSeats(booking, transaction);
    });
}

function publicBooking(booking, flight) {
    const data = booking.toJSON();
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
    if (!booking) throw new AppError('Booking not found', StatusCodes.NOT_FOUND);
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
    return sequelize.transaction(async transaction => {
        const booking = await bookings.findOwned(id, userId, transaction);
        if (!booking) throw new AppError('Booking not found', StatusCodes.NOT_FOUND);
        if (booking.status === BOOKED && booking.stripeIntentId) {
            await booking.update({ paymentStatus: await stripe.refund(booking) }, { transaction });
        }
        await releaseSeats(booking, transaction, true);
        const flight = await Flight.findByPk(booking.flightId, { transaction });
        return publicBooking(booking, flight);
    });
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

module.exports = { downloadInvoice, createBooking, makePayment, applyPaymentEvent, cancelBookking, cancelOldBookking, getOwnedBooking, listBookings, cancelCustomerBooking };
