'use strict';

module.exports = {
    async up(queryInterface, Sequelize) {
        await queryInterface.createTable('Airlines', {
            id: { type: Sequelize.INTEGER, autoIncrement: true, primaryKey: true },
            name: { type: Sequelize.STRING, allowNull: false },
            stripeAccountId: { type: Sequelize.STRING(255).BINARY, allowNull: false, unique: true }
        });
        await queryInterface.addColumn('Flights', 'airlineId', {
            type: Sequelize.INTEGER, allowNull: true,
            references: { model: 'Airlines', key: 'id' }, onDelete: 'RESTRICT'
        });
        await queryInterface.addColumn('Bookings', 'stripeAccountId', {
            type: Sequelize.STRING(255).BINARY, allowNull: true
        });
    },
    async down(queryInterface) {
        await queryInterface.removeColumn('Bookings', 'stripeAccountId');
        await queryInterface.removeColumn('Flights', 'airlineId');
        await queryInterface.dropTable('Airlines');
    }
};
