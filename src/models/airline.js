'use strict';

module.exports = (sequelize, DataTypes) => sequelize.define('Airline', {
    name: { type: DataTypes.STRING, allowNull: false },
    stripeAccountId: { type: DataTypes.STRING(255).BINARY, allowNull: false, unique: true }
}, { timestamps: false });
