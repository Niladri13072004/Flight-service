const test = require('node:test');
const assert = require('node:assert/strict');
const { Sequelize, DataTypes } = require('sequelize');
const express = require('express');
const jwt = require('jsonwebtoken');

test('gateway routes, authorization, request forwarding and service failures', async t => {
    process.env.JWT_SECRET = 'test-gateway-secret-at-least-32-bytes';
    const sequelize = new Sequelize({ dialect: 'sqlite', storage: ':memory:', logging: false });
    const User = require('../src/models/user')(sequelize, DataTypes);
    const Booking = require('../src/models/booking')(sequelize, DataTypes);
    const Airline = require('../src/models/airline')(sequelize, DataTypes);
    const Flight = sequelize.define('Flight', { airlineId: DataTypes.INTEGER, totalSeats: DataTypes.INTEGER, price: DataTypes.INTEGER });
    await sequelize.sync();
    const airline = await Airline.create({ name: 'Test airline', stripeAccountId: 'acct_first' });
    const user = await User.create({ email: 'user@example.test', passwordHash: 'unused', role: 'customer' });
    await Flight.create({ airlineId: airline.id, id: 1, totalSeats: 5, price: 100 });
    const modelPath = require.resolve('../src/models');
    require.cache[modelPath] = { id: modelPath, filename: modelPath, loaded: true, exports: { Airline, User, Booking, Flight, sequelize } };
    await require('./seat-fixture')(t, sequelize, DataTypes);
    function service(routes) {
        const app = express();
        app.use(express.json());
        app.use('/api', require(routes));
        return app.listen(0, '127.0.0.1');
    }
    const flight = service('../src/routes/flight');
    const booking = service('../src/routes/booking');
    await Promise.all([flight, booking].map(server => new Promise(resolve => server.once('listening', resolve))));
    const flightUrl = 'http://127.0.0.1:' + flight.address().port;
    const bookingUrl = 'http://127.0.0.1:' + booking.address().port;
    const createGateway = require('../src/gateway-app');
    const gateway = createGateway({ flightServiceUrl: flightUrl, bookingServiceUrl: bookingUrl, rateLimitMax: 1000 }).listen(0, '127.0.0.1');
    await new Promise(resolve => gateway.once('listening', resolve));
    const gatewayUrl = 'http://127.0.0.1:' + gateway.address().port;
    t.after(async () => {
        await Promise.all([flight, booking, gateway].filter(server => server.listening).map(server => new Promise(resolve => server.close(resolve))));
        await sequelize.close();
    });
    const token = jwt.sign({ sub: user.id }, process.env.JWT_SECRET, { expiresIn: '1h' });
    async function request(base, method, path, body, tokenValue, key) {
        const headers = { 'content-type': 'application/json' };
        if (tokenValue) headers.authorization = 'Bearer ' + tokenValue;
        if (key) headers['x-idempotency-key'] = key;
        const response = await fetch(base + path, { method, headers, body: body && JSON.stringify(body) });
        return { status: response.status, data: await response.json().catch(() => null) };
    }
    assert.equal((await request(flightUrl, 'GET', '/api/v1/bookings')).status, 404);
    assert.equal((await request(bookingUrl, 'GET', '/api/v1/flights/1')).status, 404);
    assert.equal((await request(flightUrl, 'POST', '/api/v1/auth/signup', {})).status, 404);
    assert.equal((await request(bookingUrl, 'GET', '/api/v1/bookings')).status, 401);
    assert.equal((await request(flightUrl, 'PATCH', '/api/v1/flights/1/seats', { seats: 1 }, token)).status, 403);
    assert.equal((await request(gatewayUrl, 'GET', '/api/v1/info')).status, 200);
    assert.equal((await request(gatewayUrl, 'GET', '/api/v1/flights/1?x=1')).status, 200);
    assert.equal((await request(gatewayUrl, 'GET', '/api/v1/bookings')).status, 401);
    assert.equal((await request(gatewayUrl, 'GET', '/api/v1/bookings', null, 'invalid')).status, 401);
    assert.equal((await request(gatewayUrl, 'PATCH', '/api/v1/flights/1/seats', { seats: 1 }, token)).status, 403);
    const created = await request(gatewayUrl, 'POST', '/api/v1/bookings', { flightId: 1, noOfSeats: 2 }, token, 'gateway-test');
    assert.equal(created.status, 200);
    assert.equal(created.data.data.userId, user.id);
    assert.equal((await request(gatewayUrl, 'POST', '/api/v1/bookings', { flightId: 1, noOfSeats: 2 }, token, 'gateway-test')).data.data.id, created.data.data.id);
    assert.equal((await Flight.findByPk(1)).totalSeats, 3);
    const history = await request(gatewayUrl, 'GET', '/api/v1/bookings', null, token);
    assert.equal(history.data.data.length, 1);
    assert.equal((await request(gatewayUrl, 'POST', '/api/v1/auth/signup', { email: 'new@example.test', password: 'secure password' })).status, 201);
    assert.equal((await request(gatewayUrl, 'POST', '/api/v1/auth/login', { email: 'new@example.test', password: 'secure password' })).status, 200);
    assert.equal((await request(gatewayUrl, 'POST', '/api/v1/bookings/' + created.data.data.id + '/cancel', {}, token)).status, 200);
    assert.equal((await Flight.findByPk(1)).totalSeats, 5);
    await User.update({ role: 'admin' }, { where: { id: user.id } });
    assert.equal((await request(gatewayUrl, 'PATCH', '/api/v1/flights/1/seats', { seats: 1 }, token)).status, 200);
    await User.update({ role: 'customer' }, { where: { id: user.id } });
    assert.equal((await request(gatewayUrl, 'PATCH', '/api/v1/flights/1/seats', { seats: 1 }, token)).status, 403);
    assert.equal((await request(gatewayUrl, 'GET', '/api/v1/unknown')).status, 404);
    await new Promise(resolve => booking.close(resolve));
    assert.equal((await request(gatewayUrl, 'POST', '/api/v1/auth/login', { email: 'x@example.test', password: 'password' })).status, 502);
});

test('gateway enforces the configured request limit', async t => {
    const createGateway = require('../src/gateway-app');
    const server = createGateway({ flightServiceUrl: 'http://127.0.0.1:1', bookingServiceUrl: 'http://127.0.0.1:2', rateLimitMax: 2, rateLimitWindowMs: 60000 }).listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    t.after(() => new Promise(resolve => server.close(resolve)));
    const url = 'http://127.0.0.1:' + server.address().port + '/api/v1/info';
    assert.equal((await fetch(url)).status, 200);
    assert.equal((await fetch(url)).status, 200);
    assert.equal((await fetch(url)).status, 429);
});
