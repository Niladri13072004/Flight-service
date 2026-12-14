'use strict';

// Creates a separate database; never modifies or overwrites an existing database.
const mysql = require('mysql2/promise');
const path = require('path');
const fs = require('fs');
require('dotenv').config({ path: path.join(__dirname, '../.env'), quiet: true });
const dataset = require('../data/domestic-flights-2027-01-20.json');
const database = 'airline_domestic_20270120';

async function main() {
    const connection = await mysql.createConnection({
        host: process.env.DB_HOST || '127.0.0.1',
        user: process.env.DB_USER || 'root',
        password: process.env.DB_PASSWORD || ''
    });
    try {
        const [existing] = await connection.query('SELECT SCHEMA_NAME FROM INFORMATION_SCHEMA.SCHEMATA WHERE SCHEMA_NAME = ?', [database]);
        if (existing.length) throw new Error(`Database ${database} already exists; refusing to overwrite it`);
        await connection.query('CREATE DATABASE `airline_domestic_20270120` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci');
    } finally { await connection.end(); }

    process.env.DB_NAME = database;
    const db = require('../src/models');
    try {
        const qi = db.sequelize.getQueryInterface();
        await qi.createTable('SequelizeMeta', { name: { type: db.Sequelize.STRING, allowNull: false, primaryKey: true } });
        const folder = path.join(__dirname, '../src/migrations');
        for (const file of fs.readdirSync(folder).filter(name => name.endsWith('.js')).sort()) {
            await require(path.join(folder, file)).up(qi, db.Sequelize);
            await qi.bulkInsert('SequelizeMeta', [{ name: file }]);
        }
        const airportRows = dataset.reference.slice(4, 24).filter(row => row.length >= 3 && /^[A-Z]{3}$/.test(row[0]));
        const airportCodes = new Set(airportRows.map(row => row[0]));
        const rows = dataset.flights.slice(1);
        if (rows.length !== 65 || rows.some(row => !airportCodes.has(row[1]) || !airportCodes.has(row[2]))) {
            throw new Error('Spreadsheet data is incomplete or references unknown airports');
        }
        await db.sequelize.transaction(async transaction => {
            for (const [code, name, cityName] of airportRows) {
                const [city] = await db.City.findOrCreate({ where: { name: cityName }, defaults: { name: cityName }, transaction });
                await db.Airport.create({ code, name, cityId: city.id, countryCode: 'IN' }, { transaction });
            }
            const planes = new Map();
            for (const row of rows) {
                const capacity = Number(row[6]);
                if (!planes.has(capacity)) {
                    const plane = await db.Airplane.create({ modelNumber: `Unspecified aircraft (${capacity} seats)`, capacity }, { transaction });
                    planes.set(capacity, plane.id);
                }
            }
            const toUTC = value => {
                const match = /^(\d{2})\/(\d{2})\/(\d{4}) (\d{2}):(\d{2})$/.exec(value);
                if (!match) throw new Error(`Invalid spreadsheet date: ${value}`);
                return new Date(`${match[3]}-${match[2]}-${match[1]}T${match[4]}:${match[5]}:00+05:30`);
            };
            for (const row of rows) {
                const fare = Number(String(row[5]).replace(/[^0-9]/g, ''));
                if (!fare || !planes.has(Number(row[6]))) throw new Error(`Invalid flight ${row[0]}`);
                const base = { flightNumber: row[0], departureAirportId: row[1], arrivalAirportId: row[2], departureTime: toUTC(row[3]), arrivalTime: toUTC(row[4]), airplaneId: planes.get(Number(row[6])), flightType: row[7] };
                for (const [cabinClass, price, totalSeats] of [
                    ['E', fare, Number(row[6])],
                    ['W', Math.round(fare * 1.5), 10],
                    ['B', Math.round(fare * 2.5), 8]
                ]) {
                    await db.Flight.create({ ...base, cabinClass, price, totalSeats }, { transaction });
                }
            }
        });
        console.log(JSON.stringify({ database, airports: await db.Airport.count(), flights: await db.Flight.count(), classes: ['E', 'W', 'B'] }));
    } finally { await db.sequelize.close(); }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
