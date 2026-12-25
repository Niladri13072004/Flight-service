const CrudRepository = require('./crud-repository');
const { City, Airport } = require('../models');
const AppError = require('../utils/errors/app-error');
const { StatusCodes } = require('http-status-codes');
const { fn, col, where } = require('sequelize');

class CityRepository extends CrudRepository {
    constructor() {
        super(City);
    }

    getAll(prefix) {
        const options = { order: [['name', 'ASC'], ['id', 'ASC']] };
        if (prefix) {
            options.where = where(fn('LOWER', fn('SUBSTR', col('name'), 1, Array.from(prefix).length)), prefix.toLowerCase());
        }
        return City.findAll(options);
    }

    deleteUnused(id) {
        return City.sequelize.transaction(async transaction => {
            // Lock the parent before checking for children to prevent a concurrent airport insert.
            const city = await City.findByPk(id, { transaction, lock: transaction.LOCK.UPDATE });
            if (!city) throw new AppError('City not found', StatusCodes.NOT_FOUND);
            const airport = await Airport.findOne({ where: { cityId: id }, transaction });
            if (airport) throw new AppError('City still has airports', StatusCodes.CONFLICT);
            await city.destroy({ transaction });
            return { id };
        });
    }
}

module.exports = CityRepository;
