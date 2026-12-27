const amqp = require('amqplib');
const nodemailer = require('nodemailer');
const { setTimeout: wait } = require('node:timers/promises');
const { sequelize } = require('./models');
const { publishPending, consume } = require('./services/booking-confirmations');
sequelize.options.logging = false;

const {
    RABBITMQ_URL = 'amqp://127.0.0.1:5672',
    RABBITMQ_QUEUE = 'airline.booking.confirmed',
    SMTP_HOST, SMTP_PORT = '587', SMTP_SECURE = 'false',
    SMTP_USER, SMTP_PASSWORD, MAIL_FROM
} = process.env;

if (!SMTP_HOST || !/^[^\s@<>]+@[^\s@<>]+$/.test(MAIL_FROM || '') ||
    Boolean(SMTP_USER) !== Boolean(SMTP_PASSWORD) || !['true', 'false'].includes(SMTP_SECURE) ||
    !Number.isInteger(Number(SMTP_PORT)) || Number(SMTP_PORT) < 1 || Number(SMTP_PORT) > 65535) {
    throw new Error('Check SMTP_HOST, SMTP_PORT, SMTP_SECURE, SMTP credentials and MAIL_FROM');
}

const transport = nodemailer.createTransport({
    host: SMTP_HOST, port: Number(SMTP_PORT), secure: SMTP_SECURE === 'true',
    auth: SMTP_USER ? { user: SMTP_USER, pass: SMTP_PASSWORD } : undefined,
    requireTLS: Boolean(SMTP_USER) && SMTP_SECURE !== 'true',
    connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 300000
});

async function run() {
    let connection;
    let connected = true;
    const disconnected = () => { connected = false; };
    try {
        connection = await amqp.connect(RABBITMQ_URL, { timeout: 10000 });
        connection.on('error', disconnected);
        connection.on('close', disconnected);
        const channel = await connection.createConfirmChannel();
        channel.on('error', disconnected);
        channel.on('close', disconnected);
        await channel.assertQueue(RABBITMQ_QUEUE, { durable: true });
        await channel.prefetch(1);
        await channel.consume(RABBITMQ_QUEUE, message => {
            if (!message) return disconnected();
            consume(channel, message, transport, MAIL_FROM).catch(disconnected);
        }, { noAck: false });
        console.log('Booking confirmation worker connected');
        while (connected) {
            await publishPending(channel, RABBITMQ_QUEUE);
            await wait(2000);
        }
    } finally {
        if (connection) await connection.close().catch(() => {});
    }
}

async function main() {
    while (true) {
        try {
            await run();
        } catch (error) {
            console.error('Notification worker error:', error.code || error.name);
        }
        console.error('Notification worker reconnecting in 5 seconds');
        await wait(5000);
    }
}

if (process.argv.includes('--verify-smtp')) {
    transport.verify().then(() => {
        console.log('SMTP connection verified for ' + SMTP_HOST + ':' + SMTP_PORT);
    }).catch(error => {
        console.error('SMTP verification failed:', error.code || error.name);
        process.exitCode = 1;
    }).finally(() => transport.close());
} else {
    main();
}
