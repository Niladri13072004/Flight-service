const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { Sequelize, DataTypes } = require('sequelize');

test('seat updates distinguish successful reservations, missing flights and insufficient seats', async () => {
    const db = new Sequelize({ dialect: 'sqlite', storage: ':memory:', logging: false });
    const Flight = db.define('Flight', { totalSeats: DataTypes.INTEGER });
    const User = require('../src/models/user')(db, DataTypes);
    await db.sync();
    await Flight.create({ id: 2, totalSeats: 3 });
    await User.create({ id: 1, email: 'admin@example.test', passwordHash: 'test', role: 'admin' });

    const modelsPath = require.resolve('../src/models');
    require.cache[modelsPath] = { id: modelsPath, filename: modelsPath, loaded: true, exports: { Flight, User } };
    const app = express();
    app.use(express.json());
    const authPath = require.resolve('../src/middlewares/auth-middleware');
    require.cache[authPath] = { id: authPath, filename: authPath, loaded: true, exports: {
        authenticate: (req, res, next) => { req.user = { id: 1 }; next(); },
        flightEditor: (req, res, next) => next()
    } };
    app.use('/flights', require('../src/routes/v1/flight-routes'));
    const server = app.listen(0);
    await new Promise(resolve => server.once('listening', resolve));
    const base = `http://127.0.0.1:${server.address().port}/flights`;
    async function update(id, body) {
        const response = await fetch(`${base}/${id}/seats`, {
            method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body)
        });
        return { status: response.status, body: await response.json() };
    }
    try {
        let result = await update(999, { seats: 1 });
        assert.equal(result.status, 404);
        assert.equal(result.body.message, 'Flight not found');

        result = await update(2, { seats: 4 });
        assert.equal(result.status, 409);
        assert.equal(result.body.message, 'Insufficient seats available');
        assert.equal((await Flight.findByPk(2)).totalSeats, 3);

        result = await update(2, { seats: 2 });
        assert.equal(result.status, 200);
        assert.equal(result.body.data.totalSeats, 1);
        result = await update(2, { seats: 1, dec: false });
        assert.equal(result.status, 200);
        assert.equal(result.body.data.totalSeats, 2);
    } finally {
        await new Promise(resolve => server.close(resolve));
        await db.close();
    }
});
