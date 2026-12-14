'use strict';
// Update only the two dated datasets, matching every row before applying any changes.
const mysql = require('mysql2/promise');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../.env'), quiet: true });
const source = require('../data/aircraft-models-2027-01-20.json');
const { localTime } = require('../src/utils/helpers/zoned-date');
const targets = [
  { name: 'airline_domestic_20270120', rows: source.domestic, domestic: true },
  { name: 'airline_international_20270120', rows: source.international, domestic: false }
];
const classes = { Economy: 'E', 'Premium Economy': 'W', Business: 'B', First: 'F' };
function date(value, zone) {
  const m = /^(\d{2})\/(\d{2})\/(\d{4}) (\d{2}:\d{2})$/.exec(value);
  if (!m) throw new Error(`Invalid date: ${value}`);
  return localTime(`${m[3]}-${m[2]}-${m[1]}`, zone, m[4]).getTime();
}
async function main() {
  const c = await mysql.createConnection({ host: process.env.DB_HOST || '127.0.0.1', user: process.env.DB_USER || 'root', password: process.env.DB_PASSWORD || '', timezone: 'Z' });
  try {
    for (const target of targets) {
      const [flights] = await c.query(`SELECT f.id, f.flightNumber, f.departureAirportId, f.arrivalAirportId, f.departureTime, f.cabinClass, a.timeZone, p.capacity FROM \`${target.name}\`.Flights f JOIN \`${target.name}\`.Airports a ON a.code=f.departureAirportId JOIN \`${target.name}\`.Airplanes p ON p.id=f.airplaneId`);
      const assignments = new Map();
      for (const row of target.rows.slice(1)) {
        const [number, departure, arrival] = row;
        const model = row[target.domestic ? 8 : 10];
        if (!model || typeof model !== 'string') throw new Error(`Missing model for ${number}`);
        const when = row[target.domestic ? 3 : 4];
        const matching = flights.filter(f => f.flightNumber === number && f.departureAirportId === departure && f.arrivalAirportId === arrival && new Date(f.departureTime).getTime() === date(when, target.domestic ? 'Asia/Kolkata' : f.timeZone) && (target.domestic || f.cabinClass === classes[row[9]]));
        if (matching.length !== (target.domestic ? 3 : 1)) throw new Error(`Unexpected flight matches for ${target.name} ${number}: ${matching.length}`);
        for (const flight of matching) {
          if (assignments.has(flight.id)) throw new Error(`Duplicate assignment for ${number}`);
          assignments.set(flight.id, model);
        }
      }
      if (assignments.size !== flights.length) throw new Error(`Unmatched flights in ${target.name}: ${flights.length - assignments.size}`);
      target.assignments = assignments;
      target.capacities = new Map(flights.map(f => [f.id, f.capacity]));
      const [columns] = await c.query(`SHOW COLUMNS FROM \`${target.name}\`.Flights LIKE 'modelNumber'`);
      target.hasColumn = columns.length > 0;
      console.log(`${target.name}: validated ${assignments.size} flight records`);
    }
    if (!process.argv.includes('--apply')) return;
    for (const target of targets) {
      if (!target.hasColumn) await c.query(`ALTER TABLE \`${target.name}\`.Flights ADD COLUMN modelNumber VARCHAR(255) NULL`);
    }
    await c.beginTransaction();
    try {
      for (const target of targets) {
        const planes = new Map();
        for (const [id, model] of target.assignments) {
          const capacity = target.capacities.get(id);
          const key = JSON.stringify([model, capacity]);
          if (!planes.has(key)) {
            const [existing] = await c.query(`SELECT id FROM \`${target.name}\`.Airplanes WHERE modelNumber = ? AND capacity <=> ? ORDER BY id LIMIT 1`, [model, capacity]);
            if (existing.length) planes.set(key, existing[0].id);
            else {
              const [created] = await c.query(`INSERT INTO \`${target.name}\`.Airplanes (modelNumber, capacity, createdAt, updatedAt) VALUES (?, ?, NOW(), NOW())`, [model, capacity]);
              planes.set(key, created.insertId);
            }
          }
          await c.query(`UPDATE \`${target.name}\`.Flights SET modelNumber = ?, airplaneId = ? WHERE id = ?`, [model, planes.get(key), id]);
        }
        const [rows] = await c.query(`SELECT f.id, f.modelNumber, p.modelNumber AS airplaneModel, p.capacity FROM \`${target.name}\`.Flights f JOIN \`${target.name}\`.Airplanes p ON p.id=f.airplaneId`);
        if (rows.length !== target.assignments.size || rows.some(r => r.modelNumber !== target.assignments.get(r.id) || r.airplaneModel !== r.modelNumber || r.capacity !== target.capacities.get(r.id))) throw new Error(`Verification failed for ${target.name}`);
        await c.query(`INSERT IGNORE INTO \`${target.name}\`.SequelizeMeta (name) VALUES (?)`, ['20261213000000-add-flight-model-number.js']);
      }
      await c.commit();
      console.log('Both databases updated and verified.');
    } catch (error) { await c.rollback(); throw error; }
  } finally { await c.end(); }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
