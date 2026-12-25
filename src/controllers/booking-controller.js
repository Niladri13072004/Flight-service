const { BookingService } = require('../services');
const { SuccessResponse } = require('../utils/common');
const { StatusCodes } = require('http-status-codes');

function numeric(value) {
    if (typeof value === 'number') return value;
    return typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : NaN;
}

function sendError(res, error) {
    return res.status(error.statusCode || StatusCodes.INTERNAL_SERVER_ERROR).json({
        success: false,
        message: error.message,
        data: {},
        error: { explanation: error.message }
    });
}

async function createBooking(req, res) {
    try {
        const booking = await BookingService.createBooking({
            flightId: numeric(req.body?.flightId),
            userId: req.user.id,
            noOfSeats: numeric(req.body?.noOfSeats)
        }, req.get('x-idempotency-key'));
        const data = booking.toJSON();
        delete data.seatFailure;
        delete data.reservationKey;
        delete data.paymentKey;
        delete data.stripeIntentId;
        delete data.stripeAccountId;
        delete data.stripeInvoiceId;
        return res.json({ ...SuccessResponse, data });
    } catch (error) {
        return sendError(res, error);
    }
}

async function makePayment(req, res) {
    try {
        const key = req.get('x-idempotency-key');
        if (!key) return res.status(StatusCodes.BAD_REQUEST).json({ message: 'Idempotency key is missing' });

        const data = await BookingService.makePayment({
            totalCost: numeric(req.body?.totalCost),
            userId: req.user.id,
            bookingId: numeric(req.body?.bookingId)
        }, key);
        res.set('Cache-Control', 'no-store');
        return res.json({ ...SuccessResponse, data });
    } catch (error) {
        return sendError(res, error);
    }
}

async function listBookings(req, res) {
    try {
        const data = await BookingService.listBookings(req.user.id);
        return res.json({ ...SuccessResponse, data });
    } catch (error) {
        return sendError(res, error);
    }
}

async function getBooking(req, res) {
    try {
        const data = await BookingService.getOwnedBooking(numeric(req.params.id), req.user.id);
        return res.json({ ...SuccessResponse, data });
    } catch (error) {
        return sendError(res, error);
    }
}

async function downloadInvoice(req, res) {
    res.set('Cache-Control', 'private, no-store');
    try {
        const id = numeric(req.params.id);
        const pdf = await BookingService.downloadInvoice(id, req.user.id);
        res.attachment('booking-' + id + '-invoice.pdf');
        return res.send(pdf);
    } catch (error) {
        return sendError(res, error);
    }
}

async function cancelBooking(req, res) {
    try {
        const data = await BookingService.cancelCustomerBooking(numeric(req.params.id), req.user.id);
        if (data.seatState === 'release_pending') res.status(202);
        return res.json({ ...SuccessResponse, data });
    } catch (error) {
        return sendError(res, error);
    }
}

module.exports = { downloadInvoice, createBooking, makePayment, listBookings, getBooking, cancelBooking };
