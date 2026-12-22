const axios = require('axios');
const { FLIGHT_PORT } = require('../config/server-config');
const AppError = require('../utils/errors/app-error');
const { StatusCodes } = require('http-status-codes');
const db = require('../models');
const serverConfig = require('../config/server-config');
const BookingRepository = require('../repositories/booking-repository');
const bookingRepository = new BookingRepository();


async function createBooking(data) {
    const transaction = await db.sequelize.transaction();
    try {
        const flight = await axios.get(`http://localhost:${FLIGHT_PORT}/api/v1/flights/${data.flightId}`);
        const flightData = flight.data.data;
        if (data.noOfSeats > flightData.totalSeats) {
            throw new AppError('Not enough seats available', StatusCodes.BAD_REQUEST);
        }

        const totalBillingAmount = data.noOfSeats * flightData.price;
        const bookingPayload = {...data, totalCost: totalBillingAmount};
        const booking = await bookingRepository.createBooking(bookingPayload, transaction);
        await axios.patch(
            `http://localhost:${FLIGHT_PORT}/api/v1/flights/${data.flightId}/seats`,
            { seats: data.noOfSeats }
        );
        await transaction.commit();
        return booking;
    } catch (error) {
        console.error('Booking failed:', error);
        if (!transaction.finished) {
            await transaction.rollback();
        }
        throw error;
    }
}

module.exports = { createBooking };
