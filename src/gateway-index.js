const { ServerConfig } = require('./config');
require('./middlewares/auth-middleware').secret();
const createGateway = require('./gateway-app');

const app = createGateway({
    flightServiceUrl: ServerConfig.FLIGHT_SERVICE_URL,
    bookingServiceUrl: ServerConfig.BOOKING_SERVICE_URL
});
app.listen(ServerConfig.GATEWAY_PORT, () => {
    console.log(`API gateway started on port ${ServerConfig.GATEWAY_PORT}`);
});
