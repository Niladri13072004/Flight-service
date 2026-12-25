const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const Stripe = require('stripe');
const { Sequelize, DataTypes } = require('sequelize');

test('Stripe test payments require signed callbacks and settle once', async t => {
    process.env.STRIPE_SECRET_KEY = 'sk_test_fixture';
    process.env.STRIPE_WEBHOOK_SECRET = 'whsec_fixture';
    const sequelize = new Sequelize({ dialect: 'sqlite', storage: ':memory:', logging: false });
    const Booking = require('../src/models/booking')(sequelize, DataTypes);
    const BookingConfirmation = require('../src/models/booking-confirmation')(sequelize, DataTypes);
    const User = require('../src/models/user')(sequelize, DataTypes);
    const Airline = require('../src/models/airline')(sequelize, DataTypes);
    const Flight = sequelize.define('Flight', { airlineId: DataTypes.INTEGER, totalSeats: DataTypes.INTEGER, price: DataTypes.INTEGER });
    await sequelize.sync();
    await User.bulkCreate([7, 8].map(id => ({ id, email: id + '@example.test', passwordHash: 'fixture' })));
    process.env.JWT_SECRET = 'invoice-test-secret-at-least-32-bytes';
    const airline = await Airline.create({ name: 'Test airline', stripeAccountId: 'acct_first' });
    const flight = await Flight.create({ airlineId: airline.id, totalSeats: 4, price: 100 });
    const path = require.resolve('../src/models');
    require.cache[path] = { id: path, filename: path, loaded: true, exports: { User, Airline, sequelize, Booking, BookingConfirmation, Flight } };

    await require('./seat-fixture')(t, sequelize, DataTypes);
    const sdk = require.cache[require.resolve('stripe')];
    t.after(() => { sdk.exports = Stripe; });
    sdk.exports = class extends Stripe {
        constructor(...args) {
            super(...args);
            this.v2.core.accounts.retrieve = async id => ({
                livemode: false, configuration: { merchant: { capabilities: { card_payments: { status: 'active' } } } }
            });
            this.customers.create = async (params, options) => {
                assert.equal(params.email, '7@example.test');
                assert.match(options.stripeAccount, /^acct_(first|second)$/);
                return { id: 'cus_ticket' };
            };
            this.invoices.create = async (params, options) => {
                assert.equal(options.stripeAccount, 'acct_first');
                assert.equal(params.auto_advance, false);
                assert.equal(params.customer, 'cus_ticket');
                assert.equal(params.pending_invoice_items_behavior, 'exclude');
                assert.equal(invoice, undefined);
                invoice = { ...params, id: 'in_ticket', livemode: false, status: 'draft', lines: { data: [] } };
                return invoice;
            };
            this.invoiceItems.create = async (params, options) => {
                assert.equal(options.stripeAccount, 'acct_first');
                assert.equal(params.invoice, invoice.id);
                invoice.lines.data.push(params);
                invoice.total = params.amount;
            };
            this.invoices.finalizeInvoice = async () => {
                assert.equal(invoice.total, 20000);
                invoice.status = 'open';
                return invoice;
            };
            this.invoices.attachPayment = async (id, params, options) => {
                assert.equal(options.stripeAccount, 'acct_first');
                assert.equal(params.payment_intent, invoice.metadata.paymentIntent);
                invoice.status = 'paid';
                invoice.amount_paid = invoice.total;
                invoice.invoice_pdf = 'https://pay.stripe.com/test.pdf';
                throw new Error('Lost response after attaching payment');
            };
            this.invoices.retrieve = async (id, params, options) => {
                assert.equal(id, invoice.id);
                assert.equal(options.stripeAccount, 'acct_first');
                return invoice;
            };
            this.paymentIntents.create = async (params, options) => {
                calls.push(options.stripeAccount);
                const intent = { ...params, id: 'pi_' + params.metadata.bookingId, livemode: false, client_secret: 'test' };
                intents.set(intent.id, intent);
                return intent;
            };
            this.paymentIntents.retrieve = async (id, params, options) => {
                assert.deepEqual(params, {});
                calls.push(options.stripeAccount);
                return intents.get(id);
            };
            this.refunds.create = async (params, options) => {
                refunds.push(options.stripeAccount);
                return { status: 'succeeded' };
            };
        }
    };
    const stripe = require('../src/services/stripe-payment');
    const service = require('../src/services/booking-service');
    const app = express();
    const endpoint = '/api/v1/payments/stripe/webhook';
    app.post(endpoint, express.raw({ type: 'application/json' }), stripe.webhook);
    app.use('/api', require('../src/routes/booking'));
    const backend = app.listen(0, '127.0.0.1');
    await require('node:events').once(backend, 'listening');
    const origin = 'http://127.0.0.1:' + backend.address().port;
    const gateway = require('../src/gateway-app')({ flightServiceUrl: origin, bookingServiceUrl: origin })
        .listen(0, '127.0.0.1');
    await require('node:events').once(gateway, 'listening');
    t.after(async () => {
        await Promise.all([backend, gateway].map(s => new Promise(resolve => s.close(resolve))));
        await sequelize.close();
    });
    let invoice;
    const refunds = [];
    const calls = [];
    const intents = new Map();

    const base = 'http://127.0.0.1:' + gateway.address().port;
    const url = base + endpoint;
    const get = (path, sub) => fetch(base + path, {
        headers: sub ? { authorization: 'Bearer ' + require('jsonwebtoken').sign({ sub }, process.env.JWT_SECRET) } : {}
    });
    async function send(type, intent, secret = process.env.STRIPE_WEBHOOK_SECRET, account = 'acct_first') {
        const payload = JSON.stringify({ type, account, livemode: false, data: { object: intent } }, null, 2);
        const signature = Stripe.webhooks.generateTestHeaderString({ payload, secret });
        return (await fetch(url, { method: 'POST', body: payload,
            headers: { 'content-type': 'application/json', 'stripe-signature': signature } })).status;
    }
    async function start(key) {
        const booking = await service.createBooking({ flightId: flight.id, userId: 7, noOfSeats: 2 });
        const result = await service.makePayment({ bookingId: booking.id, userId: 7, totalCost: 200 }, key);
        assert.equal(result.status, 'pending');
        assert.equal(result.stripeAccountId, (await booking.reload()).stripeAccountId);
        const intent = intents.get(booking.stripeIntentId);
        return { booking, intent: { ...intent, status: 'succeeded', amount_received: 20000 } };
    }
    const success = 'payment_intent.succeeded';
    const failed = 'payment_intent.payment_failed';
    await flight.update({ airlineId: null });
    await assert.rejects(start('missing'), /airlineId/);
    assert.equal((await flight.reload()).totalSeats, 4);
    await flight.update({ airlineId: airline.id });
    const { booking, intent } = await start('one');
    const other = await Airline.create({ name: 'Second airline', stripeAccountId: 'acct_second' });
    await flight.update({ airlineId: other.id });
    await service.makePayment({ bookingId: booking.id, userId: 7, totalCost: 200 }, 'one');
    assert.equal(await send(success, intent, undefined, 'acct_second'), 400);
    assert.equal(await send(success, intent, 'wrong-secret'), 400);
    assert.equal(await send(success, { ...intent, amount_received: 1 }), 400);
    assert.equal(await send(success, { ...intent, currency: 'usd' }), 400);
    assert.equal(await send(failed, { ...intent, status: 'requires_payment_method' }), 200);
    assert.equal((await booking.reload()).paymentStatus, 'failed');
    assert.equal(booking.status, 'pending');
    assert.equal(await BookingConfirmation.count(), 0);
    const download = '/api/v1/bookings/' + booking.id + '/invoice';
    assert.equal((await get(download, 7)).status, 404);
    assert.equal(await send(success, intent), 200);
    assert.equal(await send(success, intent), 200);
    assert.equal(await send(failed, intent), 200);
    assert.equal((await booking.reload()).status, 'booked');
    assert.equal(booking.paymentStatus, 'succeeded');
    assert.equal(await BookingConfirmation.count(), 1);

    assert.equal((await get(download, 7)).status, 409);
    intents.set(intent.id, intent);
    await stripe.issuePendingInvoices();
    assert.equal((await booking.reload()).invoiceStatus, 'pending');
    assert.equal(booking.stripeInvoiceId, 'in_ticket');
    await stripe.issuePendingInvoices();
    await stripe.issuePendingInvoices();
    assert.equal((await booking.reload()).invoiceStatus, 'ready');
    assert.equal(invoice.lines.data.length, 1);
    const history = await (await get('/api/v1/bookings', 7)).json();
    assert.equal(history.data[0].invoiceUrl, download);
    assert.equal(history.data[0].stripeInvoiceId, undefined);
    assert.equal((await get(download)).status, 401);
    assert.equal((await get(download, 8)).status, 404);
    await service.cancelCustomerBooking(booking.id, 7);
    const fetchPdf = global.fetch;
    t.after(() => { global.fetch = fetchPdf; });
    const storage = 'https://stripe-upload-api.s3.us-west-1.amazonaws.com/test.pdf';
    global.fetch = (url, options) => {
        if (url === invoice.invoice_pdf) return Response.redirect(storage);
        if (String(url) === storage) return new Response('%PDF-test');
        return fetchPdf(url, options);
    };
    const pdf = await get(download, 7);
    assert.equal(pdf.status, 200);
    assert.equal(pdf.headers.get('content-type'), 'application/pdf');
    assert.match(pdf.headers.get('content-disposition'), /attachment/);
    assert.equal(pdf.headers.get('cache-control'), 'private, no-store');
    assert.equal(await pdf.text(), '%PDF-test');
    const late = await start('two');
    await Booking.update({ createdAt: new Date(Date.now() - 310000) }, { where: { id: late.booking.id }, silent: true });
    assert.equal(await send(success, late.intent, undefined, 'acct_second'), 200);
    assert.equal(await send(success, late.intent, undefined, 'acct_second'), 200);
    assert.equal((await late.booking.reload()).status, 'cancelled');
    assert.equal(late.booking.paymentStatus, 'refunded');
    assert.deepEqual(refunds, ['acct_first', 'acct_second']);
    assert.equal(late.booking.invoiceStatus, null);
    assert.deepEqual(calls, ['acct_first', 'acct_first', 'acct_first', 'acct_first', 'acct_second']);
    const legacy = await Booking.create({ flightId: flight.id, userId: 7, noOfSeats: 1, totalCost: 100,
        status: 'pending', stripeIntentId: 'pi_legacy', paymentKey: 'legacy' });
    const original = { id: 'pi_legacy', livemode: false, amount: 10000, amount_received: 10000,
        currency: 'inr', metadata: { bookingId: String(legacy.id), userId: '7' }, status: 'succeeded' };
    assert.equal(await send(success, original), 400);
    assert.equal(await send(success, original, undefined, null), 200);
    assert.equal((await legacy.reload()).status, 'booked');
    assert.equal((await flight.reload()).totalSeats, 4);
    assert.equal(await BookingConfirmation.count(), 2);
});
