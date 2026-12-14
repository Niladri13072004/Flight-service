'use strict';

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.addColumn('Airports', 'countryCode', { type: Sequelize.STRING(2), allowNull: true });
    await queryInterface.addColumn('Flights', 'cabinClass', { type: Sequelize.STRING(1), allowNull: true });
  },
  async down(queryInterface) {
    await queryInterface.removeColumn('Flights', 'cabinClass');
    await queryInterface.removeColumn('Airports', 'countryCode');
  }
};
