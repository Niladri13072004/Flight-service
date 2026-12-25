const express = require('express');
const { ServerConfig } = require('./config');
require('./middlewares/auth-middleware').secret();
const apiroutes = require('./routes/booking');
const CRON = require('./utils/common/cron-jobs');
const app = express();

app.post('/api/v1/payments/stripe/webhook', express.raw({ type: 'application/json', limit: '1mb' }),
    require('./services/stripe-payment').webhook);
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use('/api',apiroutes);

app.listen(ServerConfig.BOOKING_PORT, () => {
    console.log(`Booking service started on port ${ServerConfig.BOOKING_PORT}`);
    CRON();
});
