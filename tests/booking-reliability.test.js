const { confirm } = require('./stripe-fixture');
const test = require('node:test');
const assert = require('node:assert/strict');
const { Sequelize, DataTypes } = require('sequelize');
const express = require('express');

async function fixture(t) {
    const sequelize = new Sequelize({ dialect: 'sqlite', storage: ':memory:', logging: false });
    t.after(() => sequelize.close());
    const Airline = require('../src/models/airline')(sequelize, DataTypes);
    const Flight = sequelize.define('Flight', { cabinClass: DataTypes.STRING, departureAirportId: DataTypes.STRING, arrivalAirportId: DataTypes.STRING,
        departureTime: DataTypes.DATE, arrivalTime: DataTypes.DATE, airlineId: DataTypes.INTEGER, totalSeats: DataTypes.INTEGER, price: DataTypes.INTEGER });
    const Booking = require('../src/models/booking')(sequelize, DataTypes);
    const BookingConfirmation = require('../src/models/booking-confirmation')(sequelize, DataTypes);
    await sequelize.sync();
    const airline = await Airline.create({ name: 'Test airline', stripeAccountId: 'acct_first' });
    await Flight.create({ airlineId: airline.id, id: 1, totalSeats: 4, price: 100 });
    const path = require.resolve('../src/models');
    require.cache[path] = { id: path, filename: path, loaded: true, exports: { Airline, sequelize, Flight, Booking, BookingConfirmation } };
    const server = await require('./seat-fixture')(t, sequelize, DataTypes);
    for (const name of ['services/booking-service', 'repositories/booking-repository', 'repositories/flight-repository']) {
        delete require.cache[require.resolve('../src/' + name)];
    }
    const service = require('../src/services/booking-service');
    const seats = async () => (await Flight.findByPk(1)).totalSeats;
    const age = id => Booking.update({ createdAt: new Date(Date.now() - 301000) }, {
        where: { id }, silent: true
    });
    return { service, Booking, seats, age, server };
}

const request = { flightId: 1, userId: 7, noOfSeats: 2 };
const payment = bookingId => ({ bookingId, userId: 7, totalCost: 200 });

test('a failed booking insert leaves inventory untouched', async t => {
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

test('lost HTTP replies and a booking restart recover the original price and release once', async t => {
    const { service, Booking, seats, server } = await fixture(t);
    let lose = true;
    server.prependListener('request', (req, res) => {
        if (!lose) return;
        lose = false;
        res.end = () => res.destroy();
    });
    await assert.rejects(service.createBooking(request, 'lost'), error => error.statusCode === 503);
    assert.equal(await seats(), 2);
    const pending = await Booking.findOne();
    assert.equal(pending.seatState, 'reserve_pending');
    await assert.rejects(service.makePayment(payment(pending.id), 'pay'), error => error.statusCode === 400);
    await require('../src/models').Flight.update({ price: 500 }, { where: { id: 1 } });
    delete require.cache[require.resolve('../src/services/booking-service')];
    const restarted = require('../src/services/booking-service');
    await restarted.recoverOperations();
    const held = await restarted.createBooking(request, 'lost');
    assert.equal(held.totalCost, 200);
    assert.equal(held.seatState, 'held');
    assert.equal(await seats(), 2);
    lose = true;
    assert.equal((await restarted.cancelCustomerBooking(held.id, 7)).seatState, 'release_pending');
    assert.equal(await seats(), 4);
    await restarted.recoverOperations();
    await restarted.cancelCustomerBooking(held.id, 7);
    assert.equal((await held.reload()).seatState, 'released');
    assert.equal(await seats(), 4);
});

test('flight outage leaves history available and late success schedules one refund', async t => {
    const { service, Booking, seats, server } = await fixture(t);
    const stripe = require('../src/services/stripe-payment');
    const original = stripe.refund;
    let attempts = 0;
    stripe.refund = async () => {
        if (++attempts === 1) throw new Error('Refund unavailable');
        return 'refunded';
    };
    t.after(() => { stripe.refund = original; });
    const held = await service.createBooking(request, 'outage');
    await service.makePayment(payment(held.id), 'outage-pay');
    const port = server.address().port;
    await new Promise(resolve => server.close(resolve));
    assert.equal((await service.cancelCustomerBooking(held.id, 7)).seatState, 'release_pending');
    await assert.rejects(confirm(service, held), /Refund unavailable/);
    await confirm(service, held);
    assert.equal((await held.reload()).paymentStatus, 'refund_due');
    assert.equal((await service.listBookings(7))[0].status, 'cancelled');
    assert.equal(await seats(), 2);
    await assert.rejects(service.createBooking(request, 'offline'), e => e.statusCode === 503);
    const delayed = await Booking.findOne({ where: { reservationKey: 'offline' } });
    await service.cancelCustomerBooking(delayed.id, 7);
    server.listen(port, '127.0.0.1');
    await require('node:events').once(server, 'listening');
    await service.recoverOperations();
    await service.recoverOperations();
    assert.equal((await held.reload()).paymentStatus, 'refunded');
    assert.equal((await delayed.reload()).seatState, 'released');
    assert.equal(attempts, 2);
    assert.equal(await seats(), 4);
    const late = await fetch(require('../src/config').ServerConfig.FLIGHT_SERVICE_URL + '/api/v1/internal/seats/reserve', {
        method: 'POST', headers: { 'content-type': 'application/json', 'x-flight-service-token': process.env.FLIGHT_SERVICE_TOKEN },
        body: JSON.stringify({ bookingId: delayed.id, flightId: 1, noOfSeats: 2 })
    });
    assert.equal(late.status, 409);
    assert.equal(await seats(), 4);
});

test('a declined reservation stays declined even after seats become available', async t => {
    const { service, seats } = await fixture(t);
    const held = await service.createBooking({ ...request, noOfSeats: 4 });
    await assert.rejects(service.createBooking(request, 'declined'), /Not enough seats/);
    await service.cancelCustomerBooking(held.id, 7);
    await assert.rejects(service.createBooking(request, 'declined'), /Not enough seats/);
    assert.equal(await seats(), 4);
});

test('numbered seats enforce cabin, uniqueness, replay and release', async t => {
    const { service } = await fixture(t);
    const { Flight } = require('../src/models');
    const flight = await Flight.findByPk(1);
    await flight.update({ cabinClass: 'E', departureTime: new Date(Date.now() + 86400000) });
    const map = await require('../src/services/seat-map').seatMap(flight);
    const passenger = { type: 'Adult', firstName: 'Ray', lastName: 'Roy' };
    const body = { flightIds: [1], passengers: [passenger], seats: [[map.available[0]]],
        phone: '+919999999999', email: 'ray@example.test' };
    for (const seat of ['1A', '5A', '14A', map.blocked[0]]) {
        await assert.rejects(service.checkout({ ...body, seats: [[seat]] }, 7, 'invalid'), { statusCode: 409 });
    }
    const duplicate = { ...body, passengers: [passenger, passenger], seats: [Array(2).fill(map.available[0])] };
    await assert.rejects(service.checkout(duplicate, 7, 'duplicate'), { statusCode: 400 });
    const [first] = await service.checkout(body, 7, 'seat-one');
    assert.equal((await service.checkout(body, 7, 'seat-one'))[0].id, first.id);
    await assert.rejects(service.checkout(body, 8, 'seat-two'), { statusCode: 409 });
    await service.cancelCustomerBooking(first.id, 7);
    assert.deepEqual((await service.checkout(body, 8, 'seat-two'))[0].journey.seats, body.seats);
});

test('missed successful payment callbacks are reconciled exactly once', async t => {
    const { service, Booking, seats, age } = await fixture(t);
    const stripe = require('../src/services/stripe-payment');
    const oldRetrieve = stripe.retrieveIntent;
    const oldRefund = stripe.refund;
    let refunds = 0;
    t.after(() => { stripe.retrieveIntent = oldRetrieve; stripe.refund = oldRefund; });
    const booking = await service.createBooking(request);
    await service.makePayment({ bookingId: booking.id, userId: 7, totalCost: 200 }, 'missed-callback');
    const saved = await Booking.findByPk(booking.id);
    stripe.retrieveIntent = async row => ({
        id: row.stripeIntentId, livemode: false, currency: 'inr', amount: 20000, amount_received: 20000,
        status: 'succeeded', metadata: { bookingId: String(row.id), userId: '7' }
    });
    stripe.refund = async () => { refunds++; return 'refunded'; };
    await age(saved.id);
    await service.cancelBookking(saved.id, true);
    assert.equal(await seats(), 4);
    await service.reconcilePayments();
    await service.reconcilePayments();
    const result = await Booking.findByPk(saved.id);
    assert.equal(result.paymentStatus, 'refunded');
    assert.equal(result.seatState, 'released');
    assert.equal(refunds, 1);
});

test('round-trip checkout replays both holds and compensates a rejected return', async t => {
    const { service, Booking, seats } = await fixture(t);
    const { Flight } = require('../src/models');
    const future = Date.now() + 86400000;
    await Flight.update({
        departureAirportId: 'DEL', arrivalAirportId: 'BOM',
        departureTime: new Date(future), arrivalTime: new Date(future + 3600000)
    }, { where: { id: 1 } });
    const back = await Flight.create({
        airlineId: 1, totalSeats: 1, price: 150, departureAirportId: 'BOM', arrivalAirportId: 'DEL',
        departureTime: new Date(future + 86400000), arrivalTime: new Date(future + 90000000)
    });
    const body = {
        flightIds: [1, back.id], passengers: [{ firstName: 'Riya', lastName: 'Sen', type: 'Adult' }],
        email: 'customer@example.test', phone: '+919999999999'
    };
    const trip = await service.checkout(body, 7, 'first-trip');
    const repeat = await service.checkout(body, 7, 'first-trip');
    assert.deepEqual(repeat.map(b => b.id), trip.map(b => b.id));
    assert.equal(trip[0].journey.id, trip[1].journey.id);
    assert.equal(await seats(), 3);
    assert.equal((await back.reload()).totalSeats, 0);
    await assert.rejects(service.checkout(body, 8, 'first-trip'), { statusCode: 409 });
    await assert.rejects(service.checkout({ ...body, passengers: [] }, 7, 'empty'), { statusCode: 400 });
    await assert.rejects(service.checkout(body, 7, 'another-trip'), { statusCode: 409 });
    assert.equal(await seats(), 3);
    assert.equal(await Booking.count({ where: { status: 'cancelled' } }), 2);
});

test('one payment confirms both legs and cancellation through either leg refunds once', async t => {
    const { service, Booking, seats } = await fixture(t);
    const { Flight, BookingConfirmation, Airline } = require('../src/models');
    const stripe = require('../src/services/stripe-payment');
    const original = { ...stripe };
    t.after(() => Object.assign(stripe, original));
    const future = Date.now() + 86400000;
    await Flight.update({ departureAirportId: 'DEL', arrivalAirportId: 'BOM',
        departureTime: new Date(future), arrivalTime: new Date(future + 3600000) }, { where: { id: 1 } });
    const seller = await Airline.create({ name: 'Second airline', stripeAccountId: 'acct_second' });
    const back = await Flight.create({ airlineId: seller.id, totalSeats: 2, price: 150,
        departureAirportId: 'BOM', arrivalAirportId: 'DEL',
        departureTime: new Date(future + 86400000), arrivalTime: new Date(future + 90000000) });
    const body = { flightIds: [1, back.id], passengers: [{ firstName: 'Riya', lastName: 'Sen', type: 'Adult' }],
        email: 'customer@example.test', phone: '+919999999999' };
    const [out, inbound] = await service.checkout(body, 7, 'round');
    const data = { bookingId: inbound.id, userId: 7, totalCost: 250 };
    await assert.rejects(service.makePayment({ ...data, totalCost: 150 }, 'partial'), { statusCode: 400 });
    let intent;
    stripe.start = async booking => {
        intent = { ...await original.start(booking), amount: booking.journey.total * 100,
            amount_received: 25000, status: 'succeeded' };
        return intent;
    };
    const paid = await service.makePayment(data, 'payment');
    assert.equal(paid.stripeAccountId, null);
    await assert.rejects(service.makePayment({ ...data, bookingId: out.id }, 'other'), { statusCode: 409 });
    await assert.rejects(service.applyPaymentEvent('payment_intent.succeeded', intent, 'acct_first'), { statusCode: 400 });
    await service.applyPaymentEvent('payment_intent.succeeded', intent);
    await service.applyPaymentEvent('payment_intent.succeeded', intent);
    assert.equal(await Booking.count({ where: { status: 'booked' } }), 2);
    assert.equal(await BookingConfirmation.count(), 1);
    assert.equal(await Booking.count({ where: { invoiceStatus: 'pending' } }), 1);
    const transfers = [], reversals = [];
    stripe.transfer = async (primary, leg) => {
        transfers.push(leg.totalCost);
        return 'tr_' + leg.id;
    };
    stripe.reverseTransfer = async leg => reversals.push(leg.transferId);
    await service.recoverOperations();
    await service.recoverOperations();
    assert.deepEqual(transfers.sort(), [100, 150]);
    let refunds = 0;
    stripe.refund = async () => { refunds++; return 'refunded'; };
    await service.cancelCustomerBooking(inbound.id, 7);
    await service.cancelCustomerBooking(out.id, 7);
    await service.recoverOperations();
    assert.equal(refunds, 1);
    assert.equal(reversals.length, 2);
    assert.equal(await seats(), 4);
    assert.equal((await back.reload()).totalSeats, 2);
    assert.equal(await Booking.count({ where: { paymentStatus: 'refunded' } }), 2);
});
