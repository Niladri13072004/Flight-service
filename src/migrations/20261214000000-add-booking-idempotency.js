'use strict';

module.exports = {
    async up(queryInterface, Sequelize) {
        for (const field of ['reservationKey', 'paymentKey']) {
            await queryInterface.addColumn('Bookings', field, {
                type: Sequelize.STRING(255).BINARY,
                allowNull: true,
                unique: true
            });
        }
    },

    async down(queryInterface) {
        await queryInterface.removeColumn('Bookings', 'paymentKey');
        await queryInterface.removeColumn('Bookings', 'reservationKey');
    }
};
