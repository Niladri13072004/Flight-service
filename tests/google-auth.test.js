const test = require('node:test');
const assert = require('node:assert/strict');
const { Sequelize, DataTypes } = require('sequelize');
const express = require('express');

test('Google identity is verified and never claims an existing account', async t => {
  process.env.JWT_SECRET = 'test-secret-with-at-least-32-bytes';
  const sequelize = new Sequelize({ dialect: 'sqlite', storage: ':memory:', logging: false });
  const User = require('../src/models/user')(sequelize, DataTypes);
  await sequelize.sync();
  const path = require.resolve('../src/models');
  require.cache[path] = { id: path, filename: path, loaded: true, exports: { User, sequelize } };
  const verifier = require('../src/services/firebase-auth');
  t.mock.method(verifier, 'verifyFirebaseToken', async token => {
    if (token === 'bad') throw Error('invalid signature');
    return { uid: token, email: token === 'existing' ? 'existing@example.com' : 'google@example.com',
      email_verified: true, firebase: { sign_in_provider: 'google.com' } };
  });
  await User.create({ email: 'existing@example.com', passwordHash: 'hash', role: 'admin' });
  const app = express();
  app.use(express.json());
  app.use('/auth', require('../src/routes/v1/auth-routes'));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(async () => { await new Promise(resolve => server.close(resolve)); await sequelize.close(); });
  async function send(idToken) {
    const r = await fetch('http://127.0.0.1:' + server.address().port + '/auth/google', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ idToken })
    });
    return { status: r.status, body: await r.json() };
  }
  assert.equal((await send('bad')).status, 401);
  assert.equal((await send('existing')).status, 409);
  const first = await send('google-uid');
  assert.equal(first.status, 200);
  assert.equal(first.body.data.user.role, 'customer');
  assert.equal((await send('google-uid')).body.data.user.id, first.body.data.user.id);
});
