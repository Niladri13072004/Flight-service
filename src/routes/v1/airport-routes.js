const express = require('express');
const router = express.Router();

const {AirportController} = require('../../controllers');
const {AirportMiddlewares} = require('../../middlewares');

// POST /api/v1/airports
router.post('/', 
        AirportMiddlewares.validateCreateRequest,
        AirportController.createAirport);

// /api/v1/airports GET
router.get('/', 
        AirportController.getAirports);

// /api/v1/airports/:id GET
router.get('/:id', 
        AirportController.getAirport);

// /api/v1/airports/:id DELETE
router.delete('/:id', 
        AirportController.destroyAirport);

module.exports = router;
