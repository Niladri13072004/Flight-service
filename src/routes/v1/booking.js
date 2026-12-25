const  express = require('express');
const {BookingController} = require('../../controllers');
const router = express.Router();
const { authenticate } = require('../../middlewares/auth-middleware');

router.use(authenticate);

router.post('/', BookingController.createBooking)

router.post('/payments', BookingController.makePayment)

router.get('/', BookingController.listBookings);
router.get('/:id/invoice', BookingController.downloadInvoice);
router.get('/:id', BookingController.getBooking);
router.post('/:id/cancel', BookingController.cancelBooking);

module.exports = router;
