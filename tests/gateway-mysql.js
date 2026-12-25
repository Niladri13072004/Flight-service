const test = require('node:test');
const assert = require('node:assert/strict');
const mysql = require('mysql2/promise');
const { spawn, spawnSync } = require('node:child_process');
const net = require('node:net');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
require('dotenv').config({ path: path.resolve(__dirname, '../.env'), quiet: true });

test('gateway connects independently routed services with MySQL', { timeout: 120000 }, async () => {
    const name = `gateway_test_${randomBytes(8).toString('hex')}`;
    const connection = await mysql.createConnection({ host: process.env.DB_HOST || '127.0.0.1', port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USER || 'root', password: process.env.DB_PASSWORD || '' });
    const children = [];
    let created = false;
    let output = '';
    try {
        await connection.query(`CREATE DATABASE \`${name}\``);
        created = true;
        const env = { ...process.env, NODE_ENV: 'test', DB_NAME: name, FLIGHT_SERVICE_TOKEN: randomBytes(32).toString('hex'), JWT_SECRET: 'temporary-test-secret-at-least-32-bytes' };
        const cli = require.resolve('sequelize-cli/lib/sequelize');
        for (const command of ['db:migrate', 'db:seed:all']) {
            const result = spawnSync(process.execPath, [cli, command], { cwd: path.resolve(__dirname, '..'), env, encoding: 'utf8', windowsHide: true });
            assert.equal(result.status, 0, `${command} failed: ${result.stdout}\n${result.stderr}`);
        }
        await connection.changeUser({ database: name });
        await connection.query("INSERT INTO Airlines (name, stripeAccountId) VALUES ('Test airline', 'acct_first')");
        const [planes] = await connection.query("SELECT id FROM Airplanes WHERE modelNumber = 'airbus340' LIMIT 1");
        await connection.query("INSERT INTO Flights (flightNumber, airplaneId, departureAirportId, arrivalAirportId, departureTime, arrivalTime, price, totalSeats, flightType, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(), NOW())", ['GATEWAY1', planes[0].id, 'BLR', 'HBX', '2030-01-20 06:00:00', '2030-01-20 07:00:00', 100, 4, 'domestic']);
        await connection.query("UPDATE Flights SET airlineId = 1 WHERE id = 1");
        async function freePort() {
            return new Promise((resolve, reject) => {
                const socket = net.createServer();
                socket.on('error', reject);
                socket.listen(0, '127.0.0.1', () => { const port = socket.address().port; socket.close(() => resolve(port)); });
            });
        }
        const flightPort = await freePort(), bookingPort = await freePort(), gatewayPort = await freePort();
        const settings = { ...env, FLIGHT_PORT: String(flightPort), BOOKING_PORT: String(bookingPort), GATEWAY_PORT: String(gatewayPort), FLIGHT_SERVICE_URL: `http://127.0.0.1:${flightPort}`, BOOKING_SERVICE_URL: `http://127.0.0.1:${bookingPort}` };
        for (const script of ['src/index.js', 'src/booking-index.js', 'src/gateway-index.js']) {
            const child = spawn(process.execPath, [script], { cwd: path.resolve(__dirname, '..'), env: settings, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
            children.push(child);
            child.stdout.on('data', chunk => { output += chunk; });
            child.stderr.on('data', chunk => { output += chunk; });
        }
        const gateway = `http://127.0.0.1:${gatewayPort}`;
        const flight = `http://127.0.0.1:${flightPort}`;
        const booking = `http://127.0.0.1:${bookingPort}`;
        for (const base of [flight, booking, gateway]) {
            let ready = false;
            for (let i = 0; i < 100; i++) {
                if (children.some(child => child.exitCode !== null)) throw new Error(`Server exited: ${output}`);
                try { ready = (await fetch(base + '/api/v1/info')).ok; if (ready) break; } catch {}
                await new Promise(resolve => setTimeout(resolve, 100));
            }
            assert.ok(ready, `Server did not start: ${output}`);
        }
        async function call(base, method, endpoint, body, token, key) {
            const headers = { 'content-type': 'application/json' };
            if (token) headers.authorization = 'Bearer ' + token;
            if (key) headers['x-idempotency-key'] = key;
            const response = await fetch(base + endpoint, { method, headers, body: body && JSON.stringify(body) });
            return { status: response.status, body: await response.json().catch(() => null) };
        }
        assert.equal((await call(flight, 'GET', '/api/v1/bookings')).status, 404);
        assert.equal((await call(booking, 'GET', '/api/v1/flights/1')).status, 404);
        assert.equal((await call(gateway, 'GET', '/api/v1/flights/1')).status, 200);
        assert.equal((await call(gateway, 'GET', '/api/v1/bookings')).status, 401);
        const credentials = { email: 'gateway@example.test', password: 'secure password' };
        assert.equal((await call(gateway, 'POST', '/api/v1/auth/signup', credentials)).status, 201);
        const login = await call(gateway, 'POST', '/api/v1/auth/login', credentials);
        assert.equal(login.status, 200);
        const token = login.body.data.token;
        assert.equal((await call(gateway, 'PATCH', '/api/v1/flights/1/seats', { seats: 1 }, token)).status, 403);
        const reserved = await call(gateway, 'POST', '/api/v1/bookings', { flightId: 1, noOfSeats: 2 }, token, 'gateway-reserve');
        assert.equal(reserved.status, 200);
        assert.equal(reserved.body.data.stripeAccountId, undefined);
        const [owners] = await connection.query('SELECT stripeAccountId FROM Bookings');
        assert.equal(owners[0].stripeAccountId, 'acct_first');
        const replay = await call(gateway, 'POST', '/api/v1/bookings', { flightId: 1, noOfSeats: 2 }, token, 'gateway-reserve');
        assert.equal(replay.body.data.id, reserved.body.data.id);
        const history = await call(gateway, 'GET', '/api/v1/bookings', null, token);
        assert.equal(history.body.data.length, 1);
        const cancelled = await call(gateway, 'POST', '/api/v1/bookings/' + reserved.body.data.id + '/cancel', {}, token);
        assert.equal(cancelled.body.data.status, 'cancelled');
        const [rows] = await connection.query('SELECT totalSeats FROM Flights WHERE id = 1');
        assert.equal(rows[0].totalSeats, 4);
        const cities = '/api/v1/cities';
        const editFlight = '/api/v1/flights/1';
        const cityList = await call(flight, 'GET', cities);
        assert.equal(cityList.status, 200);
        const prefix = await call(flight, 'GET', cities + '?name=ben');
        assert.equal(prefix.status, 200);
        assert.deepEqual(prefix.body.data.map(city => city.name), ['Bengaluru']);
        assert.deepEqual((await call(flight, 'GET', cities + '?name=eng')).body.data, []);
        assert.deepEqual((await call(flight, 'GET', cities + '?name=%25')).body.data, []);
        assert.deepEqual((await call(flight, 'GET', cities + '?name=_')).body.data, []);
        assert.equal((await call(flight, 'GET', cities + '?name=')).body.data.length, cityList.body.data.length);
        assert.equal((await call(flight, 'GET', cities + '?name=Ben&name=Hub')).status, 400);
        assert.equal((await call(flight, 'GET', cities + '?name=Ben')).body.data[0].name, 'Bengaluru');
        const linked = cityList.body.data.find(city => city.name === 'Bengaluru');
        assert.equal((await call(flight, 'GET', cities + '/' + linked.id)).body.data.name, 'Bengaluru');
        for (const base of [gateway, flight]) {
            assert.equal((await call(base, 'PATCH', editFlight, { price: 120 })).status, 401);
            assert.equal((await call(base, 'PATCH', editFlight, { price: 120 }, token)).status, 403);
            assert.equal((await call(base, 'PATCH', cities + '/' + linked.id, { name: 'New' }, token)).status, 403);
            assert.equal((await call(base, 'DELETE', cities + '/' + linked.id, null, token)).status, 403);
        }
        const second = { email: 'gateway-second@example.test', password: 'secure password' };
        const secondSignup = await call(gateway, 'POST', '/api/v1/auth/signup', second);
        assert.equal(secondSignup.status, 201);
        const rolePath = '/api/v1/auth/users/' + secondSignup.body.data.id + '/role';
        assert.equal((await call(gateway, 'PATCH', rolePath, { role: 'admin' }, token)).status, 403);
        await connection.query("UPDATE Users SET role = 'admin' WHERE email = ?", [credentials.email]);
        assert.equal((await call(gateway, 'PATCH', rolePath, { role: 'admin' }, token)).body.data.role, 'admin');
        const secondLogin = await call(gateway, 'POST', '/api/v1/auth/login', second);
        assert.equal((await call(gateway, 'PATCH', rolePath, { role: 'customer' }, token)).body.data.role, 'customer');
        assert.equal((await call(gateway, 'PATCH', rolePath, { role: 'admin' }, secondLogin.body.data.token)).status, 403);
        const flightData = {
            flightNumber: 'AUTO1', airplaneId: planes[0].id, airlineId: 1,
            departureAirportId: 'BLR', arrivalAirportId: 'HBX',
            departureTime: '2030-01-20T06:00:00Z', arrivalTime: '2030-01-20T07:00:00Z',
            price: 100, flightType: 'domestic'
        };
        assert.equal((await call(flight, 'POST', '/api/v1/flights', flightData)).status, 401);
        const autoFlight = await call(flight, 'POST', '/api/v1/flights', flightData, token);
        assert.equal(autoFlight.status, 201);
        assert.equal(autoFlight.body.data.totalSeats, 900);
        const duplicate = await call(flight, 'POST', '/api/v1/flights', { ...flightData, flightNumber: 'auto1' }, token);
        assert.equal(duplicate.status, 409);
        const nextDay = await call(flight, 'POST', '/api/v1/flights', {
            ...flightData, departureTime: '2030-01-21T06:00:00Z', arrivalTime: '2030-01-21T07:00:00Z'
        }, token);
        assert.equal(nextDay.status, 201);
        assert.equal((await call(flight, 'PATCH', '/api/v1/flights/' + nextDay.body.data.id, {
            departureTime: '2030-01-20T06:00:00Z', arrivalTime: '2030-01-20T07:00:00Z'
        }, token)).status, 409);
        assert.equal((await call(flight, 'PATCH', '/api/v1/flights/' + nextDay.body.data.id, {
            flightNumber: 'UPDATED'
        }, token)).status, 200);
        assert.equal((await call(flight, 'PATCH', '/api/v1/flights/' + nextDay.body.data.id, {
            flightNumber: 'AUTO1'
        }, token)).status, 200);

        const suppliedSeats = await call(flight, 'POST', '/api/v1/flights', { ...flightData, flightNumber: 'AUTO2', totalSeats: 1 }, token);
        assert.equal(suppliedSeats.body.data.totalSeats, 900);
        assert.equal((await call(flight, 'PATCH', '/api/v1/flights/' + suppliedSeats.body.data.id, { flightNumber: 'AUTO1' }, token)).status, 409);
        const utcBoundary = await call(flight, 'POST', '/api/v1/flights', {
            ...flightData, flightNumber: 'AUTO1', departureTime: '2030-01-21T01:00:00+05:30',
            arrivalTime: '2030-01-21T02:00:00+05:30'
        }, token);
        assert.equal(utcBoundary.status, 409);

        assert.equal((await call(flight, 'POST', '/api/v1/flights', { ...flightData, airplaneId: 9999 }, token)).status, 400);
        await connection.query('UPDATE Airplanes SET capacity = NULL WHERE id = ?', [planes[0].id]);
        assert.equal((await call(flight, 'POST', '/api/v1/flights', { ...flightData, flightNumber: 'AUTO3' }, token)).status, 400);
        await connection.query('UPDATE Airplanes SET capacity = 0 WHERE id = ?', [planes[0].id]);
        const emptyPlane = await call(flight, 'POST', '/api/v1/flights', { ...flightData, flightNumber: 'AUTO4' }, token);
        assert.equal(emptyPlane.status, 201);
        assert.equal(emptyPlane.body.data.totalSeats, 0);
        const multiplePath = '/api/v1/auth/users/' + secondSignup.body.data.id + '/roles/';
        const company = await call(booking, 'POST', multiplePath + 'flight_company', {}, token);
        assert.deepEqual(company.body.data.roles, ['customer', 'flight_company']);
        const addAdmin = await call(booking, 'POST', multiplePath + 'admin', {}, token);
        assert.deepEqual(addAdmin.body.data.roles, ['customer', 'flight_company', 'admin']);
        assert.equal((await call(flight, 'PATCH', editFlight, { price: 100 }, secondLogin.body.data.token)).status, 200);
        const competing = { ...flightData, flightNumber: 'RACE1' };
        const outcomes = await Promise.all([
            call(flight, 'POST', '/api/v1/flights', competing, token),
            call(flight, 'POST', '/api/v1/flights', competing, secondLogin.body.data.token)
        ]);
        assert.deepEqual(outcomes.map(result => result.status).sort(), [201, 409]);
        const removeAdmin = await call(booking, 'DELETE', multiplePath + 'admin', null, token);
        assert.deepEqual(removeAdmin.body.data.roles, ['customer', 'flight_company']);
        assert.equal((await call(flight, 'PATCH', editFlight, { price: 100 }, secondLogin.body.data.token)).status, 403);
        await connection.query("INSERT INTO Airlines (name, stripeAccountId) VALUES ('Other airline', 'acct_second')");
        await connection.query('UPDATE Airplanes SET capacity = 10 WHERE id = ?', [planes[0].id]);
        const airlinePath = '/api/v1/auth/users/' + secondSignup.body.data.id + '/airline';
        const companyToken = secondLogin.body.data.token;
        assert.equal((await call(booking, 'PATCH', airlinePath, { airlineId: 1 }, companyToken)).status, 403);
        assert.equal((await call(booking, 'PATCH', airlinePath, { airlineId: 999 }, token)).status, 400);
        assert.equal((await call(booking, 'PATCH', airlinePath, {}, token)).status, 400);
        assert.equal((await call(flight, 'PATCH', editFlight, { price: 110 }, companyToken)).status, 403);
        assert.equal((await call(booking, 'PATCH', airlinePath, { airlineId: 1 }, token)).body.data.airlineId, 1);
        assert.equal((await call(gateway, 'PATCH', editFlight, { price: 110 }, companyToken)).status, 200);
        const companyFlight = await call(flight, 'POST', '/api/v1/flights', { ...flightData, flightNumber: 'COMPANY1', airlineId: undefined }, companyToken);
        assert.equal(companyFlight.status, 201);
        assert.equal(companyFlight.body.data.airlineId, 1);
        assert.equal(companyFlight.body.data.totalSeats, 10);
        assert.equal((await call(flight, 'POST', '/api/v1/flights', { ...flightData, flightNumber: 'WRONG1', airlineId: 2 }, companyToken)).status, 403);
        assert.equal((await call(flight, 'PATCH', editFlight, { airlineId: 2 }, companyToken)).status, 403);
        const secondAirlineFlight = await call(flight, 'POST', '/api/v1/flights', { ...flightData, flightNumber: 'OTHER1', airlineId: 2 }, token);
        assert.equal(secondAirlineFlight.status, 201);
        const otherFlight = '/api/v1/flights/' + secondAirlineFlight.body.data.id;
        assert.equal((await call(flight, 'PATCH', otherFlight, { price: 55 }, companyToken)).status, 403);
        assert.equal((await call(flight, 'PATCH', otherFlight + '/seats', { seats: 1 }, companyToken)).status, 403);
        assert.equal((await call(flight, 'PATCH', '/api/v1/flights/' + companyFlight.body.data.id + '/seats', { seats: 1 }, companyToken)).status, 200);
        assert.equal((await call(flight, 'PATCH', cities + '/' + linked.id, { name: 'No access' }, companyToken)).status, 403);
        assert.equal((await call(booking, 'PATCH', airlinePath, { airlineId: 2 }, token)).status, 200);
        assert.equal((await call(flight, 'PATCH', editFlight, { price: 120 }, companyToken)).status, 403);
        assert.equal((await call(flight, 'PATCH', otherFlight, { price: 120 }, companyToken)).status, 200);
        assert.equal((await call(booking, 'PATCH', airlinePath, { airlineId: null }, token)).status, 200);
        assert.equal((await call(flight, 'PATCH', otherFlight, { price: 130 }, companyToken)).status, 403);
        assert.equal((await call(booking, 'PATCH', airlinePath, { airlineId: 2 }, token)).status, 200);
        assert.equal((await call(booking, 'DELETE', multiplePath + 'flight_company', null, token)).status, 200);
        assert.equal((await call(flight, 'PATCH', otherFlight, { price: 130 }, companyToken)).status, 403);

        const createdCity = await call(gateway, 'POST', cities, { name: '  Pune  ' }, token);
        assert.equal(createdCity.status, 201);
        const city = cities + '/' + createdCity.body.data.id;
        assert.equal((await call(flight, 'GET', city)).body.data.name, 'Pune');
        assert.equal((await call(gateway, 'PATCH', city, { name: 'Bengaluru' }, token)).status, 409);
        assert.equal((await call(flight, 'PATCH', city, { name: ' ' }, token)).status, 400);
        assert.equal((await call(gateway, 'PATCH', city, { name: 'Mumbai' }, token)).body.data.name, 'Mumbai');
        assert.equal((await call(gateway, 'DELETE', city, null, token)).status, 200);
        assert.equal((await call(gateway, 'GET', city)).status, 404);
        assert.equal((await call(gateway, 'DELETE', cities + '/' + linked.id, null, token)).status, 409);

        const edit = await call(gateway, 'PATCH', editFlight, {
            airlineId: 2,
            price: 120, departureTime: '2030-01-20T06:30:00Z', boardingGate: 'A1'
        }, token);
        assert.equal(edit.status, 200);
        assert.equal(edit.body.data.price, 120);
        for (const bad of [{ totalSeats: 999 }, { price: -1 }, { cabinClass: 'X' },
            { departureTime: '2030-01-20T08:00:00Z' }, { arrivalTime: '2030-02-30T08:00:00Z' },
            { arrivalAirportId: 'BLR' }, { departureAirportId: 'ZZZ' }, { airplaneId: 999 }, { airlineId: 999 }]) {
            assert.equal((await call(flight, 'PATCH', editFlight, bad, token)).status, 400);
        }
        assert.equal((await call(flight, 'PATCH', '/api/v1/flights/999', { price: 100 }, token)).status, 404);
        const saved = (await call(flight, 'GET', editFlight)).body.data;
        assert.equal(saved.airlineId, 2);
        assert.equal(saved.price, 120);
        assert.equal(saved.boardingGate, 'A1');
        assert.equal(saved.departureTime, '2030-01-20T06:30:00.000Z');
        assert.equal(saved.totalSeats, 4);
        assert.equal((await call(gateway, 'PATCH', '/api/v1/flights/1/seats', { seats: 1 }, token)).status, 200);

        const internal = '/api/v1/internal/seats/reserve';
        assert.equal((await call(flight, 'POST', internal, {})).status, 401);
        assert.equal((await call(gateway, 'POST', internal, {}, token)).status, 404);
        const reserve = key => call(booking, 'POST', '/api/v1/bookings', { flightId: 1, noOfSeats: 2 }, token, key);
        const attempts = await Promise.all([reserve('race-a'), reserve('race-a'), reserve('race-b')]);
        assert.equal(attempts[0].status, attempts[1].status);
        assert.deepEqual([attempts[0].status, attempts[2].status].sort(), [200, 400]);
        const winner = attempts.find(result => result.status === 200).body.data;
        const inventory = async () => (await connection.query('SELECT totalSeats FROM Flights WHERE id=1'))[0][0].totalSeats;
        assert.equal(await inventory(), 1);
        const cancel = () => call(booking, 'POST', '/api/v1/bookings/' + winner.id + '/cancel', {}, token);
        const cancellations = await Promise.all([cancel(), cancel()]);
        assert.ok(cancellations.every(r => r.status === 200 && r.body.data.seatState === 'released'));
        assert.equal(await inventory(), 3);

        // Race a successful payment callback against cancellation with the real MySQL row locks.
        const prior = { DB_NAME: process.env.DB_NAME, FLIGHT_SERVICE_URL: process.env.FLIGHT_SERVICE_URL,
            FLIGHT_SERVICE_TOKEN: process.env.FLIGHT_SERVICE_TOKEN };
        process.env.DB_NAME = name;
        process.env.FLIGHT_SERVICE_URL = flight;
        process.env.FLIGHT_SERVICE_TOKEN = settings.FLIGHT_SERVICE_TOKEN;
        const { sequelize, Booking } = require('../src/models');
        sequelize.options.logging = false;
        try {
            const { confirm } = require('./stripe-fixture');
            const service = require('../src/services/booking-service');
            let refunds = 0;
            require('../src/services/stripe-payment').refund = async () => { refunds++; return 'refunded'; };
            const ticket = (await reserve('payment-race')).body.data;
            await service.makePayment({ bookingId: ticket.id, userId: ticket.userId, totalCost: ticket.totalCost }, 'race-pay');
            const pending = await Booking.findByPk(ticket.id);
            await Promise.all([confirm(service, pending), service.cancelCustomerBooking(ticket.id, ticket.userId)]);
            await confirm(service, pending);
            await service.recoverOperations();
            assert.equal((await pending.reload()).status, 'cancelled');
            assert.equal(pending.seatState, 'released');
            assert.equal(pending.paymentStatus, 'refunded');
            assert.equal(refunds, 1);
            assert.equal(await inventory(), 3);
        } finally {
            await sequelize.close();
            for (const [key, value] of Object.entries(prior)) {
                if (value === undefined) delete process.env[key];
                else process.env[key] = value;
            }
        }
    } finally {
        await Promise.all(children.map(child => {
            if (child.exitCode !== null) return Promise.resolve();
            const exited = new Promise(resolve => child.once('exit', resolve));
            child.kill();
            return exited;
        }));
        if (created) await connection.query(`DROP DATABASE \`${name}\``);
        await connection.end();
    }
});
