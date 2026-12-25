'use strict';

module.exports = {
    async up(queryInterface, Sequelize) {
        await queryInterface.createTable('SeatReservations', {
            bookingId: { type: Sequelize.INTEGER, primaryKey: true },
            flightId: { type: Sequelize.INTEGER, allowNull: false },
            noOfSeats: { type: Sequelize.INTEGER, allowNull: false },
            released: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
            failure: Sequelize.STRING(255),
            totalCost: Sequelize.INTEGER,
            stripeAccountId: Sequelize.STRING(255).BINARY
        });
        await queryInterface.addColumn('Bookings', 'seatState', {
            type: Sequelize.STRING(20), allowNull: false, defaultValue: 'held'
        });
        await queryInterface.addColumn('Bookings', 'seatFailure', { type: Sequelize.STRING(255) });
        // Existing active bookings already deducted their seats. Never credit historical cancellations.
        await queryInterface.sequelize.query(
            "INSERT INTO SeatReservations (bookingId, flightId, noOfSeats, totalCost, stripeAccountId) " +
            "SELECT id, flightId, noOfSeats, totalCost, stripeAccountId FROM Bookings WHERE status <> 'cancelled'"
        );
        await queryInterface.bulkUpdate('Bookings', { seatState: 'released' }, { status: 'cancelled' });
        await queryInterface.addIndex('Bookings', ['seatState', 'updatedAt']);
    },
    async down(queryInterface) {
        const [rows] = await queryInterface.sequelize.query(
            "SELECT COUNT(*) AS count FROM Bookings WHERE seatState NOT IN ('held','released') OR paymentStatus = 'refund_due'"
        );
        if (Number(rows[0].count)) throw new Error('Resolve outstanding booking operations before rollback');
        await queryInterface.removeColumn('Bookings', 'seatFailure');
        await queryInterface.removeColumn('Bookings', 'seatState');
        await queryInterface.dropTable('SeatReservations');
    }
};
