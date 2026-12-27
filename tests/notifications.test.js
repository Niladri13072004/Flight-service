const { confirm } = require('./stripe-fixture');
const test = require('node:test');
const assert = require('node:assert/strict');
const { Sequelize, DataTypes } = require('sequelize');

test('payment outbox, broker retries, delivery deduplication and cancellation', async t => {
    const sequelize = new Sequelize({ dialect: 'sqlite', storage: ':memory:', logging: false });
    t.after(() => sequelize.close());
    const Booking = require('../src/models/booking')(sequelize, DataTypes);
    const BookingConfirmation = require('../src/models/booking-confirmation')(sequelize, DataTypes);
    const User = require('../src/models/user')(sequelize, DataTypes);
    const Airline = require('../src/models/airline')(sequelize, DataTypes);
    const Flight = sequelize.define('Flight', { airlineId: DataTypes.INTEGER,
        totalSeats: DataTypes.INTEGER, price: DataTypes.INTEGER, flightNumber: DataTypes.STRING,
        departureAirportId: DataTypes.STRING, arrivalAirportId: DataTypes.STRING, departureTime: DataTypes.DATE
    });
    await sequelize.sync();
    const airline = await Airline.create({ name: 'Test airline', stripeAccountId: 'acct_first' });
    const path = require.resolve('../src/models');
    require.cache[path] = { id: path, filename: path, loaded: true, exports: { Airline, sequelize, Booking, BookingConfirmation, User, Flight } };
    await require('./seat-fixture')(t, sequelize, DataTypes);
    const service = require('../src/services/booking-service');
    const { publishPending, consume } = require('../src/services/booking-confirmations');
    const user = await User.create({ email: 'customer@example.test', passwordHash: 'unused' });
    const flight = await Flight.create({ airlineId: airline.id, totalSeats: 10, price: 100, flightNumber: 'AB123',
        departureAirportId: 'BLR', arrivalAirportId: 'DEL', departureTime: new Date('2030-01-01T00:00Z') });
    const reserve = () => service.createBooking({ userId: user.id, flightId: flight.id, noOfSeats: 2 });
    const pay = async booking => {
        await service.makePayment({ bookingId: booking.id, userId: user.id, totalCost: 200 }, 'pay-' + booking.id);
        await confirm(service, booking);
    };
    const booking = await reserve();
    BookingConfirmation.addHook('beforeCreate', 'failure', () => { throw new Error('Outbox unavailable'); });
    await assert.rejects(pay(booking), /Outbox unavailable/);
    assert.equal((await booking.reload()).status, 'pending');
    BookingConfirmation.removeHook('beforeCreate', 'failure');
    await pay(booking);
    await pay(booking);
    assert.equal(await BookingConfirmation.count(), 1);

    const messages = [], emails = [];
    let acknowledgements = 0;
    const channel = {
        sendToQueue(queue, content, options) { messages.push({ content, options }); },
        async waitForConfirms() { throw new Error('Disconnected'); },
        ack() { acknowledgements++; },
        reject(message, requeue) { assert.equal(requeue, false); }
    };
    const publish = () => publishPending(channel, 'test');
    const receive = message => consume(channel, message, transport, 'sender@example.test');
    const transport = { async sendMail(mail) { emails.push(mail); return { accepted: [mail.to] }; } };
    await assert.rejects(publish(), /Disconnected/);
    assert.equal((await BookingConfirmation.findByPk(booking.id)).publishedAt, null);
    channel.waitForConfirms = async () => {};
    await publish();
    assert.equal(messages[1].options.persistent, true);
    assert.deepEqual(JSON.parse(messages[1].content), { bookingId: booking.id, attempts: 0 });
    await receive(messages[0]);
    await receive(messages[1]);
    assert.equal(acknowledgements, 2);
    assert.equal(emails.length, 1);
    assert.equal(emails[0].to, user.email);
    assert.match(emails[0].text, /AB123/);
    assert.equal(emails[0].attachments[0].content.subarray(0, 5).toString(), '%PDF-');
    assert.ok((await BookingConfirmation.findByPk(booking.id)).sentAt);

    const cancelled = await reserve();
    await pay(cancelled);
    await publish();
    await service.cancelCustomerBooking(cancelled.id, user.id);
    await receive(messages[2]);
    assert.ok((await BookingConfirmation.findByPk(cancelled.id)).skippedAt);
    assert.equal(emails.length, 1);

    const retry = await reserve();
    await pay(retry);
    await publish();
    await consume(channel, messages[3], { sendMail: async () => { throw new Error('SMTP offline'); } }, 'sender@example.test');
    const event = await BookingConfirmation.findByPk(retry.id);
    assert.equal(event.attempts, 0);
    assert.ok(event.sendingAt);
    assert.equal(event.sentAt, null);
    await receive(messages[3]);
    await publish();
    assert.equal(messages.length, 4);
    assert.equal(emails.length, 1);

    // SMTP acceptance followed by a failed database write must never resend.
    const accepted = await reserve();
    await pay(accepted);
    await publish();
    let sent = 0;
    BookingConfirmation.addHook('beforeBulkUpdate', 'sent-fails', options => {
        if (options.attributes.sentAt) throw new Error('Database unavailable');
    });
    await consume(channel, messages[4], { sendMail: async () => { sent++; return { accepted: [user.email] }; } }, 'sender@example.test');
    BookingConfirmation.removeHook('beforeBulkUpdate', 'sent-fails');
    await receive(messages[4]);
    assert.equal(sent, 1);
    assert.equal(emails.length, 1);
    const unresolved = await BookingConfirmation.findByPk(accepted.id);
    assert.ok(unresolved.sendingAt);
    assert.equal(unresolved.sentAt, null);
    await receive({ content: Buffer.from('invalid') });
});
