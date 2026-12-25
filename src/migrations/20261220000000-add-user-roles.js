'use strict';

module.exports = {
    async up(queryInterface, Sequelize) {
        await queryInterface.changeColumn('Users', 'role', {
            type: Sequelize.ENUM('customer', 'admin', 'flight_company'), allowNull: false, defaultValue: 'customer'
        });
        await queryInterface.addColumn('Users', 'additionalRoles', { type: Sequelize.JSON, allowNull: true });
    },
    async down(queryInterface, Sequelize) {
        const [rows] = await queryInterface.sequelize.query(
            "SELECT COUNT(*) AS count FROM Users WHERE role = 'flight_company' OR additionalRoles IS NOT NULL"
        );
        if (Number(rows[0].count)) throw new Error('Remove additional roles before reverting this migration');
        await queryInterface.removeColumn('Users', 'additionalRoles');
        await queryInterface.changeColumn('Users', 'role', {
            type: Sequelize.ENUM('customer', 'admin'), allowNull: false, defaultValue: 'customer'
        });
    }
};
