const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { rateLimit } = require('express-rate-limit');
const { UniqueConstraintError } = require('sequelize');
const { secret, authenticate, admin } = require('../../middlewares/auth-middleware');
const { rolesFor } = require('../../utils/common/user-roles');
const router = express.Router();

const limiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: 'draft-7', legacyHeaders: false });
router.use(limiter);

function credentials(req, res, next) {
    const { email, password } = req.body || {};
    if (typeof email !== 'string' || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) ||
        typeof password !== 'string' || Buffer.byteLength(password) < 8 || Buffer.byteLength(password) > 72) {
        return res.status(400).json({ success: false, message: 'Provide a valid email and a password of 8 to 72 bytes' });
    }
    req.credentials = { email: email.trim().toLowerCase(), password };
    next();
}

router.post('/google', async (req, res, next) => {
    const idToken = req.body?.idToken;
    if (typeof idToken !== 'string' || idToken.length > 16384 || !idToken) {
        return res.status(400).json({ success: false, message: 'A Firebase ID token is required' });
    }
    try {
        let identity;
        try { identity = await require('../../services/firebase-auth').verifyFirebaseToken(idToken); }
        catch (error) {
            if (error.statusCode === 503) return res.status(503).json({ success: false, message: error.message });
            return res.status(401).json({ success: false, message: 'Google sign-in could not be verified' });
        }
        if (identity.firebase?.sign_in_provider !== 'google.com' || identity.email_verified !== true ||
            typeof identity.email !== 'string' || identity.email.length > 254 ||
            !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(identity.email) ||
            typeof identity.uid !== 'string' || !identity.uid || identity.uid.length > 128) {
            return res.status(401).json({ success: false, message: 'A verified Google account is required' });
        }
        const { User } = require('../../models');
        let user = await User.findOne({ where: { firebaseUid: identity.uid } });
        if (!user) {
            const email = identity.email.trim().toLowerCase();
            if (await User.findOne({ where: { email } })) {
                return res.status(409).json({ success: false, message: 'An account with this email already exists. Sign in with your password.' });
            }
            try {
                user = await User.create({ email, firebaseUid: identity.uid,
                    passwordHash: await bcrypt.hash(require('crypto').randomBytes(32).toString('hex'), 12), role: 'customer' });
            } catch (error) {
                if (!(error instanceof UniqueConstraintError)) throw error;
                user = await User.findOne({ where: { firebaseUid: identity.uid } });
                if (!user) return res.status(409).json({ success: false, message: 'An account with this email already exists. Sign in with your password.' });
            }
        }
        const token = jwt.sign({ sub: user.id }, secret(), { algorithm: 'HS256', expiresIn: '1h' });
        res.json({ success: true, data: { token, user: { id: user.id, email: user.email, role: user.role, roles: rolesFor(user) } } });
    } catch (error) { next(error); }
});

router.post('/signup', credentials, async (req, res, next) => {
    try {
        const { email, password } = req.credentials;
        const passwordHash = await bcrypt.hash(password, 12);
        const user = await require('../../models').User.create({ email, passwordHash, role: 'customer' });
        res.status(201).json({ success: true, data: { id: user.id, email: user.email, role: user.role, roles: rolesFor(user) } });
    } catch (error) {
        if (error instanceof UniqueConstraintError) return res.status(409).json({ success: false, message: 'Unable to register account' });
        next(error);
    }
});

router.post('/login', credentials, async (req, res, next) => {
    try {
        const { email, password } = req.credentials;
        const user = await require('../../models').User.findOne({ where: { email } });
        // Use a real hash for unknown accounts to reduce timing differences.
        const fallback = '$2b$12$LQv3c1yqBWVHxkd0LQ4lOe0lX5fkn2pFVTjbb2wQjGuH9i5E0fW4e';
        const valid = await bcrypt.compare(password, user ? user.passwordHash : fallback);
        if (!user || !valid) return res.status(401).json({ success: false, message: 'Invalid email or password' });
        const token = jwt.sign({ sub: user.id }, secret(), { algorithm: 'HS256', expiresIn: '1h' });
        res.json({ success: true, data: { token, user: { id: user.id, email: user.email, role: user.role, roles: rolesFor(user) } } });
    } catch (error) {
        next(error);
    }
});


router.patch('/users/:id/role', authenticate, admin, async (req, res, next) => {
    const id = Number(req.params.id);
    const { role } = req.body || {};
    if (!/^[1-9]\d*$/.test(req.params.id) || !Number.isSafeInteger(id) ||
        id > 2147483647 || !['admin', 'customer', 'flight_company'].includes(role)) {
        return res.status(400).json({ success: false, message: 'Provide a valid user ID and role' });
    }
    try {
        const { User, sequelize } = require('../../models');
        const result = await sequelize.transaction(async transaction => {
            const ids = [...new Set([id, req.user.id])].sort((a, b) => a - b);
            const users = await User.findAll({ where: { id: ids }, order: [['id', 'ASC']],
                transaction, lock: transaction.LOCK.UPDATE });
            const actor = users.find(user => user.id === req.user.id);
            if (!actor || !rolesFor(actor).includes('admin')) return { status: 403, message: 'Administrator access required' };
            const target = users.find(user => user.id === id);
            if (!target) return { status: 404, message: 'User not found' };
            await target.update({ role, additionalRoles: null }, { transaction });
            return { user: { id: target.id, email: target.email, role: target.role, roles: rolesFor(target) } };
        });
        if (result.status) return res.status(result.status).json({ success: false, message: result.message });
        return res.json({ success: true, data: result.user });
    } catch (error) {
        next(error);
    }
});


async function changeAdditionalRole(req, res, next) {
    const id = Number(req.params.id);
    const role = req.params.role;
    if (!/^[1-9]\d*$/.test(req.params.id) || !Number.isSafeInteger(id) || id > 2147483647 ||
        !['customer', 'admin', 'flight_company'].includes(role)) {
        return res.status(400).json({ success: false, message: 'Provide a valid user ID and role' });
    }
    try {
        const { User, sequelize } = require('../../models');
        const result = await sequelize.transaction(async transaction => {
            const ids = [...new Set([id, req.user.id])].sort((a, b) => a - b);
            const users = await User.findAll({ where: { id: ids }, order: [['id', 'ASC']],
                transaction, lock: transaction.LOCK.UPDATE });
            const actor = users.find(user => user.id === req.user.id);
            if (!actor || !rolesFor(actor).includes('admin')) return { status: 403, message: 'Administrator access required' };
            const target = users.find(user => user.id === id);
            if (!target) return { status: 404, message: 'User not found' };
            let roles = rolesFor(target);
            if (req.method === 'POST') {
                if (!roles.includes(role)) roles.push(role);
            } else {
                if (roles.includes(role) && roles.length === 1) return { status: 409, message: 'A user must retain at least one role' };
                roles = roles.filter(value => value !== role);
            }
            const primary = roles.includes(target.role) ? target.role : roles[0];
            const additionalRoles = roles.filter(value => value !== primary);
            await target.update({ role: primary, additionalRoles: additionalRoles.length ? additionalRoles : null }, { transaction });
            return { user: { id: target.id, email: target.email, role: target.role, roles: rolesFor(target) } };
        });
        if (result.status) return res.status(result.status).json({ success: false, message: result.message });
        return res.json({ success: true, data: result.user });
    } catch (error) {
        next(error);
    }
}

router.post('/users/:id/roles/:role', authenticate, admin, changeAdditionalRole);
router.delete('/users/:id/roles/:role', authenticate, admin, changeAdditionalRole);


router.patch('/users/:id/airline', authenticate, admin, async (req, res, next) => {
    const id = Number(req.params.id);
    const airlineId = req.body?.airlineId;
    if (!/^[1-9]\d*$/.test(req.params.id) || !Number.isSafeInteger(id) || id > 2147483647 ||
        (airlineId !== null && (!Number.isInteger(airlineId) || airlineId < 1 || airlineId > 2147483647))) {
        return res.status(400).json({ success: false, message: 'Provide a valid user ID and airlineId or null' });
    }
    try {
        const { User, Airline, sequelize } = require('../../models');
        const result = await sequelize.transaction(async transaction => {
            const ids = [...new Set([id, req.user.id])].sort((a, b) => a - b);
            const users = await User.findAll({ where: { id: ids }, order: [['id', 'ASC']],
                transaction, lock: transaction.LOCK.UPDATE });
            const actor = users.find(user => user.id === req.user.id);
            if (!actor || !rolesFor(actor).includes('admin')) return { status: 403, message: 'Administrator access required' };
            const target = users.find(user => user.id === id);
            if (!target) return { status: 404, message: 'User not found' };
            if (airlineId !== null && !await Airline.findByPk(airlineId, { transaction })) {
                return { status: 400, message: 'Airline not found' };
            }
            await target.update({ airlineId }, { transaction });
            return { user: { id: target.id, email: target.email, roles: rolesFor(target), airlineId: target.airlineId } };
        });
        if (result.status) return res.status(result.status).json({ success: false, message: result.message });
        return res.json({ success: true, data: result.user });
    } catch (error) {
        next(error);
    }
});

module.exports = router;
