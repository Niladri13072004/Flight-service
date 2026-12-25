const test = require('node:test');
const assert = require('node:assert/strict');
const { Op } = require('sequelize');

const calls = [];
const repositoryPath = require.resolve('../src/repositories');
require.cache[repositoryPath] = {
    id: repositoryPath,
    filename: repositoryPath,
    loaded: true,
    exports: { FlightRepository: class {
        async getAllFlights(filter, sort, intl) {
            calls.push({ filter, sort, intl });
            return [filter.departureAirportId];
        }
    } }
};
const { getAllFlights } = require('../src/services/flight-service');

test('one-way searches the departure date and preserves sorting', async () => {
    calls.length = 0;
    const result = await getAllFlights({ tripType: 'O', trips: 'bom-del', tripDate: '2027-01-10', sort: 'price_ASC' });
    assert.deepEqual(result, ['BOM']);
    assert.equal(calls[0].filter.departureTime[Op.gte].toISOString(), '2027-01-10T00:00:00.000Z');
    assert.equal(calls[0].filter.departureTime[Op.lt].toISOString(), '2027-01-11T00:00:00.000Z');
    assert.deepEqual(calls[0].sort, [['price', 'ASC']]);
});

test('searches a local calendar day using the configured UTC offset', async () => {
    const previous = process.env.FLIGHT_SEARCH_UTC_OFFSET_MINUTES;
    try {
        process.env.FLIGHT_SEARCH_UTC_OFFSET_MINUTES = '330';
        calls.length = 0;
        await getAllFlights({ tripDate: '2027-01-20' });
        assert.equal(calls[0].filter.departureTime[Op.gte].toISOString(), '2027-01-19T18:30:00.000Z');
        assert.equal(calls[0].filter.departureTime[Op.lt].toISOString(), '2027-01-20T18:30:00.000Z');
    } finally {
        if (previous === undefined) delete process.env.FLIGHT_SEARCH_UTC_OFFSET_MINUTES;
        else process.env.FLIGHT_SEARCH_UTC_OFFSET_MINUTES = previous;
    }
});

test('validates and forwards international and cabin filters to both legs', async () => {
    calls.length = 0;
    await getAllFlights({ tripType: 'R', trips: 'BOM-DEL', tripDate: '2027-01-10', returnDate: '2027-01-15', intl: 'true', cabinClass: 'F' });
    assert.equal(calls[0].filter.cabinClass, 'F');
    assert.equal(calls[1].filter.cabinClass, 'F');
    assert.equal(calls[0].intl, 'true');
    assert.equal(calls[1].intl, 'true');
    for (const filters of [{ intl: 'yes' }, { cabinClass: 'X' }, { cabinClass: ['F'] }]) {
        await assert.rejects(getAllFlights(filters), error => error.statusCode === 400);
    }
});

test('round-trip searches the reversed route and sorts both legs', async () => {
    calls.length = 0;
    const result = await getAllFlights({ tripType: 'R', trips: 'BOM-DEL', tripDate: '2027-01-10', returnDate: '2027-01-15', sort: 'price_ASC' });
    assert.deepEqual(result, { outboundFlights: ['BOM'], returnFlights: ['DEL'] });
    assert.equal(calls[1].filter.arrivalAirportId, 'BOM');
    assert.equal(calls[1].filter.departureTime[Op.gte].toISOString(), '2027-01-15T00:00:00.000Z');
    assert.deepEqual(calls[1].sort, calls[0].sort);
});

test('rejects missing, invalid, and out-of-order dates', async () => {
    for (const filters of [
        { tripType: 'O' },
        { tripType: 'R', tripDate: '2027-01-10', trips: 'BOM-DEL' },
        { tripType: 'R', tripDate: '2027-01-10', returnDate: '2027-01-09', trips: 'BOM-DEL' },
        { tripType: 'O', tripDate: '2027-02-30' },
        { tripType: 'O', tripDate: '2027-01-10', returnDate: '2027-01-11' }
    ]) {
        await assert.rejects(getAllFlights(filters), error => error.statusCode === 400);
    }
});

test('legacy searches without trip type still return an array', async () => {
    assert.ok(Array.isArray(await getAllFlights({})));
});

test('defaults to one passenger and supports the existing travellers filter', async () => {
    calls.length = 0;
    await getAllFlights({});
    assert.equal(calls[0].filter.totalSeats[Op.gte], 1);
    await getAllFlights({ travellers: '3' });
    assert.equal(calls[1].filter.totalSeats[Op.gte], 3);
});

test('applies adult, child and infant counts to both round-trip legs', async () => {
    calls.length = 0;
    await getAllFlights({ tripType: 'R', trips: 'BOM-DEL', tripDate: '2027-01-10', returnDate: '2027-01-15', paxType: 'A-2_C-1_I-1' });
    assert.equal(calls[0].filter.totalSeats[Op.gte], 4);
    assert.equal(calls[1].filter.totalSeats[Op.gte], 4);
});

test('rejects malformed passenger counts and conflicting filters', async () => {
    for (const filters of [
        { paxType: 'A-0_C-1_I-0' },
        { paxType: 'A-1_C--1_I-0' },
        { paxType: 'A-1_C-0' },
        { paxType: 'A-9007199254740992_C-0_I-0' },
        { paxType: 'A-1_C-0_I-0', travellers: '1' }
    ]) {
        await assert.rejects(getAllFlights(filters), error => error.statusCode === 400);
    }
});

test('GET response displays the effective passenger type', async () => {
    const servicesPath = require.resolve('../src/services');
    require.cache[servicesPath] = {
        id: servicesPath, filename: servicesPath, loaded: true,
        exports: { Flightservice: { getAllFlights } }
    };
    const controller = require('../src/controllers/flight-controller');
    for (const [query, expected] of [
        [{}, 'A-1_C-0_I-0'],
        [{ paxType: 'A-2_C-1_I-0' }, 'A-2_C-1_I-0'],
        [{ travellers: '3' }, null]
    ]) {
        let body;
        const res = { status(code) { assert.equal(code, 200); return this; }, json(value) { body = value; } };
        await controller.getAllFlights({ query }, res);
        assert.equal(body.paxType, expected);
        assert.ok(Array.isArray(body.data));
    }
});

test('validates sort fields and directions before querying', async () => {
    for (const sort of ['', 'price', 'price_sideways', 'unknown_ASC', 'price_ASC.', ['price_ASC']]) {
        await assert.rejects(getAllFlights({ sort }), error => error.statusCode === 400);
    }
    calls.length = 0;
    await getAllFlights({ sort: 'price_ASC.departureTime_DESC' });
    assert.deepEqual(calls[0].sort, [['price', 'ASC'], ['departureTime', 'DESC']]);
});

test('reports airports with missing time zones instead of silently omitting flights', async () => {
    const repo = require('../src/repositories').FlightRepository.prototype;
    const original = repo.getDepartureAirports;
    const previous = process.env.FLIGHT_SEARCH_AIRPORT_TIMEZONES;
    try {
        repo.getDepartureAirports = async () => [{ code: 'BLR', timeZone: null }];
        process.env.FLIGHT_SEARCH_AIRPORT_TIMEZONES = 'true';
        await assert.rejects(getAllFlights({ trips: 'BLR-HBX', tripDate: '2027-01-20' }), error => error.statusCode === 500 && error.message.includes('BLR'));
    } finally {
        repo.getDepartureAirports = original;
        if (previous === undefined) delete process.env.FLIGHT_SEARCH_AIRPORT_TIMEZONES;
        else process.env.FLIGHT_SEARCH_AIRPORT_TIMEZONES = previous;
    }
});

test('separate airport and price filters support single bounds, round trips, and validation', async () => {
    calls.length = 0;
    await getAllFlights({ departureAirportId: 'blr', minPrice: '100' });
    assert.equal(calls[0].filter.departureAirportId, 'BLR');
    assert.equal(calls[0].filter.arrivalAirportId, undefined);
    assert.equal(calls[0].filter.price[Op.gte], 100);
    await getAllFlights({ arrivalAirportId: 'hbx', maxPrice: '200' });
    assert.equal(calls[1].filter.arrivalAirportId, 'HBX');
    assert.equal(calls[1].filter.price[Op.lte], 200);
    calls.length = 0;
    await getAllFlights({ tripType: 'R', departureAirportId: 'blr', arrivalAirportId: 'hbx',
        tripDate: '2027-01-10', returnDate: '2027-01-15', minPrice: '0', maxPrice: '200' });
    assert.equal(calls[0].filter.departureAirportId, 'BLR');
    assert.equal(calls[1].filter.departureAirportId, 'HBX');
    assert.equal(calls[1].filter.arrivalAirportId, 'BLR');
    assert.equal(calls[1].filter.price[Op.gte], 0);
    assert.equal(calls[1].filter.price[Op.lte], 200);
    for (const filters of [
        { departureAirportId: 'xx' }, { arrivalAirportId: ['BLR'] },
        { minPrice: '-1' }, { maxPrice: '1.5' }, { minPrice: '9007199254740992' },
        { minPrice: '200', maxPrice: '100' }, { trips: 'BLR-HBX', departureAirportId: 'BLR' },
        { price: '1-2', maxPrice: '2' },
        { tripType: 'R', tripDate: '2027-01-10', returnDate: '2027-01-15', departureAirportId: 'BLR' }
    ]) {
        await assert.rejects(getAllFlights(filters), error => error.statusCode === 400);
    }
});
