const axios = require('axios');
const { FLIGHT_PORT } = require('../config/server-config');
const AppError = require('../utils/errors/app-error');
const { StatusCodes } = require('http-status-codes');
const db = require('../models');

async function createBooking(data) {
    return db.sequelize.transaction(async (transaction) => {
        const flight = await axios.get(`http://localhost:${FLIGHT_PORT}/api/v1/flights/${data.flightId}`);
        const flightData = flight.data.data;
        if (data.noOfSeats > flightData.totalSeats) {
            throw new AppError('Not enough seats available', StatusCodes.BAD_REQUEST);
        }
        return true;
    });
}

module.exports = { createBooking };
