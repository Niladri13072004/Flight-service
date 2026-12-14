'use strict';
module.exports = {
  async up(queryInterface) {
    await queryInterface.removeColumn('Flights', 'fareSource');
  },
  async down(queryInterface, Sequelize) {
    await queryInterface.addColumn('Flights', 'fareSource', { type: Sequelize.STRING, allowNull: true });
  }
};
