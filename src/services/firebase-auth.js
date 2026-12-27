const { initializeApp, getApps } = require('firebase-admin/app');
const { getAuth } = require('firebase-admin/auth');

async function verifyFirebaseToken(token) {
    if (!process.env.FIREBASE_PROJECT_ID) throw Object.assign(new Error('Google sign-in is not configured'), { statusCode: 503 });
    const app = getApps().find(item => item.name === 'google-login') ||
        initializeApp({ projectId: process.env.FIREBASE_PROJECT_ID }, 'google-login');
    return getAuth(app).verifyIdToken(token);
}
module.exports = { verifyFirebaseToken };
