'use strict';
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.addColumn('Users', 'firebaseUid', { type: Sequelize.STRING(128), allowNull: true, unique: true });
  },
  async down(queryInterface) { await queryInterface.removeColumn('Users', 'firebaseUid'); },
};
