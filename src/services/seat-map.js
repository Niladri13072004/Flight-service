const AppError = require('../utils/errors/app-error');

const cabins = [
    { code: 'F', start: 1, end: 3, blocks: ['A', 'EF', 'K'] },
    { code: 'B', start: 4, end: 12, blocks: ['A', 'DG', 'K'] },
    { code: 'W', start: 13, end: 18, blocks: ['AC', 'DEFG', 'HK'] },
    { code: 'E', start: 19, end: 36, blocks: ['ABC', 'DEF', 'HJK'] }
];

async function seatMap(flight, transaction) {
    const { Booking } = require('../models');
    const holds = await Booking.findAll({
        attributes: ['journey'],
        where: { flightId: flight.id, seatState: ['reserve_pending', 'held', 'release_pending'] },
        transaction
    });
    const occupied = new Set();
    for (const { journey } of holds) {
        if (!journey?.seats) continue;
        const index = journey.flightIds.indexOf(flight.id);
        for (const number of journey.seats[index]) occupied.add(number);
    }
    const cabin = cabins.find(item => item.code === flight.cabinClass);
    if (!cabin) throw new AppError('This flight has no seat layout.', 409);
    const available = [];
    // Illustrative blocked seats are stable across searches and never reduce inventory.
    const blocked = [];
    for (let row = cabin.start; row <= cabin.end; row++) {
        for (const [i, letter] of [...cabin.blocks.join('')].entries()) {
            const number = row + letter;
            if ((row * 7 + i * 3 + flight.id) % 11 < 2) blocked.push(number);
            else if (!occupied.has(number)) available.push(number);
        }
    }
    return { flightId: flight.id, cabins, cabin: cabin.code, available, blocked };
}

async function checkSeats(flights, details, transaction) {
    if (details.seats === undefined) return; // Existing clients can reserve by count.
    const { seats, passengers } = details;
    if (!Array.isArray(seats) || seats.length !== flights.length) {
        throw new AppError('Choose seats for each flight.', 400);
    }
    for (const [index, flight] of flights.entries()) {
        const choices = seats[index];
        if (!Array.isArray(choices) || choices.length !== passengers.length ||
            new Set(choices).size !== passengers.length || choices.some(s => typeof s !== 'string')) {
            throw new AppError('Choose a different seat for each traveller.', 400);
        }
        const map = await seatMap(flight, transaction);
        if (choices.some(number => !map.available.includes(number))) {
            throw new AppError('A seat is unavailable in your cabin. Please choose again.', 409);
        }
    }
}

module.exports = { seatMap, checkSeats };
