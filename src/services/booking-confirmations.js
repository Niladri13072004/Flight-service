const { paymentTotal } = require('./itinerary');
const { Op } = require('sequelize');
const { sequelize, BookingConfirmation, Booking, User, Flight } = require('../models');
const { BOOKED } = require('../utils/common/enums').BOOKING_STATUS;

async function publishPending(channel, queue) {
    const pending = await BookingConfirmation.findAll({
        where: { publishedAt: null, sendingAt: null, sentAt: null, skippedAt: null,
            failedAt: null, nextAttemptAt: { [Op.lte]: new Date() } },
        order: [['nextAttemptAt', 'ASC'], ['bookingId', 'ASC']], limit: 50
    });
    for (const event of pending) {
        const { bookingId, attempts } = event;
        channel.sendToQueue(queue, Buffer.from(JSON.stringify({ bookingId, attempts })), {
            persistent: true, contentType: 'application/json',
            type: 'booking.confirmed', messageId: 'booking-confirmed-' + bookingId
        });
        await channel.waitForConfirms();
        await BookingConfirmation.update({ publishedAt: new Date() }, {
            where: { bookingId, attempts, publishedAt: null, sendingAt: null }
        });
    }
}

async function deliver({ bookingId, attempts }, transport, from) {
    // Build the message before claiming the send. Failures here are safe to retry.
    const event = await BookingConfirmation.findByPk(bookingId);
    if (!event || event.sentAt || event.skippedAt || event.failedAt || event.sendingAt || event.attempts !== attempts) return;
    const booking = await Booking.findByPk(bookingId);
    if (!booking || booking.status !== BOOKED) {
        await BookingConfirmation.update({ skippedAt: new Date(), publishedAt: new Date() }, {
            where: { bookingId, attempts, sendingAt: null, sentAt: null, skippedAt: null, failedAt: null }
        });
        return;
    }
    const owner = await User.findByPk(booking.userId, { attributes: ['email'] });
    const flightIds = booking.journey?.bookingIds ? booking.journey.flightIds : [booking.flightId];
    const flights = await Promise.all(flightIds.map(id => Flight.findByPk(id)));
    if (!owner || flights.some(flight => !flight)) {
        await BookingConfirmation.update({ failedAt: new Date(), publishedAt: new Date() }, {
            where: { bookingId, attempts, sendingAt: null, sentAt: null, skippedAt: null, failedAt: null }
        });
        console.error('Missing booking owner or flight for confirmation', bookingId);
        return;
    }
    const text = [
        'Your booking #' + bookingId + ' is confirmed.',
        ...flights.map(flight => [
            'Flight: ' + flight.flightNumber,
            'Route: ' + flight.departureAirportId + ' to ' + flight.arrivalAirportId,
            'Departure (UTC): ' + flight.departureTime.toISOString()
        ].join('\n')),
        'Seats: ' + booking.noOfSeats,
        'Total: ' + paymentTotal(booking)
    ].join('\n');
    const ticket = await require('./ticket-pdf').ticketPdf(booking, flights);
    // Commit the claim before SMTP. A crash or ambiguous response leaves a visible
    // unresolved attempt, which must not be resent without checking the mailbox.
    const claimed = await sequelize.transaction(async transaction => {
        const current = await BookingConfirmation.findByPk(bookingId, {
            transaction, lock: transaction.LOCK.UPDATE
        });
        if (!current || current.sentAt || current.skippedAt || current.failedAt || current.sendingAt ||
            current.attempts !== attempts) return false;
        const latest = await Booking.findByPk(bookingId, { transaction, lock: transaction.LOCK.UPDATE });
        if (!latest || latest.status !== BOOKED) {
            await current.update({ skippedAt: new Date(), publishedAt: new Date() }, { transaction });
            return false;
        }
        await current.update({ sendingAt: new Date(), publishedAt: new Date() }, { transaction });
        return true;
    });
    if (!claimed) return;
    try {
        const result = await transport.sendMail({
            from, to: booking.journey?.email || owner.email, subject: 'Booking #' + bookingId + ' confirmed',
            messageId: '<booking-confirmed-' + bookingId + '@' + from.split('@')[1] + '>', text,
            attachments: [{ filename: 'flight-ticket-' + bookingId + '.pdf', content: ticket, contentType: 'application/pdf' }]
        });
        if (!result.accepted?.length) throw new Error('Recipient not accepted');
        await BookingConfirmation.update({ sentAt: new Date() }, { where: { bookingId, attempts, sentAt: null } });
    } catch (error) {
        // Never resend an SMTP attempt with an unknown result, even after restart.
        console.error('Confirmation delivery requires review for booking', bookingId, error.code || error.name);
    }
}

async function consume(channel, message, transport, from) {
    let event;
    try {
        event = JSON.parse(message.content.toString());
        if (!Number.isSafeInteger(event.bookingId) || event.bookingId <= 0 ||
            !Number.isInteger(event.attempts) || event.attempts < 0 || event.attempts >= 5) throw new Error('Invalid event');
    } catch {
        channel.reject(message, false);
        return;
    }
    try {
        await deliver(event, transport, from);
    } catch (error) {
        console.error('Cannot prepare confirmation for booking', event.bookingId, error.name);
        await new Promise(resolve => setTimeout(resolve, 5000));
        channel.nack(message, false, true);
        return;
    }
    channel.ack(message);
}

module.exports = { publishPending, consume };
