'use strict';
const {
  Model
} = require('sequelize');
module.exports = (sequelize, DataTypes) => {
  class Flight extends Model {
    /**
     * Helper method for defining associations.
     * This method is not a part of Sequelize lifecycle.
     * The `models/index` file will call this method automatically.
     */
    static associate(models) {
      // define association here
      this.belongsTo(models.Airline, { foreignKey: 'airlineId', onDelete: 'RESTRICT' });
      this.belongsTo(models.Airplane,{
        foreignKey:'airplaneId'
      });
      this.belongsTo(models.Airport, {
        as: 'departureAirport',
        foreignKey: 'departureAirportId',
        targetKey: 'code'
      });
      
      this.belongsTo(models.Airport, {
        as: 'arrivalAirport',
        foreignKey: 'arrivalAirportId',
        targetKey: 'code'
      });
    }
  }
  Flight.init({
    airlineId: { type: DataTypes.INTEGER, allowNull: true },
    flightNumber: {type: DataTypes.STRING, allowNull:false},
    modelNumber: {type: DataTypes.STRING, allowNull:true},
    airplaneId: {type:DataTypes.INTEGER, allowNull:false},
    departureAirportId: {type:DataTypes.STRING, allowNull:false},
    arrivalAirportId: {type:DataTypes.STRING, allowNull:false},
    arrivalTime:{type:DataTypes.DATE, allowNull:false},
    departureTime: {type:DataTypes.DATE, allowNull:false},
    price: {type:DataTypes.INTEGER, allowNull:false},
    boardingGate: {type:DataTypes.STRING},
    totalSeats: {type:DataTypes.INTEGER, allowNull:false},
    flightType: {type:DataTypes.STRING, allowNull:false},
    cabinClass: {type: DataTypes.STRING(1), allowNull: true, validate: { isIn: [['E', 'W', 'B', 'F']] }},
  }, {
    sequelize,
    modelName: 'Flight',
  });
  return Flight;
};
