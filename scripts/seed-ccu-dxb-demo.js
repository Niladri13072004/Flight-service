require('dotenv').config({ quiet: true });
const { Flight, Airplane, Airline, sequelize } = require('../src/models');
const { localTime } = require('../src/utils/helpers/zoned-date');

async function main() {
  if (sequelize.config.database !== 'airline_booking_development') throw Error('This seed targets airline_booking_development only');
  const plane = await Airplane.findByPk(12);
  const airline = await Airline.findByPk(1);
  if (!plane || !airline || !airline.stripeAccountId || !plane.capacity) throw Error('Demo airline, connected account or aircraft missing');
  for (const [flightNumber, from, to, zone, time, price] of [
    ['DEMO-CCUDXB-E', 'CCU', 'DXB', 'Asia/Kolkata', '09:00', 22000],
    ['DEMO-DXBCCU-E', 'DXB', 'CCU', 'Asia/Dubai', '15:00', 23000],
  ]) {
    const departureTime = localTime('2027-01-20', zone, time);
    const [flight, created] = await Flight.findOrCreate({
      where: { flightNumber, departureTime },
      defaults: { airlineId: airline.id, airplaneId: plane.id, modelNumber: plane.modelNumber,
        departureAirportId: from, arrivalAirportId: to, departureTime,
        arrivalTime: new Date(+departureTime + 5 * 60 * 60000), price,
        totalSeats: plane.capacity, flightType: 'international', cabinClass: 'E' },
    });
    console.log(flightNumber, created ? 'created' : 'already present', 'id', flight.id);
  }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; }).finally(() => sequelize.close());
