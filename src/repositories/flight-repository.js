const CrudRepository = require('./crud-repository');
const {Flight, Airport, Airplane} = require('../models');
const { Op, col, where, literal } = require('sequelize');
const { Sequelize } = require('sequelize');
const db = require('../models');
const {addRowLockOnFlights} = require('./queries')

class FlightRepository extends CrudRepository{
    constructor(){
        super(Flight);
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
                    { association: 'departureAirport', required: true },
                    { association: 'arrivalAirport', required: true },
                    { model: Airplane, required: true }
                ]
            });
            return response;
    }

    async updateRemainingSeats(flightId, seats, dec = true){
        return db.sequelize.transaction(async (transaction) => {
            await db.sequelize.query(addRowLockOnFlights(), {
                replacements: { flightId },
                transaction
            });
            const filter = { id: flightId };

            if (dec) {
                filter.totalSeats = { [Op.gte]: seats };
            }
    
            const [updated] = await Flight.update(
                {
                    totalSeats: literal(
                        `totalSeats ${dec ? '-' : '+'} ${seats}`
                    )
                },
                { where: filter, transaction }
            );
    
            const flight = await Flight.findByPk(flightId, { transaction });
    
            return { updated: updated > 0, flight };
        });
    }    
}

module.exports= FlightRepository;
