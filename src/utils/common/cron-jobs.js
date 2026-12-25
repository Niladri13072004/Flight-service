const cron = require('node-cron');
const { cancelOldBookking, recoverOperations } = require('../../services/booking-service');

const { issuePendingInvoices } = require('../../services/stripe-payment');

function scheduleCrons() {
    async function expireBookings() {
        try {
            await cancelOldBookking();
        } catch (error) {
            console.error('Booking expiry failed:', error.message);
        }
    }

    cron.schedule('* * * * *', expireBookings, { noOverlap: true });
    void expireBookings();

    async function recover() {
        try {
            await recoverOperations();
        } catch (error) {
            console.error('Booking recovery failed:', error.name);
        }
    }
    cron.schedule('*/15 * * * * *', recover, { noOverlap: true });
    void recover();

    async function issueInvoices() {
        try {
            await issuePendingInvoices();
        } catch (error) {
            console.error('Invoice sweep failed:', error.name);
        }
    }
    cron.schedule('* * * * *', issueInvoices, { noOverlap: true });
    void issueInvoices();
}

module.exports = scheduleCrons;
