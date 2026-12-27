const router = require('express').Router();
const { Airport, Flight, Airline } = require('../../models');
const { templates } = require('../../services/daily-schedule');
const { Op } = require('sequelize');

router.get('/discover', async (req, res) => {
  const airports = await Airport.findAll({
    attributes: ['code', 'name', 'timeZone', 'countryCode'],
    include: [{ association: 'City', attributes: ['name'] }],
  });
  const sellers = await Airline.findAll({ attributes: ['id', 'name'] });
  const schedule = await templates();
  const flights = schedule.length
    ? schedule.map((row) => row.flight)
    : await Flight.findAll({
        attributes: ['departureAirportId', 'arrivalAirportId', 'price', 'cabinClass', 'departureTime'],
        where: { totalSeats: { [Op.gt]: 0 }, departureTime: { [Op.gt]: new Date() } },
      });
  const routes = new Map();
  for (const flight of flights) {
    const { departureAirportId: from, arrivalAirportId: to, price, cabinClass, departureTime } = flight;
    const key = from + '-' + to;
    if (cabinClass === 'E' && (!routes.has(key) || price < routes.get(key).price)) {
      routes.set(key, { from, to, price, departureTime });
    }
  }
  res.json({ success: true, data: { airports, sellers, routes: [...routes.values()] } });
});

router.get('/review', async (req, res) => {
  const ids = String(req.query.ids).split(',').map(Number);
  const count = Number(req.query.count);
  if (
    ids.length > 2 ||
    ids.some((id) => !Number.isSafeInteger(id) || id < 1) ||
    !Number.isInteger(count) ||
    count < 1 ||
    count > 9
  ) {
    return res.status(400).json({ message: 'Check the selected flights and passenger count.' });
  }
  const rows = await Flight.findAll({ where: { id: ids } });
  const flights = ids.map((id) => rows.find((row) => row.id === id));
  if (flights.some((f) => !f || !f.airlineId || f.totalSeats < count || f.departureTime <= new Date())) {
    return res.status(409).json({ message: 'This flight is unavailable. Choose another departure.' });
  }
  const [out, back] = flights;
  if (
    back &&
    (out.departureAirportId !== back.arrivalAirportId ||
      out.arrivalAirportId !== back.departureAirportId ||
      back.departureTime <= out.arrivalTime)
  ) {
    return res.status(400).json({ message: 'Choose a return after arrival.' });
  }
  const total = flights.reduce((sum, flight) => sum + count * flight.price, 0);
  res.json({ success: true, data: { flights, total } });
});

module.exports = router;
