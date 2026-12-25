'use strict';

module.exports = {
    async up(queryInterface, Sequelize) {
        await queryInterface.addColumn('Users', 'airlineId', {
            type: Sequelize.INTEGER, allowNull: true,
            references: { model: 'Airlines', key: 'id' }, onDelete: 'RESTRICT', onUpdate: 'CASCADE'
        });
    },
    async down(queryInterface) {
        await queryInterface.removeColumn('Users', 'airlineId');
    }
};
