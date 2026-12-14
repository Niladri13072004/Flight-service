'use strict';
const mysql = require('mysql2/promise');
const path = require('path');
const fs = require('fs');
require('dotenv').config({ path: path.join(__dirname, '../.env'), quiet: true });
const dataset = require('../data/international-flights-2027-01-20.json');
const { localTime } = require('../src/utils/helpers/zoned-date');
const database = 'airline_international_20270120';
const zones = {
    IN: 'Asia/Kolkata', AE: 'Asia/Dubai', QA: 'Asia/Qatar', SA: 'Asia/Riyadh', OM: 'Asia/Muscat', BH: 'Asia/Bahrain', KW: 'Asia/Kuwait',
    GB: 'Europe/London', DE: 'Europe/Berlin', FR: 'Europe/Paris', NL: 'Europe/Amsterdam', CH: 'Europe/Zurich', IT: 'Europe/Rome',
    CA: 'America/Toronto', SG: 'Asia/Singapore', TH: 'Asia/Bangkok', MY: 'Asia/Kuala_Lumpur', HK: 'Asia/Hong_Kong', JP: 'Asia/Tokyo',
    KR: 'Asia/Seoul', VN: 'Asia/Ho_Chi_Minh', LK: 'Asia/Colombo', NP: 'Asia/Kathmandu', BD: 'Asia/Dhaka', MV: 'Indian/Maldives', AU: 'Australia/Sydney'
};
const airportZones = { JFK: 'America/New_York', EWR: 'America/New_York', ORD: 'America/Chicago', SFO: 'America/Los_Angeles' };

async function main() {
    const connection = await mysql.createConnection({ host: process.env.DB_HOST || '127.0.0.1', user: process.env.DB_USER || 'root', password: process.env.DB_PASSWORD || '' });
    try {
        const [existing] = await connection.query('SELECT SCHEMA_NAME FROM INFORMATION_SCHEMA.SCHEMATA WHERE SCHEMA_NAME = ?', [database]);
        if (existing.length) throw new Error(`Database ${database} already exists; refusing to overwrite it`);
        await connection.query('CREATE DATABASE `airline_international_20270120` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci');
    } finally { await connection.end(); }
    process.env.DB_NAME = database;
    const db = require('../src/models');
    db.sequelize.options.logging = false;
    try {
        const qi = db.sequelize.getQueryInterface();
        await qi.createTable('SequelizeMeta', { name: { type: db.Sequelize.STRING, allowNull: false, primaryKey: true } });
        const folder = path.join(__dirname, '../src/migrations');
        for (const file of fs.readdirSync(folder).filter(name => name.endsWith('.js')).sort()) {
            await require(path.join(folder, file)).up(qi, db.Sequelize);
            await qi.bulkInsert('SequelizeMeta', [{ name: file }]);
        }
        const airports = dataset.reference.slice(9).filter(row => /^[A-Z]{3}$/.test(row[0] || '') && /^[A-Z]{2}$/.test(row[3] || ''));
        const byCode = new Map(airports.map(([code, name, city, country]) => [code, { name, city, country, zone: airportZones[code] || zones[country] }]));
        const rows = dataset.flights.slice(1);
        if (byCode.size !== airports.length || rows.some(row => !byCode.get(row[1])?.zone || !byCode.get(row[2])?.zone)) throw new Error('Missing airport or time zone');
        const parse = (value, code) => {
            const m = /^(\d{2})\/(\d{2})\/(\d{4}) (\d{2}:\d{2})$/.exec(value);
            if (!m) throw new Error(`Invalid date ${value}`);
            return localTime(`${m[3]}-${m[2]}-${m[1]}`, byCode.get(code).zone, m[4]);
        };
        const classCodes = { Economy: 'E', 'Premium Economy': 'W', Business: 'B', First: 'F' };
        await db.sequelize.transaction(async transaction => {
            for (const [code, a] of byCode) {
                const [city] = await db.City.findOrCreate({ where: { name: a.city }, defaults: { name: a.city }, transaction });
                await db.Airport.create({ code, name: a.name, cityId: city.id, countryCode: a.country, timeZone: a.zone }, { transaction });
            }
            const plane = await db.Airplane.create({ modelNumber: 'Unspecified aircraft', capacity: null }, { transaction });
            for (const row of rows) {
                const departureTime = parse(row[4], row[1]);
                const arrivalTime = parse(row[3], row[2]);
                const price = Number(String(row[5]).replace(/[^0-9]/g, ''));
                if (!classCodes[row[9]] || !price || arrivalTime <= departureTime) throw new Error(`Invalid flight data: ${row[0]}`);
                await db.Flight.create({ flightNumber: row[0], departureAirportId: row[1], arrivalAirportId: row[2], departureTime, arrivalTime, price, totalSeats: Number(row[6]), flightType: row[7], cabinClass: classCodes[row[9]], airplaneId: plane.id }, { transaction });
            }
        });
        console.log(JSON.stringify({ database, airports: await db.Airport.count(), cabinRecords: await db.Flight.count() }));
    } finally { await db.sequelize.close(); }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
