const express = require('express');
const router = express.Router();

const {FlightController} = require('../../controllers');
const {FlightMiddlewares} = require('../../middlewares');

// POST /api/v1/airports
router.post('/', 
        FlightMiddlewares.validateCreateRequest,
        FlightController.createFlight);

router.get('/', 
        FlightController.getAllFlights);

router.get('/:id', 
        FlightController.getFlight);

module.exports = router;
