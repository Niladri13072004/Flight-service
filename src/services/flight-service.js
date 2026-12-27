const { FlightRepository} = require('../repositories');
const AppError = require('../utils/errors/app-error');
const { StatusCodes } = require('http-status-codes');
const flightRepository = new FlightRepository();
const {Op, UniqueConstraintError} = require('sequelize');
const { compareTime } = require('../utils/helpers/datetime-helper');
const { zonedDay } = require('../utils/helpers/zoned-date');

function flightConflict(error) {
    if (error instanceof UniqueConstraintError &&
        (error.original?.message || error.parent?.message || '').includes('flights_number_departure_date_unique')) {
        return new AppError('Flight number already exists on this UTC departure date', StatusCodes.CONFLICT);
    }
    return error;
}

async function createFlight(data, userId) {
    if (!compareTime(data.arrivalTime, data.departureTime)) {
        throw new AppError(
            'Arrival time must be later than departure time',
            StatusCodes.BAD_REQUEST
        );
    }

    try {
        return await flightRepository.create(data, userId);
    } catch (error) {
        error = flightConflict(error);
        if (error.name === 'TypeError') {
            throw new AppError(
                'Cannot create a new flight',
                StatusCodes.INTERNAL_SERVER_ERROR
            );
        }
        throw error;
    }
}

async function getAllFlights(filters, schedule) {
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
    if (tripType === 'R' && (!filters.returnDate || (!filters.trips && !(filters.departureAirportId && filters.arrivalAirportId)))) {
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
    if (filters.trips !== undefined && (filters.departureAirportId !== undefined || filters.arrivalAirportId !== undefined)) {
        throw new AppError('Use trips or separate airport filters, not both', StatusCodes.BAD_REQUEST);
    }
    for (const field of ['departureAirportId', 'arrivalAirportId']) {
        if (filters[field] !== undefined) {
            if (typeof filters[field] !== 'string' || !/^[A-Za-z]{3}$/.test(filters[field])) {
                throw new AppError(field + ' must be a three-letter airport code', StatusCodes.BAD_REQUEST);
            }
            customFilter[field] = filters[field].toUpperCase();
        }
    }
    if (filters.trips !== undefined) {
        if (typeof filters.trips !== 'string' || !/^[A-Za-z]{3}-[A-Za-z]{3}$/.test(filters.trips)) {
            throw new AppError('Trips must contain two airport codes, for example BOM-DEL', StatusCodes.BAD_REQUEST);
        }
        const [departureAirportId, arrivalAirportId] = filters.trips.toUpperCase().split('-');
        customFilter.departureAirportId = departureAirportId;
        customFilter.arrivalAirportId = arrivalAirportId;
    }
    if (filters.price !== undefined && (filters.minPrice !== undefined || filters.maxPrice !== undefined)) {
        throw new AppError('Use price or minPrice and maxPrice, not both', StatusCodes.BAD_REQUEST);
    }
    if (filters.minPrice !== undefined || filters.maxPrice !== undefined) {
        const bounds = {};
        for (const [field, operator] of [['minPrice', Op.gte], ['maxPrice', Op.lte]]) {
            const value = filters[field];
            if (value !== undefined) {
                if (typeof value !== 'string' || !/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) {
                    throw new AppError(field + ' must be a non-negative whole number', StatusCodes.BAD_REQUEST);
                }
                bounds[operator] = Number(value);
            }
        }
        if (bounds[Op.gte] !== undefined && bounds[Op.lte] !== undefined && bounds[Op.gte] > bounds[Op.lte]) {
            throw new AppError('Minimum price cannot exceed maximum price', StatusCodes.BAD_REQUEST);
        }
        customFilter.price = bounds;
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
        if (!schedule && process.env.FLIGHT_SEARCH_AIRPORT_TIMEZONES !== 'true') {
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
        await schedule?.ensureDay(filters.tripDate, customFilter);
        if (returnFilter) {
            await schedule?.ensureDay(filters.returnDate, returnFilter);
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

function parseFlightTime(value) {
    const match = typeof value === 'string' && /^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.exec(value);
    const date = match && new Date(value);
    if (!date || !Number.isFinite(date.getTime()) || date.getUTCFullYear() < 1000 ||
        new Date(match[1] + 'T00:00:00Z').toISOString().slice(0, 10) !== match[1]) {
        throw new AppError('Use a valid ISO timestamp with a timezone', StatusCodes.BAD_REQUEST);
    }
    return date;
}

async function updateFlight(id, body, userId) {
    const changes = {};
    for (const [field, value] of Object.entries(body)) {
        if (field === 'departureTime' || field === 'arrivalTime') {
            changes[field] = parseFlightTime(value);
        } else if (field === 'price' || field === 'airplaneId' || field === 'airlineId') {
            if (!Number.isInteger(value) || value < 1 || value > 2147483647) {
                throw new AppError(field + ' must be a positive integer', StatusCodes.BAD_REQUEST);
            }
            changes[field] = value;
        } else if (field === 'departureAirportId' || field === 'arrivalAirportId') {
            if (typeof value !== 'string' || !/^[A-Za-z]{3}$/.test(value)) {
                throw new AppError('Use a three-letter airport code', StatusCodes.BAD_REQUEST);
            }
            changes[field] = value.toUpperCase();
        } else if (field === 'cabinClass' && ['E', 'W', 'B', 'F', null].includes(value)) {
            changes[field] = value;
        } else if (field === 'boardingGate' && value === null) {
            changes[field] = null;
        } else if (['flightNumber', 'boardingGate', 'flightType'].includes(field) &&
            typeof value === 'string' && value.trim() && value.trim().length <= 255) {
            changes[field] = value.trim();
        } else {
            throw new AppError('Invalid or unsupported flight field: ' + field, StatusCodes.BAD_REQUEST);
        }
    }

    try {
        return await flightRepository.updateFlight(id, changes, userId);
    } catch (error) {
        throw flightConflict(error);
    }
}

async function updateSeats(data, userId) {
    try {
        const { updated, flight } =
            await flightRepository.updateSeatsForUser(data.flightId, data.seats, data.dec, userId);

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
    createFlight, getAllFlights, getFlight, updateFlight, updateSeats
}
