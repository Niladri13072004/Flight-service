const router = require('express').Router();
const { timingSafeEqual } = require('node:crypto');
const FlightRepository = require('../repositories/flight-repository');
const AppError = require('../utils/errors/app-error');

router.post('/:action', async (req, res) => {
    const token = Buffer.from(process.env.FLIGHT_SERVICE_TOKEN || '');
    const received = Buffer.from(req.get('x-flight-service-token') || '');
    if (token.length < 32 || received.length !== token.length || !timingSafeEqual(token, received)) {
        return res.sendStatus(401);
    }
    const { bookingId, flightId, noOfSeats } = req.body || {};
    const { action } = req.params;
    if (!['reserve', 'release'].includes(action) ||
        ![bookingId, flightId, noOfSeats].every(n => Number.isInteger(n) && n > 0 && n <= 2147483647)) {
        return res.status(400).json({ message: 'Invalid seat operation' });
    }
    try {
        const data = await new FlightRepository().seatOperation(action, { bookingId, flightId, noOfSeats });
        if (data.failure) {
            const [code, message] = data.failure.split('|');
            return res.status(Number(code)).json({ message });
        }
        return res.json(data);
    } catch (error) {
        if (error instanceof AppError) return res.status(error.statusCode).json({ message: error.message });
        return res.status(500).json({ message: 'Seat operation failed' });
    }
});

module.exports = router;
