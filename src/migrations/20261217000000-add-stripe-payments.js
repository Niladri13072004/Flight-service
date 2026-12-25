'use strict';

module.exports = {
    async up(queryInterface, Sequelize) {
        await queryInterface.addColumn('Bookings', 'stripeIntentId', {
            type: Sequelize.STRING(255).BINARY, allowNull: true, unique: true
        });
        await queryInterface.addColumn('Bookings', 'paymentStatus', {
            type: Sequelize.STRING(24), allowNull: true
        });
    },
    async down(queryInterface) {
        await queryInterface.removeColumn('Bookings', 'paymentStatus');
        await queryInterface.removeColumn('Bookings', 'stripeIntentId');
    }
};
