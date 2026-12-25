'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const bcrypt = require('bcryptjs');
const { randomBytes } = require('node:crypto');
const { sequelize, City, Airport, Airline, Airplane, Seat, Flight, User, Booking } = require('../src/models');
const { checkSeller } = require('../src/services/stripe-payment');
const { Seat_type } = require('../src/utils/common/enums');
const sources = ['airline_domestic_20270120', 'airline_international_20270120'];
const cabins = ['E', 'W', 'B', 'F'];
const demoSize = 15;

async function loadSource(db) {
    const [airports] = await sequelize.query(
        'SELECT a.code,a.name,a.address,a.countryCode,a.timeZone,c.name AS city FROM ' +
        db + '.Airports a JOIN ' + db + '.Cities c ON a.cityId=c.id ORDER BY a.id'
    );
    const [flights] = await sequelize.query(
        'SELECT f.*,a.modelNumber AS aircraft,a.capacity FROM ' + db +
        '.Flights f JOIN ' + db + '.Airplanes a ON a.id=f.airplaneId ORDER BY f.id'
    );
    return { airports, flights };
}

function layout(plane) {
    const seats = [];
    for (let i = 0; i < plane.capacity; i++) {
        const row = Math.floor(i / 6) + 1;
        const type = [Seat_type.FIRST_CLASS, Seat_type.BUSINESS, Seat_type.BUSINESS,
            Seat_type.PREMIUM_ECONOMY, Seat_type.PREMIUM_ECONOMY][row - 1] || Seat_type.ECONOMY;
        seats.push({ airplaneId: plane.id, row, col: 'ABCDEF'[i % 6], type });
    }
    return seats;
}

function roundTrips(flights, type) {
    const routes = new Map();
    for (const flight of flights) {
        const pair = [flight.departureAirportId, flight.arrivalAirportId].sort().join('-');
        if (flight.cabinClass === 'E' && !routes.has(pair)) routes.set(pair, flight);
    }
    assert.ok(routes.size >= demoSize);
    const result = [];
    for (const [i, flight] of [...routes.values()].slice(0, demoSize).entries()) {
        const duration = flight.arrivalTime - flight.departureTime;
        for (const [j, cabinClass] of cabins.entries()) {
            for (const returning of [false, true]) {
                const departureTime = new Date(Date.UTC(2027, 1, returning ? 17 : 10, 6 + j));
                const departureAirportId = returning ? flight.arrivalAirportId : flight.departureAirportId;
                const arrivalAirportId = returning ? flight.departureAirportId : flight.arrivalAirportId;
                result.push({
                    ...flight, departureAirportId, arrivalAirportId, departureTime,
                    arrivalTime: new Date(+departureTime + duration),
                    flightNumber: (type === 'domestic' ? 'DM' : 'IM') + (101 + i) + cabinClass + (returning ? 'R' : ''),
                    price: Math.round(flight.price * [1, 1.5, 2.5, 4][j]), cabinClass,
                    totalSeats: [36, 12, 12, 6][j], boardingGate: 'G' + (i + 1)
                });
            }
        }
    }
    return result;
}

async function seed() {
    assert.equal(sequelize.config.database, 'airline_booking_development');
    assert.match(process.env.STRIPE_SECRET_KEY, /^sk_test_/);
    const accounts = process.argv.slice(2);
    assert.equal(new Set(accounts).size, 2, 'Provide two connected sandbox account IDs');
    assert.equal(accounts.length, 2);
    const stripe = new (require('stripe'))(process.env.STRIPE_SECRET_KEY, { timeout: 15000 });
    for (const id of accounts) await checkSeller(stripe, id);
    const data = await Promise.all(sources.map(loadSource));
    const password = randomBytes(24).toString('base64url');
    const passwordHash = await bcrypt.hash(password, 12);
    const access = 'docs/demo-access.txt';
    fs.mkdirSync('docs', { recursive: true });
    assert.ok(!fs.existsSync(access), 'Existing demo credentials found');
    const rows = await sequelize.transaction(async transaction => {
        for (const model of [City, Airport, Airline, Airplane, Seat, Flight, User, Booking]) {
            assert.equal(await model.count({ transaction }), 0, 'Demo seed requires empty tables');
        }
        const sellers = [];
        for (const [i, stripeAccountId] of accounts.entries()) {
            sellers.push(await Airline.create({ name: 'Demo Airline ' + (i + 1), stripeAccountId }, { transaction }));
        }
        const airports = new Map();
        for (const source of data) {
            for (const airport of source.airports) airports.set(airport.code, airport);
        }
        const cities = new Map();
        for (const airport of airports.values()) {
            if (!cities.has(airport.city)) {
                cities.set(airport.city, await City.create({ name: airport.city }, { transaction }));
            }
            await Airport.create({
                code: airport.code, name: airport.name, address: airport.address,
                cityId: cities.get(airport.city).id, countryCode: airport.countryCode || 'IN',
                timeZone: airport.timeZone || 'Asia/Kolkata'
            }, { transaction });
        }
        const planes = new Map();
        const flights = [];
        for (const [i, source] of data.entries()) {
            const type = i ? 'international' : 'domestic';
            const capacity = new Map();
            for (const row of source.flights) {
                capacity.set(row.airplaneId, Math.max(capacity.get(row.airplaneId) || 0, row.totalSeats, row.capacity || 0));
            }
            for (const row of [...source.flights, ...roundTrips(source.flights, type)]) {
                const key = type + row.airplaneId;
                if (!planes.has(key)) {
                    const plane = await Airplane.create({
                        modelNumber: row.aircraft, capacity: capacity.get(row.airplaneId)
                    }, { transaction });
                    planes.set(key, plane);
                }
                const airplane = planes.get(key);
                const name = row.flightNumber.startsWith('DM') || row.flightNumber.startsWith('IM')
                    ? row.flightNumber : row.flightNumber + '-' + row.cabinClass;
                flights.push({
                    flightNumber: name, airlineId: sellers[(row.airplaneId + i) % 2].id,
                    airplaneId: airplane.id, modelNumber: airplane.modelNumber, flightType: type,
                    departureAirportId: row.departureAirportId, arrivalAirportId: row.arrivalAirportId,
                    departureTime: row.departureTime, arrivalTime: row.arrivalTime, price: row.price,
                    totalSeats: row.totalSeats, boardingGate: row.boardingGate, cabinClass: row.cabinClass
                });
            }
        }
        const seats = [...planes.values()].flatMap(layout);
        await Seat.bulkCreate(seats, { transaction, validate: true });
        await Flight.bulkCreate(flights, { transaction, validate: true });
        const users = [];
        for (let i = 1; i <= demoSize; i++) {
            for (const role of ['customer', 'admin', 'flight_company']) {
                const email = role + i + '@airline.example.test';
                const airlineId = role === 'flight_company' ? sellers[(i - 1) % 2].id : null;
                users.push({ email, passwordHash, role, airlineId,
                    additionalRoles: role === 'flight_company' ? ['customer'] : null });
            }
        }
        await User.bulkCreate(users, { transaction });
        return { cities: cities.size, airports: airports.size, planes: planes.size, seats: seats.length,
            flights: flights.length, users: users.length };
    });
    fs.writeFileSync(access, 'Local demo accounts only\nPassword: ' + password +
        '\nEmail: customer1@airline.example.test, admin1@airline.example.test or flight_company1@airline.example.test\n' +
        'Replace 1 with any number from 1 to 15. Odd company accounts manage airline 1 and even accounts manage airline 2.\n',
        { flag: 'wx', mode: 0o600 });
    console.log(rows);
}

sequelize.options.logging = false;
seed().catch(error => {
    console.error(error.name, error.original?.code || error.code || error.message.slice(0, 120));
    process.exitCode = 1;
}).finally(() => sequelize.close());
