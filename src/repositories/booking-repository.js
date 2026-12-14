const { statusCodes} = require('http-status-codes');
const { Booking } = require('../models');
class BookingRepository extends CrudRepository{
    constructor(){
        super(Booking);
    }
}

module.exports = BookingRepository;