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

// // /api/v1/airports GET
// router.get('/', 
//         FlightMiddlewares.getAirports);

// // /api/v1/airports/:id GET
// router.get('/:id', 
//         FlightMiddlewares.getAirport);

// // /api/v1/airports/:id DELETE
// router.delete('/:id', 
//         FlightMiddlewares.destroyAirport);

module.exports = router;
