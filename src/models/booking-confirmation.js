'use strict';

module.exports = (sequelize, DataTypes) => sequelize.define('BookingConfirmation', {
    bookingId: { type: DataTypes.INTEGER, primaryKey: true },
    publishedAt: DataTypes.DATE,
    sentAt: DataTypes.DATE,
    sendingAt: DataTypes.DATE,
    failedAt: DataTypes.DATE,
    skippedAt: DataTypes.DATE,
    attempts: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    nextAttemptAt: { type: DataTypes.DATE, allowNull: false }
}, { timestamps: false });
