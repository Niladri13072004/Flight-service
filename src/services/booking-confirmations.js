const { Op } = require('sequelize');
const { sequelize, BookingConfirmation, Booking, User, Flight } = require('../models');
const { BOOKED } = require('../utils/common/enums').BOOKING_STATUS;

async function publishPending(channel, queue) {
    const pending = await BookingConfirmation.findAll({
        where: { publishedAt: null, nextAttemptAt: { [Op.lte]: new Date() } },
        order: [['nextAttemptAt', 'ASC'], ['bookingId', 'ASC']],
        limit: 50
    });
    for (const event of pending) {
        const { bookingId, attempts } = event;
        const body = Buffer.from(JSON.stringify({ bookingId, attempts }));
        channel.sendToQueue(queue, body, {
            persistent: true, contentType: 'application/json',
            type: 'booking.confirmed', messageId: 'booking-confirmed-' + bookingId
        });
        await channel.waitForConfirms();
        // A fast consumer may have already scheduled a retry for a new attempt.
        await BookingConfirmation.update({ publishedAt: new Date() }, {
            where: { bookingId, attempts, publishedAt: null }
        });
    }
}

async function deliver({ bookingId, attempts }, transport, from) {
    await sequelize.transaction(async transaction => {
        const event = await BookingConfirmation.findByPk(bookingId, {
            transaction, lock: transaction.LOCK.UPDATE
        });
        if (!event || event.sentAt || event.skippedAt || event.failedAt || event.attempts !== attempts) return;

        const booking = await Booking.findByPk(bookingId, { transaction });
        if (!booking || booking.status !== BOOKED) {
            await event.update({ skippedAt: new Date(), publishedAt: new Date() }, { transaction });
            return;
        }
        const owner = await User.findByPk(booking.userId, { transaction, attributes: ['email'] });
        const flight = await Flight.findByPk(booking.flightId, { transaction });
        if (!owner || !flight) {
            await event.update({ failedAt: new Date(), publishedAt: new Date() }, { transaction });
            console.error('Missing booking owner or flight for confirmation', bookingId);
            return;
        }

        const text = [
            'Your booking #' + bookingId + ' is confirmed.',
            'Flight: ' + flight.flightNumber,
            'Route: ' + flight.departureAirportId + ' to ' + flight.arrivalAirportId,
            'Departure (UTC): ' + flight.departureTime.toISOString(),
            'Seats: ' + booking.noOfSeats,
            'Total: ' + booking.totalCost
        ].join('\n');
        try {
            const result = await transport.sendMail({
                from, to: owner.email, subject: 'Booking #' + bookingId + ' confirmed',
                messageId: '<booking-confirmed-' + bookingId + '@' + from.split('@')[1] + '>', text
            });
            if (!result.accepted?.length) throw new Error('Recipient rejected');
        } catch (error) {
            const count = attempts + 1;
            const retry = count < 5;
            await event.update({
                attempts: count,
                publishedAt: retry ? null : new Date(),
                failedAt: retry ? null : new Date(),
                nextAttemptAt: new Date(Date.now() + 30000 * 2 ** attempts)
            }, { transaction });
            console.error('Confirmation delivery failed for booking', bookingId, 'attempt', count, error.code || 'SMTP error');
            return;
        }
        await event.update({ sentAt: new Date(), publishedAt: new Date() }, { transaction });
    });
}

async function consume(channel, message, transport, from) {
    let event;
    try {
        event = JSON.parse(message.content.toString());
        if (!Number.isSafeInteger(event.bookingId) || event.bookingId <= 0 ||
            !Number.isInteger(event.attempts) || event.attempts < 0 || event.attempts >= 5) {
            throw new Error('Invalid event');
        }
    } catch {
        channel.reject(message, false);
        return;
    }
    try {
        await deliver(event, transport, from);
    } catch (error) {
        console.error('Cannot record confirmation for booking', event.bookingId, error.name);
        await new Promise(resolve => setTimeout(resolve, 5000));
        channel.nack(message, false, true);
        return;
    }
    channel.ack(message);
}

module.exports = { publishPending, consume };
