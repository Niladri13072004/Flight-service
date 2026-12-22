const { statusCodes} = require('http-status-codes');
const { Booking } = require('../models');
const CrudRepository = require('./crud-repository');
const AppError = require('../utils/errors/app-error');
const { StatusCodes } = require('http-status-codes');


class BookingRepository extends CrudRepository{
    constructor(){
        super(Booking);
    }

    async createBooking(data, transaction){
        const response = await Booking.create(data,{transaction: transaction});
        return response;
    }

    async get(data, transaction){
        const response = await this.model.findByPk(data, {transaction:transaction});
        if(!response){
            throw new AppError('Not able to fund the resource', StatusCodes.NOT_FOUND);
        }
        return response;
    }
    async update(id, data, transaction) {
        return this.model.update(data, {
            where: { id },
            transaction
        });
    }    
}

module.exports = BookingRepository;