const { Airline, sequelize } = require('../src/models');
const { checkSeller } = require('../src/services/stripe-payment');

async function main() {
    const [, , stripeAccountId, ...words] = process.argv;
    const name = words.join(' ').trim();
    if (!/^acct_[a-zA-Z0-9]+$/.test(stripeAccountId) || !name || name.length > 255) {
        throw new Error('Usage: node scripts/register-airline.js acct_ID "Airline name"');
    }
    const key = process.env.STRIPE_SECRET_KEY;
    if (!key?.startsWith('sk_test_')) throw new Error('A Stripe sandbox key is required');
    await checkSeller(new (require('stripe'))(key), stripeAccountId);
    const [airline] = await Airline.findOrCreate({ where: { stripeAccountId }, defaults: { name } });
    console.log('Airline ID:', airline.id, airline.name);
}

main().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
}).finally(() => sequelize.close());
