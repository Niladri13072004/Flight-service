const { FlightRepository} = require('../repositories');
const AppError = require('../utils/errors/app-error');
const { StatusCodes } = require('http-status-codes');
const flightRepository = new FlightRepository();
const {Op} = require('sequelize');
const { compareTime } = require('../utils/helpers/datetime-helper');
const { zonedDay } = require('../utils/helpers/zoned-date');

async function createFlight(data) {
    if (!compareTime(data.arrivalTime, data.departureTime)) {
        throw new AppError(
            'Arrival time must be later than departure time',
            StatusCodes.BAD_REQUEST
        );
    }

    try {
        return await flightRepository.create(data);
    } catch (error) {
        if (error.name === 'TypeError') {
            throw new AppError(
                'Cannot create a new flight',
                StatusCodes.INTERNAL_SERVER_ERROR
            );
        }
        throw error;
    }
}

async function getAllFlights(filters) {
    let customFilter = {};
    let sortFilter = [];
    if (filters.intl !== undefined && !['true', 'false'].includes(filters.intl)) {
        throw new AppError('intl must be true or false', StatusCodes.BAD_REQUEST);
    }
    if (filters.cabinClass !== undefined) {
        if (!['E', 'W', 'B', 'F'].includes(filters.cabinClass)) {
            throw new AppError('cabinClass must be E, W, B, or F', StatusCodes.BAD_REQUEST);
        }
        customFilter.cabinClass = filters.cabinClass;
    }
    const tripType = filters.tripType;
    if (tripType !== undefined && tripType !== 'O' && tripType !== 'R') {
        throw new AppError('Trip type must be one-way or round-trip', StatusCodes.BAD_REQUEST);
    }
    if (tripType && !filters.tripDate) {
        throw new AppError('Departure date (tripDate) is required', StatusCodes.BAD_REQUEST);
    }
    if (tripType === 'R' && (!filters.returnDate || !filters.trips)) {
        throw new AppError('Round trips require a return date and airport route', StatusCodes.BAD_REQUEST);
    }
    if (tripType !== 'R' && filters.returnDate !== undefined) {
        throw new AppError('Return date is only allowed for round trips', StatusCodes.BAD_REQUEST);
    }
    function dateRange(value, label) {
        if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
            throw new AppError(`${label} must be a valid date in YYYY-MM-DD format`, StatusCodes.BAD_REQUEST);
        }
        const midnightUTC = new Date(`${value}T00:00:00Z`);
        if (Number.isNaN(midnightUTC.getTime()) || midnightUTC.toISOString().slice(0, 10) !== value) {
            throw new AppError(`${label} must be a valid date in YYYY-MM-DD format`, StatusCodes.BAD_REQUEST);
        }
        const offset = Number(process.env.FLIGHT_SEARCH_UTC_OFFSET_MINUTES || 0);
        const start = new Date(midnightUTC.getTime() - offset * 60000);
        const end = new Date(start.getTime() + 86400000);
        return { [Op.gte]: start, [Op.lt]: end };
    }
    if (filters.trips !== undefined) {
        if (typeof filters.trips !== 'string' || !/^[A-Za-z]{3}-[A-Za-z]{3}$/.test(filters.trips)) {
            throw new AppError('Trips must contain two airport codes, for example BOM-DEL', StatusCodes.BAD_REQUEST);
        }
        const [departureAirportId, arrivalAirportId] = filters.trips.toUpperCase().split('-');
        customFilter.departureAirportId = departureAirportId;
        customFilter.arrivalAirportId = arrivalAirportId;
    }
    if (filters.price !== undefined) {
        if (typeof filters.price !== 'string' || !/^\d+-\d+$/.test(filters.price)) {
            throw new AppError('Price must be a range, for example 10000-30000', StatusCodes.BAD_REQUEST);
        }
        const [minPrice, maxPrice] = filters.price.split('-').map(Number);
        if (!Number.isSafeInteger(minPrice) || !Number.isSafeInteger(maxPrice) || minPrice > maxPrice) {
            throw new AppError('Price range must have a valid minimum and maximum', StatusCodes.BAD_REQUEST);
        }
        customFilter.price = { [Op.between]: [minPrice, ((maxPrice==undefined)?20000:maxPrice)] };
    }
    if (filters.paxType !== undefined && filters.travellers !== undefined) {
        throw new AppError('Provide either paxType or travellers, not both', StatusCodes.BAD_REQUEST);
    }
    if (filters.paxType !== undefined) {
        const match = typeof filters.paxType === 'string' && /^A-(\d+)_C-(\d+)_I-(\d+)$/.exec(filters.paxType);
        if (!match) {
            throw new AppError('Passenger counts must use the format A-1_C-0_I-0', StatusCodes.BAD_REQUEST);
        }
        const counts = match.slice(1).map(Number);
        const total = counts.reduce((sum, count) => sum + count, 0);
        if (counts.some(count => !Number.isSafeInteger(count)) || !Number.isSafeInteger(total) || counts[0] < 1) {
            throw new AppError('Passenger counts must be valid whole numbers and include at least one adult', StatusCodes.BAD_REQUEST);
        }
        customFilter.totalSeats = { [Op.gte]: total };
    } else if (filters.travellers !== undefined) {
        if (typeof filters.travellers !== 'string' || !/^[1-9]\d*$/.test(filters.travellers) || !Number.isSafeInteger(Number(filters.travellers))) {
            throw new AppError('Travellers must be a positive whole number', StatusCodes.BAD_REQUEST);
        }
        customFilter.totalSeats = {
            [Op.gte]: Number(filters.travellers)
        };
    } else {
        customFilter.totalSeats = { [Op.gte]: 1 };
    }

    async function applyDate(filter, date, label) {
        const range = dateRange(date, label);
        if (process.env.FLIGHT_SEARCH_AIRPORT_TIMEZONES !== 'true') {
            filter.departureTime = range;
            return;
        }
        const airports = await flightRepository.getDepartureAirports(filter.departureAirportId);
        const missing = airports.filter(airport => !airport.timeZone);
        if (missing.length) {
            throw new AppError(`Missing time zone for airport(s): ${missing.map(airport => airport.code).join(', ')}`, StatusCodes.INTERNAL_SERVER_ERROR);
        }
        const alternatives = airports.map(airport => {
            const [start, end] = zonedDay(date, airport.timeZone);
            return { departureAirportId: airport.code, departureTime: { [Op.gte]: start, [Op.lt]: end } };
        });
        filter[Op.or] = alternatives;
    }
    if (filters.tripDate !== undefined) {
        await applyDate(customFilter, filters.tripDate, 'Departure date');
    }
    let returnFilter;
    if (tripType === 'R') {
        dateRange(filters.returnDate, 'Return date');
        if (filters.returnDate < filters.tripDate) {
            throw new AppError('Return date cannot be earlier than departure date', StatusCodes.BAD_REQUEST);
        }
        returnFilter = {
            ...customFilter,
            departureAirportId: customFilter.arrivalAirportId,
            arrivalAirportId: customFilter.departureAirportId
        };
        delete returnFilter.departureTime;
        delete returnFilter[Op.or];
        await applyDate(returnFilter, filters.returnDate, 'Return date');
    }
    
    if (filters.sort !== undefined) {
        const allowed = new Set(['id', 'flightNumber', 'price', 'departureTime', 'arrivalTime', 'totalSeats']);
        if (typeof filters.sort !== 'string' || !filters.sort) {
            throw new AppError('Invalid sort: use field_ASC or field_DESC', StatusCodes.BAD_REQUEST);
        }
        sortFilter = filters.sort.split('.').map(part => {
            const match = /^([A-Za-z]+)_(ASC|DESC)$/.exec(part);
            if (!match || !allowed.has(match[1])) {
                throw new AppError('Invalid sort: use an allowed field and ASC or DESC', StatusCodes.BAD_REQUEST);
            }
            return [match[1], match[2]];
        });
    }
    try{
        if (returnFilter) {
            const [outboundFlights, returnFlights] = await Promise.all([
                flightRepository.getAllFlights(customFilter, sortFilter, filters.intl),
                flightRepository.getAllFlights(returnFilter, sortFilter, filters.intl)
            ]);
            return { outboundFlights, returnFlights };
        }
        return await flightRepository.getAllFlights(customFilter, sortFilter, filters.intl);
    }catch(error){
        console.error('getAllFlights failed:', error);
        throw new AppError('Cannot fetch the data of all the flights', StatusCodes.INTERNAL_SERVER_ERROR);
    }
}

async function getFlight(id) {
    try{
        const flight = await flightRepository.get(id);
        return flight;
    }catch(error){
        if(error.StatusCode === StatusCodes.NOT_FOUND){
            throw new AppError('the flight you requested is not present', error.StatusCode);
        }
        throw new AppError('Cannot fetch the airport', StatusCodes.INTERNAL_SERVER_ERROR); 
    }
}

async function updateSeats(data) {
    try {
        const { updated, flight } =
            await flightRepository.updateRemainingSeats(
                data.flightId,
                data.seats,
                data.dec
            );

        if (!flight) {
            throw new AppError('Flight not found', StatusCodes.NOT_FOUND);
        }

        if (!updated) {
            throw new AppError(
                'Insufficient seats available',
                StatusCodes.CONFLICT
            );
        }

        return flight;
    } catch (error) {
        if (error instanceof AppError) throw error;
        throw new AppError(
            'Cannot update data of the flight',
            StatusCodes.INTERNAL_SERVER_ERROR
        );
    }
}

module.exports={
    createFlight, getAllFlights, getFlight, updateSeats
}
