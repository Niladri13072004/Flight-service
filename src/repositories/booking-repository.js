const { statusCodes} = require('http-status-codes');
const { Booking } = require('../models');
const CrudRepository = require('./crud-repository');
const AppError = require('../utils/errors/app-error');
const { StatusCodes } = require('http-status-codes');
const { Op } = require('sequelize');
const Enums = require('../utils/common/enums');
const {CANCELLED, INITIATED, PENDING} = Enums.BOOKING_STATUS; 

class BookingRepository extends CrudRepository{
    constructor(){
        super(Booking);
    }

    async createBooking(data, transaction){
        const response = await Booking.create(data,{transaction: transaction});
        return response;
    }

    async get(data, transaction){
        const response = await Booking.findByPk(data, {transaction:transaction});
        if(!response){
            throw new AppError('Not able to fund the resource', StatusCodes.NOT_FOUND);
        }
        return response;
    }
    async update(id, data, transaction) {
        return Booking.update(data, {
            where: { id },
            transaction
        });
    }   
    
    async cancelOldBookings(timeStamp) {
        return Booking.update({status:CANCELLED},{
            where: {
                createdAt: { [Op.lt]: timeStamp },
                status: { [Op.in]: [INITIATED, PENDING], [Op.ne]: CANCELLED }
            }
        });
    }
}

module.exports = BookingRepository;
