const jwt = require('jsonwebtoken');
const { rolesFor } = require('../utils/common/user-roles');

function secret() {
    const value = process.env.JWT_SECRET;
    if (typeof value !== 'string' || Buffer.byteLength(value) < 32) {
        throw new Error('JWT_SECRET must contain at least 32 bytes');
    }
    return value;
}

async function authenticate(req, res, next) {
    const match = /^Bearer ([^\s]+)$/i.exec(req.get('authorization') || '');
    if (!match) return res.status(401).json({ success: false, message: 'Authentication required' });
    let payload;
    try {
        payload = jwt.verify(match[1], secret(), { algorithms: ['HS256'] });
        if (!Number.isSafeInteger(payload.sub) || payload.sub <= 0) throw new Error('Invalid subject');
    } catch (error) {
        if (!(error instanceof jwt.JsonWebTokenError) && !(error instanceof jwt.TokenExpiredError) && error.message === 'JWT_SECRET must contain at least 32 bytes') return next(error);
        return res.status(401).json({ success: false, message: 'Invalid or expired token' });
    }
    try {
        const user = await require('../models').User.findByPk(payload.sub);
        if (!user) return res.status(401).json({ success: false, message: 'Invalid or expired token' });
        req.user = { id: user.id, role: user.role, roles: rolesFor(user) };
        next();
    } catch (error) {
        next(error);
    }
}

function flightEditor(req, res, next) {
    if (!req.user.roles.some(role => role === 'admin' || role === 'flight_company')) {
        return res.status(403).json({ success: false, message: 'Flight management access required' });
    }
    next();
}

function admin(req, res, next) {
    if (!req.user.roles.includes('admin')) return res.status(403).json({ success: false, message: 'Administrator access required' });
    next();
}

module.exports = { authenticate, admin, flightEditor, secret };
