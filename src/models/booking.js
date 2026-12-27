'use strict';
const {
  Model
} = require('sequelize');
const {Enums} = require('../utils/common');
const {BOOKED, CANCELLED, INITIATED, PENDING} = Enums.BOOKING_STATUS; 
module.exports = (sequelize, DataTypes) => {
  class Booking extends Model {
    /**
     * Helper method for defining associations.
     * This method is not a part of Sequelize lifecycle.
     * The `models/index` file will call this method automatically.
     */
    static associate(models) {
      // define association here
    }
  }
  Booking.init({
    journey: DataTypes.JSON,
    transferId: DataTypes.STRING(255),
    transferState: DataTypes.STRING(20),
    seatState: { type: DataTypes.STRING(20), allowNull: false, defaultValue: 'held' },
    seatFailure: DataTypes.STRING(255),
    reservationKey: {type: DataTypes.STRING(255).BINARY, unique: true},
    stripeAccountId: { type: DataTypes.STRING(255).BINARY, allowNull: true },
    stripeIntentId: { type: DataTypes.STRING(255).BINARY, unique: true },
    stripeInvoiceId: { type: DataTypes.STRING(255).BINARY, unique: true },
    invoiceStatus: { type: DataTypes.STRING(12) },
    paymentStatus: { type: DataTypes.STRING(24) },
    paymentCheckedAt: DataTypes.DATE,
    paymentKey: {type: DataTypes.STRING(255).BINARY, unique: true},
    flightId: {type:DataTypes.INTEGER,allowNull:false},
    userId: {type:DataTypes.INTEGER,allowNull:false},
    status: {type: DataTypes.ENUM, values:[BOOKED, CANCELLED, INITIATED, PENDING], defaultValue: INITIATED,allowNull:false},
    noOfSeats: {type:DataTypes.INTEGER,allowNull:false,defaultValue:1},
    totalCost: {type:DataTypes.INTEGER,allowNull:false},
  }, {
    sequelize,
    modelName: 'Booking',
  });
  return Booking;
};
