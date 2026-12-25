const dotenv = require("dotenv");
const path = require("path");

dotenv.config({ path: path.resolve(__dirname, "../../.env") });

const FLIGHT_PORT = Number(process.env.FLIGHT_PORT) || 3000;
const BOOKING_PORT = Number(process.env.BOOKING_PORT) || 4000;

module.exports = {
    FLIGHT_PORT,
    BOOKING_PORT,
    GATEWAY_PORT: Number(process.env.GATEWAY_PORT) || 3001,
    FLIGHT_SERVICE_URL: process.env.FLIGHT_SERVICE_URL || `http://127.0.0.1:${FLIGHT_PORT}`,
    BOOKING_SERVICE_URL: process.env.BOOKING_SERVICE_URL || `http://127.0.0.1:${BOOKING_PORT}`
};
