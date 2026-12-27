const express = require('express');
const { rateLimit } = require('express-rate-limit');
const { createProxyMiddleware } = require('http-proxy-middleware');
const { authenticate, admin, flightEditor } = require('./middlewares/auth-middleware');
const { InfoController } = require('./controllers');

function serviceOrigin(value) {
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
        url.pathname !== '/' || url.search || url.hash) {
        throw new Error('Service URLs must be HTTP(S) origins without credentials or paths');
    }
    return url.origin;
}

function createGateway({ flightServiceUrl, bookingServiceUrl, rateLimitMax = 30, rateLimitWindowMs = 120000 }) {
    const app = express();
    const limiter = rateLimit({
        windowMs: rateLimitWindowMs,
        limit: rateLimitMax,
        standardHeaders: 'draft-7',
        legacyHeaders: false
    });
    const path = require('node:path');
    const frontend = path.join(__dirname, '../frontend');
    const showFlights = (req, res) => res.sendFile(path.join(frontend, 'index.html'));
    app.get(['/', '/index.html'], (req, res) => res.redirect('/flights'));
    app.get(['/flights', '/flights/booking/review/', '/flights/booking/passenger-details/', '/flights/booking/checkout/seats', '/payment/'], showFlights);
    app.get(/^\/flights\/LET(?:'|%27)S_GO\/?$/, (req, res) => {
        res.sendFile(path.join(frontend, 'airside.html'));
    });
    app.get('/airside-offline', (req, res) => {
        res.set('Content-Security-Policy', "sandbox allow-scripts allow-pointer-lock; frame-ancestors 'self'");
        res.sendFile(path.resolve(__dirname, '../assets/airside-offline.html'));
    });
    // Browser navigation and JSON search share the same public URL.
    app.get('/api/v1/flights', (req, res, next) => {
        res.vary('Accept');
        if (req.query.trips && req.query.tripDate && req.accepts(['json', 'html']) === 'html') {
            return showFlights(req, res);
        }
        next();
    });
    app.use(express.static(frontend));
    app.get('/firebase-config.js', (req, res) => res.sendFile(path.resolve(__dirname, 'utils/firebase.js')));
    app.get('/icons.js', (req, res) => res.sendFile(path.resolve(__dirname, '../node_modules/lucide/dist/umd/lucide.min.js')));
    app.get('/manrope.woff2', (req, res) => res.sendFile(path.resolve(__dirname, '../node_modules/@fontsource-variable/manrope/files/manrope-latin-wght-normal.woff2')));
    app.use(limiter);
    app.get('/api/v1/info', InfoController.info);

    function proxy(target, proxyTimeout = 10000) {
        return createProxyMiddleware({
            target: serviceOrigin(target),
            changeOrigin: true,
            proxyTimeout,
            on: {
                error(error, req, res) {
                    if (!res.headersSent) {
                        res.writeHead(502, { 'content-type': 'application/json' });
                        res.end(JSON.stringify({ success: false, message: 'Service unavailable' }));
                    } else {
                        res.destroy();
                    }
                }
            }
        });
    }

    const flightProxy = proxy(flightServiceUrl);
    const bookingProxy = proxy(bookingServiceUrl);
    const invoiceProxy = proxy(bookingServiceUrl, 20000);
    const flightPath = /^\/api\/v1\/(?:flights|airports|airplanes|cities)(?:\/|$)/;
    const bookingPath = /^\/api\/v1\/bookings(?:\/|$)/;
    const authPath = /^\/api\/v1\/auth(?:\/|$)/;

    app.use((req, res, next) => {
        // Forward the original stream and path; do not parse request bodies here.
        if (req.method === 'POST' && req.path === '/api/v1/payments/stripe/webhook') {
            return bookingProxy(req, res, next);
        }
        if (authPath.test(req.path)) return bookingProxy(req, res, next);
        if (bookingPath.test(req.path)) return authenticate(req, res, error => {
            if (error) return next(error);
            if (/^\/api\/v1\/bookings\/\d+\/invoice\/?$/.test(req.path)) return invoiceProxy(req, res, next);
            return bookingProxy(req, res, next);
        });
        if (flightPath.test(req.path)) {
            if (req.method === 'GET' || req.method === 'HEAD') return flightProxy(req, res, next);
            return authenticate(req, res, error => {
                if (error) return next(error);
                const authorize = /^\/api\/v1\/flights(?:\/|$)/.test(req.path) ? flightEditor : admin;
                return authorize(req, res, error => {
                    if (error) return next(error);
                    return flightProxy(req, res, next);
                });
            });
        }
        return res.status(404).json({ success: false, message: 'Route not found' });
    });

    app.use((error, req, res, next) => {
        console.error('Gateway request failed:', error.message);
        if (res.headersSent) return next(error);
        res.status(500).json({ success: false, message: 'Gateway request failed' });
    });
    return app;
}

module.exports = createGateway;
