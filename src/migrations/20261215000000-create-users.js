'use strict';

module.exports = {
    async up(queryInterface, Sequelize) {
        await queryInterface.createTable('Users', {
            id: { type: Sequelize.INTEGER, autoIncrement: true, primaryKey: true, allowNull: false },
            email: { type: Sequelize.STRING(254), allowNull: false, unique: true },
            passwordHash: { type: Sequelize.STRING(255), allowNull: false },
            role: { type: Sequelize.ENUM('customer', 'admin'), allowNull: false, defaultValue: 'customer' },
            createdAt: { type: Sequelize.DATE, allowNull: false },
            updatedAt: { type: Sequelize.DATE, allowNull: false }
        });
        // Legacy bookings used unverified IDs. Never assign those IDs to new accounts.
        const [rows] = await queryInterface.sequelize.query('SELECT MAX(userId) AS maxId FROM Bookings');
        const nextId = Math.max(1, Number(rows[0].maxId || 0) + 1);
        if (!Number.isSafeInteger(nextId) || nextId > 2147483647) throw new Error('Legacy user IDs exhausted');
        if (queryInterface.sequelize.getDialect() === 'mysql') {
            await queryInterface.sequelize.query('ALTER TABLE Users AUTO_INCREMENT = ' + nextId);
        } else if (nextId > 1 && queryInterface.sequelize.getDialect() === 'sqlite') {
            await queryInterface.sequelize.query("INSERT INTO sqlite_sequence (name, seq) VALUES ('Users', :seq)", { replacements: { seq: nextId - 1 } });
        }
    },
    async down(queryInterface) {
        await queryInterface.dropTable('Users');
    }
};
