'use strict';

module.exports = (sequelize, DataTypes) => sequelize.define('User', {
    email: { type: DataTypes.STRING(254), allowNull: false, unique: true },
    firebaseUid: { type: DataTypes.STRING(128), allowNull: true, unique: true },
    passwordHash: { type: DataTypes.STRING(255), allowNull: false },
    role: { type: DataTypes.ENUM('customer', 'admin', 'flight_company'), allowNull: false, defaultValue: 'customer' },
    additionalRoles: { type: DataTypes.JSON, allowNull: true },
    airlineId: { type: DataTypes.INTEGER, allowNull: true }
});
