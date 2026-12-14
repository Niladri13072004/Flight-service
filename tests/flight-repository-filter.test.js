const test = require('node:test');
const assert = require('node:assert/strict');
const { Sequelize, DataTypes } = require('sequelize');

test('filters flights by airport countries and cabin class', async () => {
    const db = new Sequelize({ dialect: 'sqlite', storage: ':memory:', logging: false });
    const Airport = db.define('Airport', { code: { type: DataTypes.STRING, unique: true }, countryCode: DataTypes.STRING });
    const Airplane = db.define('Airplane', { modelNumber: DataTypes.STRING });
    const Flight = db.define('Flight', { departureAirportId: DataTypes.STRING, arrivalAirportId: DataTypes.STRING, cabinClass: DataTypes.STRING });
    Flight.belongsTo(Airplane, { foreignKey: 'airplaneId' });
    Flight.belongsTo(Airport, { as: 'departureAirport', foreignKey: 'departureAirportId', targetKey: 'code', constraints: false });
    Flight.belongsTo(Airport, { as: 'arrivalAirport', foreignKey: 'arrivalAirportId', targetKey: 'code', constraints: false });
    const modelsPath = require.resolve('../src/models');
    require.cache[modelsPath] = { id: modelsPath, filename: modelsPath, loaded: true, exports: { Flight, Airport, Airplane } };
    const FlightRepository = require('../src/repositories/flight-repository');
    try {
        await db.sync();
        await Airport.bulkCreate([{ code: 'BOM', countryCode: 'IN' }, { code: 'DEL', countryCode: 'IN' }, { code: 'DXB', countryCode: 'AE' }, { code: 'UNK', countryCode: null }]);
        const airplane = await Airplane.create({ modelNumber: 'A320' });
        await Flight.bulkCreate([
            { departureAirportId: 'BOM', arrivalAirportId: 'DXB', cabinClass: 'F', airplaneId: airplane.id },
            { departureAirportId: 'BOM', arrivalAirportId: 'DEL', cabinClass: 'F', airplaneId: airplane.id },
            { departureAirportId: 'BOM', arrivalAirportId: 'DXB', cabinClass: 'E', airplaneId: airplane.id },
            { departureAirportId: 'BOM', arrivalAirportId: 'UNK', cabinClass: 'F', airplaneId: airplane.id }
        ]);
        const repo = new FlightRepository();
        assert.equal((await repo.getAllFlights({ cabinClass: 'F' }, [], 'true')).length, 1);
        assert.equal((await repo.getAllFlights({ cabinClass: 'F' }, [], 'false')).length, 1);
        assert.equal((await repo.getAllFlights({}, [], 'true')).length, 2);
        assert.equal((await repo.getAllFlights({}, [])).length, 4);
        for (const intl of [undefined, 'true', 'false']) {
            const flights = await repo.getAllFlights({ cabinClass: 'F' }, [], intl);
            const flight = flights[0].toJSON();
            assert.equal(flight.departureAirport.code, 'BOM');
            assert.ok(flight.arrivalAirport.code);
            assert.equal(flight.Airplane.modelNumber, 'A320');
        }
    } finally {
        await db.close();
    }
});
