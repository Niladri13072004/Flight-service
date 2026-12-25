const { Op } = require('sequelize');
const { Booking } = require('../models');
const AppError = require('../utils/errors/app-error');
const { StatusCodes } = require('http-status-codes');
const { INITIATED, PENDING } = require('../utils/common/enums').BOOKING_STATUS;

class BookingRepository {
    async get(id, transaction) {
        const booking = await Booking.findByPk(id, { transaction, lock: transaction.LOCK.UPDATE });
        if (!booking) throw new AppError('Booking not found', StatusCodes.NOT_FOUND);
        return booking;
    }

    findByKey(field, key) {
        return Booking.findOne({ where: { [field]: key } });
    }

    findOwned(id, userId, transaction) {
        const options = { where: { id, userId }, transaction };
        if (transaction) options.lock = transaction.LOCK.UPDATE;
        return Booking.findOne(options);
    }

    listOwned(userId) {
        return Booking.findAll({ where: { userId, seatState: { [Op.ne]: 'rejected' } }, order: [['createdAt', 'DESC'], ['id', 'DESC']] });
    }

    async expiredIds(cutoff) {
        const bookings = await Booking.findAll({
            attributes: ['id'],
            where: { status: [INITIATED, PENDING], createdAt: { [Op.lte]: cutoff } },
            raw: true
        });
        return bookings.map(booking => booking.id);
    }
}

module.exports = BookingRepository;
