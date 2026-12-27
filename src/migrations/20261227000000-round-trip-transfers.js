'use strict';

module.exports = {
    async up(query, Sequelize) {
        await query.addColumn('Bookings', 'transferId', { type: Sequelize.STRING(255), allowNull: true });
        await query.addColumn('Bookings', 'transferState', { type: Sequelize.STRING(20), allowNull: true });
    },
    async down(query) {
        await query.removeColumn('Bookings', 'transferState');
        await query.removeColumn('Bookings', 'transferId');
    }
};
