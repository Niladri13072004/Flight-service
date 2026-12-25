const { User, sequelize } = require('../src/models');

async function main() {
    const [, , email, role] = process.argv;
    if (!email || !['customer', 'admin', 'flight_company'].includes(role)) {
        throw new Error('Usage: node scripts/set-user-role.js EMAIL admin|customer|flight_company');
    }
    const user = await User.findOne({ where: { email: email.trim().toLowerCase() } });
    if (!user) throw new Error('User not found');
    await user.update({ role, additionalRoles: null });
    console.log('Role updated for user ' + user.id);
}

main().catch(error => { console.error(error.message); process.exitCode = 1; }).finally(() => sequelize.close());
