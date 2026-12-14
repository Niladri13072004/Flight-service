const CrudRepository = require('./crud-repository');
const {Flight, Airport, Airplane} = require('../models');
const { Op, col, where } = require('sequelize');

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
}

module.exports= FlightRepository;
