const  express = require('express');
const {BookingController} = require('../../controllers');
const router = express.Router();
const { authenticate } = require('../../middlewares/auth-middleware');

router.use(authenticate);
router.use((req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    next();
});

router.get('/seat-map/:flightId', async (req, res) => {
    try {
        const id = Number(req.params.flightId);
        if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ message: 'Invalid flight' });
        const flight = await require('../../models').Flight.findByPk(id);
        if (!flight) return res.status(404).json({ message: 'Flight unavailable' });
        const data = await require('../../services/seat-map').seatMap(flight);
        res.json({ success: true, data });
    } catch (error) {
        res.status(error.statusCode || 500).json({ message: error.statusCode ? error.message : 'Seat map unavailable' });
    }
});

router.get('/payment-config', (req, res) => {
    const key = process.env.STRIPE_PUBLISHABLE_KEY;
    if (!key?.startsWith('pk_test_')) return res.status(503).json({ message: 'Stripe sandbox key missing.' });
    res.json({ success: true, data: { publishableKey: key } });
});

router.post('/checkout', async (req, res) => {
    try {
        const service = require('../../services/booking-service');
        const data = await service.checkout(req.body, req.user.id, req.get('x-idempotency-key'));
        res.json({ success: true, data });
    } catch (error) {
        res.status(error.statusCode || 500).json({
            success: false, message: error.statusCode ? error.message : 'Checkout unavailable. Please retry.'
        });
    }
});

router.post('/', BookingController.createBooking)

router.post('/payments', BookingController.makePayment)

router.get('/', BookingController.listBookings);
router.get('/:id/ticket', async (req, res) => {
    try {
        const id = Number(req.params.id);
        if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ message: 'Invalid booking' });
        const { Booking, Flight } = require('../../models');
        let booking = await Booking.findOne({ where: { id, userId: req.user.id } });
        if (!booking) return res.status(404).json({ message: 'Booking not found' });
        if (booking.journey?.bookingIds) booking = await Booking.findOne({
            where: { id: booking.journey.bookingIds[0], userId: req.user.id }
        });
        if (!booking || booking.status !== 'booked') return res.status(409).json({ message: 'Ticket is available for confirmed bookings' });
        const ids = booking.journey?.bookingIds ? booking.journey.flightIds : [booking.flightId];
        const flights = await Promise.all(ids.map(flightId => Flight.findByPk(flightId)));
        if (flights.some(flight => !flight)) return res.status(503).json({ message: 'Flight details unavailable' });
        const pdf = await require('../../services/ticket-pdf').ticketPdf(booking, flights);
        res.type('application/pdf').attachment('flight-ticket-' + booking.id + '.pdf').send(pdf);
    } catch (error) { res.status(500).json({ message: 'Unable to generate ticket' }); }
});
router.get('/:id/invoice', BookingController.downloadInvoice);
router.get('/:id', BookingController.getBooking);
router.post('/:id/cancel', BookingController.cancelBooking);

module.exports = router;
