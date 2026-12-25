'use strict';

module.exports = {
    async up(queryInterface, Sequelize) {
        await queryInterface.addColumn('Bookings', 'stripeInvoiceId', {
            type: Sequelize.STRING(255).BINARY, allowNull: true, unique: true
        });
        await queryInterface.addColumn('Bookings', 'invoiceStatus', {
            type: Sequelize.STRING(12), allowNull: true
        });
        await queryInterface.bulkUpdate('Bookings', { invoiceStatus: 'pending' }, {
            status: 'booked', paymentStatus: 'succeeded', stripeIntentId: { [Sequelize.Op.ne]: null }
        });
    },
    async down(queryInterface) {
        await queryInterface.removeColumn('Bookings', 'invoiceStatus');
        await queryInterface.removeColumn('Bookings', 'stripeInvoiceId');
    }
};
