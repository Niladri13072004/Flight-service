const dotenv = require("dotenv");
const path = require("path");

dotenv.config({ path: path.resolve(__dirname, "../../.env") });

module.exports={
    FLIGHT_PORT: Number(process.env.FLIGHT_PORT) || 3000,
    BOOKING_PORT: Number(process.env.BOOKING_PORT) || 4000
};
