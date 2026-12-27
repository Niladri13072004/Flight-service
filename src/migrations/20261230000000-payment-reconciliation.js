'use strict';
module.exports = {
    async up(queryInterface, Sequelize) {
        await queryInterface.addColumn('Bookings', 'paymentCheckedAt', { type: Sequelize.DATE, allowNull: true });
    },
    async down(queryInterface) { await queryInterface.removeColumn('Bookings', 'paymentCheckedAt'); }
};