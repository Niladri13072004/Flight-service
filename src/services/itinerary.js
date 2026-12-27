function paymentAccount(booking) {
    return booking.journey?.split ? undefined : booking.stripeAccountId || undefined;
}

function paymentTotal(booking) {
    return booking.journey?.total ?? booking.totalCost;
}

module.exports = { paymentAccount, paymentTotal };
