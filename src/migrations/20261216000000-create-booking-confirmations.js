'use strict';

module.exports = {
    async up(queryInterface, Sequelize) {
        await queryInterface.createTable('BookingConfirmations', {
            bookingId: {
                type: Sequelize.INTEGER, primaryKey: true, allowNull: false,
                references: { model: 'Bookings', key: 'id' }
            },
            publishedAt: { type: Sequelize.DATE },
            sentAt: { type: Sequelize.DATE },
            failedAt: { type: Sequelize.DATE },
            skippedAt: { type: Sequelize.DATE },
            attempts: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
            nextAttemptAt: { type: Sequelize.DATE, allowNull: false }
        });
        await queryInterface.addIndex('BookingConfirmations', ['publishedAt', 'nextAttemptAt']);
    },
    async down(queryInterface) {
        await queryInterface.dropTable('BookingConfirmations');
    }
};
