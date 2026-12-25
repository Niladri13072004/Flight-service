const CrudRepository = require('./crud-repository');
const {Flight, Airport, Airplane, Airline, User} = require('../models');
const { Op, col, where } = require('sequelize');
const { StatusCodes } = require('http-status-codes');
const AppError = require('../utils/errors/app-error');
const { compareTime } = require('../utils/helpers/datetime-helper');
const { rolesFor } = require('../utils/common/user-roles');

class FlightRepository extends CrudRepository{
    constructor(){
        super(Flight);
    }

    async create(data, userId) {
        if (!Number.isInteger(data.airplaneId) || data.airplaneId < 1 || data.airplaneId > 2147483647) {
            throw new AppError('A valid airplaneId is required', StatusCodes.BAD_REQUEST);
        }
        return Flight.sequelize.transaction(async transaction => {
            const actor = await this.flightManager(userId, transaction);
            if (!rolesFor(actor).includes('admin')) {
                if (data.airlineId !== undefined && data.airlineId !== actor.airlineId) {
                    throw new AppError('Flight belongs to another airline', StatusCodes.FORBIDDEN);
                }
                data = { ...data, airlineId: actor.airlineId };
            }
            await this.requireAirline(data.airlineId, transaction);
            const airplane = await Airplane.findByPk(data.airplaneId, { transaction, lock: transaction.LOCK.UPDATE });
            if (!airplane) throw new AppError('Airplane not found', StatusCodes.BAD_REQUEST);
            if (!Number.isInteger(airplane.capacity) || airplane.capacity < 0) {
                throw new AppError('Airplane capacity must be set to a non-negative whole number', StatusCodes.BAD_REQUEST);
            }
            return Flight.create({ ...data, totalSeats: airplane.capacity }, { transaction });
        });
    }

    async getDepartureAirports(code) {
        return Airport.findAll({ where: code ? { code } : {}, attributes: ['code', 'timeZone'], raw: true });
    }

    async getAllFlights(filter,sort,intl){
            const response = await Flight.findAll({
                where: intl === undefined ? filter : {
                    ...filter,
                    [Op.and]: [where(col('departureAirport.countryCode'), intl === 'true' ? Op.ne : Op.eq, col('arrivalAirport.countryCode'))]
                },
                order:sort,
                include: [
                    { association: 'departureAirport', required: true,
                        include: [{ association: 'City', attributes: ['id', 'name'], required: false }] },
                    { association: 'arrivalAirport', required: true,
                        include: [{ association: 'City', attributes: ['id', 'name'], required: false }] },
                    { model: Airplane, required: true }
                ]
            });
            return response;
    }

    async requireAirline(id, transaction) {
        if (!Number.isInteger(id) || id < 1 || id > 2147483647) {
            throw new AppError('A valid airlineId is required', StatusCodes.BAD_REQUEST);
        }
        const airline = await Airline.findByPk(id, { transaction });
        if (!airline) throw new AppError('Airline not found', StatusCodes.BAD_REQUEST);
        return airline;
    }

    async flightManager(userId, transaction) {
        const user = await User.findByPk(userId, { transaction, lock: transaction.LOCK.UPDATE });
        if (!user) throw new AppError('Flight management access required', StatusCodes.FORBIDDEN);
        const roles = rolesFor(user);
        if (!roles.includes('admin') && (!roles.includes('flight_company') || !user.airlineId)) {
            throw new AppError('Flight management access required', StatusCodes.FORBIDDEN);
        }
        return user;
    }

    async updateFlight(id, changes, userId) {
        return Flight.sequelize.transaction(async transaction => {
            const actor = await this.flightManager(userId, transaction);
            const flight = await Flight.findByPk(id, { transaction, lock: transaction.LOCK.UPDATE });
            if (!flight) throw new AppError('Flight not found', StatusCodes.NOT_FOUND);
            if (!rolesFor(actor).includes('admin') &&
                (flight.airlineId !== actor.airlineId || (changes.airlineId !== undefined && changes.airlineId !== actor.airlineId))) {
                throw new AppError('Flight belongs to another airline', StatusCodes.FORBIDDEN);
            }

            const departure = changes.departureTime ?? flight.departureTime;
            const arrival = changes.arrivalTime ?? flight.arrivalTime;
            if (!compareTime(arrival, departure)) {
                throw new AppError('Arrival must be later than departure', StatusCodes.BAD_REQUEST);
            }
            const from = changes.departureAirportId ?? flight.departureAirportId;
            const to = changes.arrivalAirportId ?? flight.arrivalAirportId;
            if (from.toUpperCase() === to.toUpperCase()) {
                throw new AppError('Departure and arrival airports must differ', StatusCodes.BAD_REQUEST);
            }
            if (changes.departureAirportId || changes.arrivalAirportId) {
                const airports = await Airport.findAll({ where: { code: [from, to] }, transaction });
                if (airports.length !== 2) throw new AppError('Unknown airport code', StatusCodes.BAD_REQUEST);
            }
            if (changes.airlineId) await this.requireAirline(changes.airlineId, transaction);
            if (changes.airplaneId) {
                const plane = await Airplane.findByPk(changes.airplaneId, { transaction });
                if (!plane) throw new AppError('Airplane not found', StatusCodes.BAD_REQUEST);
                changes.modelNumber = plane.modelNumber;
            }
            return flight.update(changes, { transaction });
        });
    }

    async seatOperation(action, request) {
        const { SeatReservation } = require('../models');
        const { bookingId, flightId, noOfSeats } = request;
        return Flight.sequelize.transaction(async transaction => {
            // Serialize all inventory changes for this flight, including first deliveries.
            const flight = await Flight.findByPk(flightId, { transaction, lock: transaction.LOCK.UPDATE });
            const record = await SeatReservation.findByPk(bookingId, { transaction, lock: transaction.LOCK.UPDATE });
            if (record && (record.flightId !== flightId || record.noOfSeats !== noOfSeats)) {
                throw new AppError('Reservation details differ', 409);
            }
            if (action === 'release') {
                if (!record) {
                    // A delayed reserve must never take seats after cancellation.
                    await SeatReservation.create({ ...request, released: true }, { transaction });
                } else if (!record.released) {
                    if (flight) await flight.increment('totalSeats', { by: noOfSeats, transaction });
                    await record.update({ released: true }, { transaction });
                }
                return { released: true };
            }
            if (record?.failure) return { failure: record.failure };
            if (record?.released) throw new AppError('Reservation already released', 409);
            if (record) return { totalCost: record.totalCost, stripeAccountId: record.stripeAccountId };
            // Persist refusals too. A retry must not acquire seats after a rejection.
            const reject = async failure => {
                await SeatReservation.create({ ...request, failure, released: true }, { transaction });
                return { failure };
            };
            if (!flight) return reject('404|Flight not found');
            if (flight.totalSeats < noOfSeats) return reject('400|Not enough seats available');
            if (!flight.airlineId) return reject('409|Flight has no selling airlineId');
            const airline = await this.requireAirline(flight.airlineId, transaction);
            const totalCost = flight.price * noOfSeats;
            if (!Number.isInteger(totalCost) || totalCost < 1 || totalCost > 2147483647) {
                return reject('400|Invalid booking amount');
            }
            const result = { totalCost, stripeAccountId: airline.stripeAccountId };
            await flight.decrement('totalSeats', { by: noOfSeats, transaction });
            await SeatReservation.create({ ...request, ...result }, { transaction });
            return result;
        });
    }

    async updateSeatsForUser(flightId, seats, dec, userId) {
        return Flight.sequelize.transaction(async transaction => {
            const actor = await this.flightManager(userId, transaction);
            const flight = await Flight.findByPk(flightId, { transaction, lock: transaction.LOCK.UPDATE });
            if (flight && !rolesFor(actor).includes('admin') && flight.airlineId !== actor.airlineId) {
                throw new AppError('Flight belongs to another airline', StatusCodes.FORBIDDEN);
            }
            return this.updateRemainingSeats(flightId, seats, dec, transaction);
        });
    }

    async updateRemainingSeats(flightId, seats, dec = true, transaction) {
        if (!transaction) {
            return Flight.sequelize.transaction(tx => this.updateRemainingSeats(flightId, seats, dec, tx));
        }

        const flight = await Flight.findByPk(flightId, { transaction, lock: transaction.LOCK.UPDATE });
        if (!flight) return { updated: false, flight: null };
        if (dec && flight.totalSeats < seats) return { updated: false, flight };

        const totalSeats = flight.totalSeats + (dec ? -seats : seats);
        await flight.update({ totalSeats }, { transaction });
        return { updated: true, flight };
    }
}

module.exports= FlightRepository;
