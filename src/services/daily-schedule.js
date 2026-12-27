const { Flight, Airplane, sequelize } = require('../models');
const { localTime } = require('../utils/helpers/zoned-date');

const sources = ['airline_domestic_20270120', 'airline_international_20270120'];
let schedule;

// Only the seeded demo database has the matching aircraft and connected sellers.
function enabled() {
  return (
    process.env.DEMO_DAILY_SCHEDULE === 'true' && sequelize.config.database === 'airline_booking_development'
  );
}

async function loadSchedule() {
  const rows = [];
  for (const source of sources) {
    const [flights] = await sequelize.query(`
            SELECT f.flightNumber, f.airplaneId, f.airlineId, f.modelNumber, f.flightType,
                   s.departureAirportId, s.arrivalAirportId, s.price, s.totalSeats,
                   s.boardingGate, s.cabinClass, s.departureTime, s.arrivalTime, a.timeZone
            FROM ${source}.Flights s
            JOIN Flights f ON BINARY f.flightNumber = CONCAT(s.flightNumber,'-',s.cabinClass)
                AND f.departureTime = s.departureTime
            JOIN Airports a ON a.code = f.departureAirportId
            ORDER BY s.id`);
    for (const { departureTime, arrivalTime, timeZone, ...flight } of flights) {
      const time = departureTime.toLocaleTimeString('en-GB', {
        timeZone,
        hourCycle: 'h23',
        hour: '2-digit',
        minute: '2-digit',
      });
      rows.push({ flight, time, timeZone, duration: arrivalTime - departureTime });
    }
  }
  // These two seed rows are demo-owned schedules, with independent dated inventory.
  const seedFlights = await Flight.findAll({
    where: {
      flightNumber: ['DEMO-CCUDXB-E', 'DEMO-DXBCCU-E'],
      departureTime: [localTime('2027-01-20', 'Asia/Kolkata', '09:00'),
        localTime('2027-01-20', 'Asia/Dubai', '15:00')],
    },
    raw: true,
  });
  for (const seed of seedFlights) {
    const { id, createdAt, updatedAt, departureDateUTC, departureTime, arrivalTime, ...flight } = seed;
    const timeZone = flight.departureAirportId === 'CCU' ? 'Asia/Kolkata' : 'Asia/Dubai';
    const time = timeZone === 'Asia/Kolkata' ? '09:00' : '15:00';
    const airplane = await Airplane.findByPk(flight.airplaneId, { attributes: ['capacity'], raw: true });
    if (!airplane || !Number.isInteger(airplane.capacity) || airplane.capacity < 1) {
      throw new Error('Demo flight aircraft capacity is missing');
    }
    flight.totalSeats = airplane.capacity;
    rows.push({ flight, time, timeZone, duration: arrivalTime - departureTime });
  }
  return rows;
}

async function templates() {
  if (!enabled()) return [];
  if (!schedule) schedule = await loadSchedule();
  return schedule;
}

async function ensureDay(date, filter) {
  if (!enabled() || !date) return;
  const rows = [];
  for (const { flight, time, timeZone, duration } of await templates()) {
    if (
      (filter.departureAirportId && flight.departureAirportId !== filter.departureAirportId) ||
      (filter.arrivalAirportId && flight.arrivalAirportId !== filter.arrivalAirportId)
    )
      continue;
    const departureTime = localTime(date, timeZone, time);
    rows.push({ ...flight, departureTime, arrivalTime: new Date(+departureTime + duration) });
  }
  if (!rows.length) return;
  // The unique number/date index also protects simultaneous searches. Never overwrite
  // a dated flight's remaining inventory, fare or edits when it already exists.
  const dates = new Set(rows.map((row) => row.departureTime.toISOString().slice(0, 10)));
  const existing = await Flight.findAll({
    attributes: ['flightNumber', 'departureTime'],
    where: { flightNumber: rows.map((row) => row.flightNumber), departureDateUTC: [...dates] },
  });
  const key = (row) => row.flightNumber + '/' + row.departureTime.toISOString().slice(0, 10);
  const known = new Set(existing.map(key));
  const missing = rows.filter((row) => !known.has(key(row)));
  if (missing.length) await Flight.bulkCreate(missing, { ignoreDuplicates: true });
}

module.exports = { templates, ensureDay, enabled };
