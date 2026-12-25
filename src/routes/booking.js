const express = require('express');
const router = express.Router();
const v1 = express.Router();
const { InfoController } = require('../controllers');

v1.get('/info', InfoController.info);
v1.use('/auth', require('./v1/auth-routes'));
v1.use('/bookings', require('./v1/booking'));
router.use('/v1', v1);

module.exports = router;
