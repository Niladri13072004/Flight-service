'use strict';

module.exports = (sequelize, DataTypes) => sequelize.define('SeatReservation', {
    bookingId: { type: DataTypes.INTEGER, primaryKey: true },
    flightId: { type: DataTypes.INTEGER, allowNull: false },
    noOfSeats: { type: DataTypes.INTEGER, allowNull: false },
    released: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    failure: DataTypes.STRING(255),
    totalCost: DataTypes.INTEGER,
    stripeAccountId: { type: DataTypes.STRING(255).BINARY }
}, { timestamps: false });
