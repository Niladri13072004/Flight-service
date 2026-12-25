const express = require('express');
const router = express.Router();
const v1 = express.Router();
const { InfoController } = require('../controllers');

v1.use('/internal/seats', require('./seat-operations'));
v1.get('/info', InfoController.info);
v1.use('/flights', require('./v1/flight-routes'));
v1.use('/airports', require('./v1/airport-routes'));
v1.use('/airplanes', require('./v1/airplane-routes'));
v1.use('/cities', require('./v1/city-routes'));
router.use('/v1', v1);

module.exports = router;
