const stripe = require('../src/services/stripe-payment');

stripe.start = async booking => ({
    id: 'pi_' + booking.id, client_secret: 'test-secret', livemode: false,
    amount: booking.totalCost * 100, currency: 'inr',
    metadata: { bookingId: String(booking.id), userId: String(booking.userId) }
});
stripe.refund = async () => 'refunded';

async function confirm(service, booking) {
    const intent = await stripe.start(booking);
    await service.applyPaymentEvent('payment_intent.succeeded', {
        ...intent, status: 'succeeded', amount_received: intent.amount
    }, booking.stripeAccountId);
}

module.exports = { confirm };
