const express = require('express');
const { once } = require('node:events');

module.exports = async function startFlight(t, sequelize, DataTypes) {
    const { ServerConfig } = require('../src/config');
    const models = require('../src/models');
    models.SeatReservation = require('../src/models/seat-reservation')(sequelize, DataTypes);
    await models.SeatReservation.sync();
    process.env.FLIGHT_SERVICE_TOKEN = 'test-flight-service-token-at-least-32-bytes';
    delete require.cache[require.resolve('../src/repositories/flight-repository')];
    delete require.cache[require.resolve('../src/routes/seat-operations')];
    const app = express();
    app.use(express.json());
    app.use('/api/v1/internal/seats', require('../src/routes/seat-operations'));
    const server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    ServerConfig.FLIGHT_SERVICE_URL = 'http://127.0.0.1:' + server.address().port;
    t.after(() => new Promise(resolve => server.close(resolve)));
    return server;
};
