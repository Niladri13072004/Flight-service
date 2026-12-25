const express = require('express');
const router = express.Router();
const {AirplaneController} = require('../../controllers');
const {AirplaneMiddlewares} = require('../../middlewares');
const { authenticate, admin } = require('../../middlewares/auth-middleware');

// /api/v1/airplanes POST
router.post('/', 
        authenticate, admin,
        AirplaneMiddlewares.validateCreateRequest,
        AirplaneController.createAirplane);

// /api/v1/airplanes GET
router.get('/', 
        AirplaneController.getAirplanes);

// /api/v1/airplanes/:id GET
router.get('/:id', 
        AirplaneController.getAirplane);

// PATCH /api/v1/airplanes/:id
router.patch('/:id',
        authenticate, admin,
        AirplaneMiddlewares.validateUpdateRequest,
        AirplaneController.updateAirplane);

// /api/v1/airplanes/:id DELETE
router.delete('/:id', 
        authenticate, admin,
        AirplaneController.destroyAirplane);
module.exports = router;
