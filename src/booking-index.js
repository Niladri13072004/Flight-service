const express = require('express');
const { ServerConfig } = require('./config');
const { InfoController } = require('./controllers');

const app = express();
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.get('/api/v1/info', InfoController.info);

app.listen(ServerConfig.BOOKING_PORT, () => {
    console.log(`Booking service started on port ${ServerConfig.BOOKING_PORT}`);
});
