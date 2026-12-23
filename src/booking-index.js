const express = require('express');
const { ServerConfig } = require('./config');
const { InfoController, BookingController } = require('./controllers');
const apiroutes = require('./routes');
const CRON = require('./utils/common/cron-jobs');
const app = express();

app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use('/api',apiroutes);

app.get('/api/v1/info', InfoController.info);

app.listen(ServerConfig.BOOKING_PORT, () => {
    console.log(`Booking service started on port ${ServerConfig.BOOKING_PORT}`);
    CRON();
});
