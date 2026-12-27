'use strict';

module.exports = {
    async up(query, Sequelize) {
        await query.addColumn('Bookings', 'journey', { type: Sequelize.JSON, allowNull: true });
    },
    async down(query) {
        await query.removeColumn('Bookings', 'journey');
    }
};
