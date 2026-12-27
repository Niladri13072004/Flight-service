const express = require('express');
const router = express.Router();

const {FlightController} = require('../../controllers');
const {FlightMiddlewares} = require('../../middlewares');
const { authenticate, flightEditor } = require('../../middlewares/auth-middleware');

// POST /api/v1/flights
router.post('/', 
        authenticate, flightEditor,
        FlightMiddlewares.validateCreateRequest,
        FlightController.createFlight);

router.get('/', 
        FlightController.getAllFlights);

router.use(require('./travel'));
router.get('/:id', 
        FlightController.getFlight);

router.patch('/:id', authenticate, flightEditor, FlightMiddlewares.validateUpdateRequest, FlightController.updateFlight);

router.patch('/:id/seats',
        authenticate, flightEditor,
        FlightMiddlewares.validateUpdateSeatsRequest, FlightController.updateSeats);
        
module.exports = router;
