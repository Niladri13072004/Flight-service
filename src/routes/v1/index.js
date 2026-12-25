const express = require('express');
const router = express.Router();

const {InfoController} = require('../../controllers');
const bookingRoutes = require('./booking');
const airplaneRoutes = require('./airplane-routes');
const airportRoutes = require('./airport-routes');
const cityRoutes = require('./city-routes');
const flightRoutes= require('./flight-routes');
const authRoutes = require('./auth-routes');

router.get('/info', InfoController.info);
router.use('/auth', authRoutes);
router.use('/airplanes', airplaneRoutes);
router.use('/cities',cityRoutes);
router.use('/airports',airportRoutes);
router.use('/flights',flightRoutes);
router.use('/bookings', bookingRoutes);
module.exports = router;
