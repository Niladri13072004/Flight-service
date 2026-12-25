const express = require('express');
const router = express.Router();

const {AirportController} = require('../../controllers');
const {AirportMiddlewares} = require('../../middlewares');
const { authenticate, admin } = require('../../middlewares/auth-middleware');

// POST /api/v1/airports
router.post('/', 
        authenticate, admin,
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
        authenticate, admin,
        AirportController.destroyAirport);

module.exports = router;
