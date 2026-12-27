const Stripe = require('stripe');
const { paymentAccount, paymentTotal } = require('./itinerary');
const AppError = require('../utils/errors/app-error');

function client() {
    const key = process.env.STRIPE_SECRET_KEY;
    if (!key?.startsWith('sk_test_') || !process.env.STRIPE_WEBHOOK_SECRET?.startsWith('whsec_')) {
        throw new AppError('Stripe sandbox is not configured', 503);
    }
    return new Stripe(key, { timeout: 5000, maxNetworkRetries: 0 });
}

async function checkSeller(stripe, id) {
    const account = await stripe.v2.core.accounts.retrieve(id, { include: ['configuration.merchant'] });
    if (account.livemode !== false || account.configuration?.merchant?.capabilities?.card_payments?.status !== 'active') {
        throw new AppError('Airline cannot accept sandbox card payments', 409);
    }
}

async function ticketCustomer(stripe, booking, options, transaction) {
    const owner = await require('../models').User.findByPk(booking.userId, {
        attributes: ['email'], transaction
    });
    if (!owner) throw new AppError('Booking owner unavailable', 409);
    const customer = await stripe.customers.create({
        email: owner.email, metadata: { userId: String(booking.userId) }
    }, options);
    return customer.id;
}

async function start(booking, transaction, legs) {
    const stripe = client();
    try {
        const stripeAccount = paymentAccount(booking);
        if (booking.stripeIntentId) return await stripe.paymentIntents.retrieve(booking.stripeIntentId, {}, { stripeAccount });
        for (const seller of new Set(legs.map(leg => leg.stripeAccountId))) {
            await checkSeller(stripe, seller);
        }
        const key = 'airline-booking-' + booking.id + '-' + booking.createdAt.getTime();
        const customer = await ticketCustomer(stripe, booking, {
            stripeAccount, idempotencyKey: key + '-customer'
        }, transaction);
        return await stripe.paymentIntents.create({
            customer,
            amount: paymentTotal(booking) * 100,
            ...(booking.journey?.split ? { transfer_group: booking.journey.id } : {}),
            currency: 'inr',
            metadata: { bookingId: String(booking.id), userId: String(booking.userId) }
        }, { stripeAccount, idempotencyKey: key });
    } catch (error) {
        if (error instanceof AppError) throw error;
        throw new AppError('Stripe payment unavailable, retry with the same key', 502);
    }
}

async function retrieveIntent(booking) {
    return client().paymentIntents.retrieve(booking.stripeIntentId, {}, { stripeAccount: paymentAccount(booking) });
}

async function transfer(booking, leg) {
    const stripe = client();
    const intent = await stripe.paymentIntents.retrieve(booking.stripeIntentId, {
        expand: ['latest_charge.balance_transaction']
    });
    const charge = intent.latest_charge;
    const settlement = charge?.balance_transaction;
    if (intent.livemode !== false || intent.status !== 'succeeded' ||
        intent.amount_received !== paymentTotal(booking) * 100 ||
        !Number.isSafeInteger(settlement?.amount) || settlement.amount <= 0) {
        throw new Error('Invalid trip payment or settlement');
    }
    // Stripe requires the transfer currency to match the charge's balance transaction.
    // Give the return leg the rounding remainder so the two shares sum exactly.
    const outbound = Math.round(settlement.amount * booking.totalCost / paymentTotal(booking));
    const amount = leg.id === booking.id ? outbound : settlement.amount - outbound;
    const result = await stripe.transfers.create({
        amount, currency: settlement.currency, destination: leg.stripeAccountId,
        source_transaction: charge.id, transfer_group: booking.journey.id,
        metadata: { bookingId: String(leg.id) }
    }, { idempotencyKey: 'airline-transfer-' + intent.id + '-' + leg.id + '-' + settlement.currency });
    return result.id;
}

async function reverseTransfer(leg) {
    await client().transfers.createReversal(leg.transferId, {}, {
        idempotencyKey: 'airline-reversal-' + leg.transferId
    });
}

async function refund(booking) {
    const intent = booking.stripeIntentId;
    const result = await client().refunds.create({ payment_intent: intent }, {
        stripeAccount: paymentAccount(booking),
        idempotencyKey: 'airline-refund-' + intent
    });
    if (!['succeeded', 'pending'].includes(result.status)) throw new Error('Stripe refund failed');
    return result.status === 'succeeded' ? 'refunded' : 'refund_pending';
}

async function issueInvoice(booking) {
    const stripe = client();
    const account = { stripeAccount: paymentAccount(booking) };
    const options = step => ({ ...account, idempotencyKey: 'ticket-' + booking.stripeIntentId + '-' + step });
    const intent = await stripe.paymentIntents.retrieve(booking.stripeIntentId, {}, account);
    const amount = paymentTotal(booking) * 100;
    if (intent.livemode !== false || intent.status !== 'succeeded' || intent.amount_received !== amount ||
        intent.currency !== 'inr' || intent.metadata.bookingId !== String(booking.id) ||
        intent.metadata.userId !== String(booking.userId)) throw new Error('Payment mismatch');

    let invoice;
    if (booking.stripeInvoiceId) {
        invoice = await stripe.invoices.retrieve(booking.stripeInvoiceId, {}, account);
    } else {
        const customer = intent.customer || await ticketCustomer(stripe, booking, options('customer'));
        invoice = await stripe.invoices.create({
            customer, currency: 'inr', collection_method: 'send_invoice', days_until_due: 1,
            auto_advance: false, pending_invoice_items_behavior: 'exclude',
            metadata: { bookingId: String(booking.id), paymentIntent: intent.id }
        }, options('create'));
        // Save the draft before further requests so a restart can resume this exact invoice.
        await booking.update({ stripeInvoiceId: invoice.id });
    }
    if (invoice.metadata.paymentIntent !== intent.id || invoice.metadata.bookingId !== String(booking.id) ||
        invoice.livemode !== false || invoice.currency !== 'inr' ||
        (intent.customer && invoice.customer !== intent.customer)) throw new Error('Invoice mismatch');

    if (invoice.status === 'draft') {
        if (invoice.lines.data.length === 0) {
            await stripe.invoiceItems.create({
                invoice: invoice.id, customer: invoice.customer, amount, currency: 'inr',
                description: booking.journey?.bookingIds
                    ? `Round trip #${booking.id} · Flights #${booking.journey.flightIds.join(' and #')} · ${booking.noOfSeats} seat(s) per flight`
                    : `Booking #${booking.id} · Flight #${booking.flightId} · ${booking.noOfSeats} seat(s)`
            }, options('item'));
        }
        invoice = await stripe.invoices.finalizeInvoice(invoice.id, { auto_advance: false }, options('finalize'));
    }
    if (invoice.total !== amount) throw new Error('Unexpected invoice total');
    if (invoice.status === 'open') {
        // Older intents have no Stripe customer. Record their verified payment without charging.
        invoice = intent.customer
            ? await stripe.invoices.attachPayment(invoice.id, { payment_intent: intent.id }, options('attach'))
            : await stripe.invoices.pay(invoice.id, { paid_out_of_band: true }, options('record'));
    }
    if (invoice.status !== 'paid' || invoice.amount_paid !== amount || !invoice.invoice_pdf) {
        throw new Error('Invoice not ready');
    }
    await booking.update({ invoiceStatus: 'ready' });
}

async function issuePendingInvoices() {
    const { Booking } = require('../models');
    const pending = await Booking.findAll({
        where: { invoiceStatus: 'pending' }, order: [['updatedAt', 'ASC']], limit: 25
    });
    for (const booking of pending) {
        try {
            await issueInvoice(booking);
        } catch (error) {
            console.error('Ticket invoice retry for booking', booking.id, error.code || error.name);
            // Let other tickets move ahead of a failing invoice.
            await Booking.update({ updatedAt: new Date() }, {
                where: { id: booking.id, invoiceStatus: 'pending' }, silent: true
            });
        }
    }
}

async function invoicePdf(booking) {
    const stripe = client();
    try {
        const invoice = await stripe.invoices.retrieve(booking.stripeInvoiceId, {}, {
            stripeAccount: paymentAccount(booking)
        });
        if (invoice.status !== 'paid' || invoice.livemode !== false ||
            invoice.metadata.bookingId !== String(booking.id) || invoice.metadata.paymentIntent !== booking.stripeIntentId ||
            new URL(invoice.invoice_pdf).origin !== 'https://pay.stripe.com') throw new Error('Invalid invoice');
        const options = { redirect: 'manual', signal: AbortSignal.timeout(12000) };
        let response = await fetch(invoice.invoice_pdf, options);
        if (response.status === 302) {
            // Stripe serves PDFs through a signed redirect to its own storage bucket.
            const storage = new URL(response.headers.get('location'));
            if (!/^https:\/\/stripe-upload-api\.s3\.[a-z0-9-]+\.amazonaws\.com$/.test(storage.origin)) {
                throw new Error('Unexpected PDF destination');
            }
            await response.body?.cancel();
            response = await fetch(storage, options);
        }
        if (!response.ok) throw new Error('PDF unavailable');
        const pdf = Buffer.from(await response.arrayBuffer());
        if (pdf.subarray(0, 5).toString() !== '%PDF-') throw new Error('Invalid PDF');
        return pdf;
    } catch {
        throw new AppError('Invoice temporarily unavailable', 502);
    }
}

async function webhook(req, res) {
    let stripe;
    try {
        stripe = client();
    } catch (error) {
        return res.status(503).json({ message: error.message });
    }
    let event;
    try {
        event = stripe.webhooks.constructEvent(req.body, req.get('stripe-signature'), process.env.STRIPE_WEBHOOK_SECRET);
    } catch {
        return res.status(400).json({ message: 'Invalid Stripe signature' });
    }
    if (event.livemode !== false) return res.sendStatus(400);
    if (['payment_intent.succeeded', 'payment_intent.payment_failed'].includes(event.type)) {
        try {
            await require('./booking-service').applyPaymentEvent(event.type, event.data.object, event.account);
        } catch (error) {
            return res.status(error.statusCode || 500).json({ message: 'Unable to process Stripe event' });
        }
    }
    return res.json({ received: true });
}

module.exports = { retrieveIntent, transfer, reverseTransfer, issuePendingInvoices, invoicePdf, start, refund, webhook, checkSeller };
