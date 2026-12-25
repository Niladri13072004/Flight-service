const { confirm } = require('./stripe-fixture');
const test = require('node:test');
const assert = require('node:assert/strict');
const { Sequelize, DataTypes } = require('sequelize');
const express = require('express');

async function fixture(t) {
    const sequelize = new Sequelize({ dialect: 'sqlite', storage: ':memory:', logging: false });
    t.after(() => sequelize.close());
    const Airline = require('../src/models/airline')(sequelize, DataTypes);
    const Flight = sequelize.define('Flight', { airlineId: DataTypes.INTEGER, totalSeats: DataTypes.INTEGER, price: DataTypes.INTEGER });
    const Booking = require('../src/models/booking')(sequelize, DataTypes);
    const BookingConfirmation = require('../src/models/booking-confirmation')(sequelize, DataTypes);
    await sequelize.sync();
    const airline = await Airline.create({ name: 'Test airline', stripeAccountId: 'acct_first' });
    await Flight.create({ airlineId: airline.id, id: 1, totalSeats: 4, price: 100 });
    const path = require.resolve('../src/models');
    require.cache[path] = { id: path, filename: path, loaded: true, exports: { Airline, sequelize, Flight, Booking, BookingConfirmation } };
    for (const name of ['services/booking-service', 'repositories/booking-repository', 'repositories/flight-repository']) {
        delete require.cache[require.resolve('../src/' + name)];
    }
    const service = require('../src/services/booking-service');
    const seats = async () => (await Flight.findByPk(1)).totalSeats;
    const age = id => Booking.update({ createdAt: new Date(Date.now() - 301000) }, {
        where: { id }, silent: true
    });
    return { service, Booking, seats, age };
}

const request = { flightId: 1, userId: 7, noOfSeats: 2 };
const payment = bookingId => ({ bookingId, userId: 7, totalCost: 200 });

test('a failed booking insert rolls back the seat deduction', async t => {
    const { service, Booking, seats } = await fixture(t);
    Booking.addHook('beforeCreate', () => { throw new Error('Write failed'); });
    await assert.rejects(service.createBooking(request), /Write failed/);
    assert.equal(await seats(), 4);
    assert.equal(await Booking.count(), 0);
});

test('expiry retries failed releases and never restores a paid or cancelled hold', async t => {
    const { service, Booking, seats, age } = await fixture(t);
    const paid = await service.createBooking(request);
    const hold = await service.createBooking(request);
    await service.makePayment(payment(paid.id), 'paid');
    await confirm(service, paid);
    await age(paid.id);
    await age(hold.id);
    Booking.addHook('beforeUpdate', 'failure', () => { throw new Error('Write failed'); });
    assert.equal(await service.cancelOldBookking(), 0);
    assert.equal(await seats(), 0);
    assert.equal((await hold.reload()).status, 'initiated');
    Booking.removeHook('beforeUpdate', 'failure');
    assert.equal(await service.cancelOldBookking(), 1);
    assert.equal(await service.cancelOldBookking(), 0);
    assert.equal(await service.cancelBookking(hold.id), false);
    assert.equal(await seats(), 2);
    assert.equal((await paid.reload()).status, 'booked');
});

test('late payment commits the release before returning an error', async t => {
    const { service, seats, age } = await fixture(t);
    const hold = await service.createBooking(request);
    await age(hold.id);
    await assert.rejects(service.makePayment(payment(hold.id), 'late'), /expired/);
    assert.equal((await hold.reload()).status, 'cancelled');
    assert.equal(await service.cancelOldBookking(), 0);
    assert.equal(await seats(), 4);
});

test('customer cancellation rolls back a failed update and can be retried', async t => {
    const { service, Booking, seats } = await fixture(t);
    const hold = await service.createBooking(request);
    await service.makePayment(payment(hold.id), 'paid-key');
    await confirm(service, hold);
    Booking.addHook('beforeUpdate', 'failure', () => { throw new Error('Update failed'); });
    await assert.rejects(service.cancelCustomerBooking(hold.id, 7), /Update failed/);
    assert.equal((await hold.reload()).status, 'booked');
    assert.equal(await seats(), 2);
    Booking.removeHook('beforeUpdate', 'failure');
    assert.equal((await service.cancelCustomerBooking(hold.id, 7)).status, 'cancelled');
    assert.equal(await seats(), 4);
});

test('HTTP retries replay the original booking and payment across service reloads', async t => {
    const { seats, Booking } = await fixture(t);
    const app = express();
    app.use(express.json());
    const authPath = require.resolve('../src/middlewares/auth-middleware');
    require.cache[authPath] = { id: authPath, filename: authPath, loaded: true, exports: {
        authenticate: (req, res, next) => { req.user = { id: 7 }; next(); }
    } };
    app.use('/bookings', require('../src/routes/v1/booking'));
    const server = app.listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    t.after(() => new Promise(resolve => server.close(resolve)));
    const base = 'http://127.0.0.1:' + server.address().port + '/bookings';
    async function post(path, data, key) {
        const response = await fetch(base + path, {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'x-idempotency-key': key },
            body: JSON.stringify(data)
        });
        return { status: response.status, body: await response.json() };
    }
    const first = await post('', request, 'hold');
    assert.equal(first.status, 200);
    assert.equal(first.body.data.reservationKey, undefined);
    assert.equal((await post('', request, 'hold')).body.data.id, first.body.data.id);
    assert.equal((await post('', { ...request, noOfSeats: 1 }, 'hold')).status, 409);
    assert.equal((await post('', { ...request, noOfSeats: -1 }, 'invalid')).status, 400);
    const second = await post('', request, 'second');
    const data = payment(first.body.data.id);
    const paid = await post('/payments', data, 'pay');
    assert.equal(paid.status, 200);
    assert.equal(paid.body.data.status, 'pending');
    assert.equal(paid.body.data.clientSecret, 'test-secret');
    delete require.cache[require.resolve('../src/services/booking-service')];
    require('../src/services').BookingService = require('../src/services/booking-service');
    assert.deepEqual(await post('/payments', data, 'pay'), paid);
    assert.equal((await post('/payments', data, 'other')).status, 409);
    assert.equal((await post('/payments', payment(second.body.data.id), 'pay')).status, 409);
    assert.equal((await post('/payments', { ...data, totalCost: 1 }, 'pay')).status, 400);
    assert.equal((await Booking.findByPk(second.body.data.id)).status, 'initiated');
    assert.equal(await seats(), 0);
});
