const test = require('node:test');
const assert = require('node:assert/strict');
const mysql = require('mysql2/promise');
const { spawn, spawnSync } = require('node:child_process');
const net = require('node:net');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
require('dotenv').config({ path: path.resolve(__dirname, '../.env'), quiet: true });

test('fresh MySQL database starts and serves flight search', { timeout: 120000 }, async () => {
    const name = `flight_smoke_${randomBytes(8).toString('hex')}`;
    const connection = await mysql.createConnection({ host: process.env.DB_HOST || '127.0.0.1', port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USER || 'root', password: process.env.DB_PASSWORD || '' });
    let created = false;
    let server;
    let output = '';
    try {
        await connection.query(`CREATE DATABASE \`${name}\``);
        created = true;
        const env = { ...process.env, NODE_ENV: 'test', DB_NAME: name, FLIGHT_SEARCH_AIRPORT_TIMEZONES: 'true' };
        const cli = require.resolve('sequelize-cli/lib/sequelize');
        for (const command of ['db:migrate', 'db:seed:all']) {
            const result = spawnSync(process.execPath, [cli, command], { cwd: path.resolve(__dirname, '..'), env, encoding: 'utf8' });
            assert.equal(result.status, 0, `${command} failed: ${result.stdout}\n${result.stderr}`);
        }
        await connection.changeUser({ database: name });
        const [planes] = await connection.query("SELECT id FROM Airplanes WHERE modelNumber = 'airbus340' LIMIT 1");
        const [seats] = await connection.query('SELECT COUNT(*) AS count FROM Seats WHERE airplaneId = ?', [planes[0].id]);
        assert.equal(seats[0].count, 12);
        await connection.query("INSERT INTO Flights (flightNumber, airplaneId, departureAirportId, arrivalAirportId, departureTime, arrivalTime, price, totalSeats, flightType, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(), NOW())", ['SMOKE1', planes[0].id, 'BLR', 'HBX', '2027-01-20 06:00:00', '2027-01-20 07:00:00', 1000, 10, 'domestic']);
        const port = await new Promise((resolve, reject) => {
            const probe = net.createServer();
            probe.on('error', reject);
            probe.listen(0, '127.0.0.1', () => { const port = probe.address().port; probe.close(() => resolve(port)); });
        });
        server = spawn(process.execPath, ['src/index.js'], { cwd: path.resolve(__dirname, '..'), env: { ...env, FLIGHT_PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe'] });
        server.stdout.on('data', chunk => { output += chunk; });
        server.stderr.on('data', chunk => { output += chunk; });
        let info;
        for (let i = 0; i < 100; i++) {
            if (server.exitCode !== null) throw new Error(`App exited with code ${server.exitCode}: ${output}`);
            try { info = await fetch(`http://127.0.0.1:${port}/api/v1/info`); break; } catch { await new Promise(resolve => setTimeout(resolve, 100)); }
        }
        assert.ok(info, `App did not start: ${output}`);
        assert.equal(info.status, 200);
        const response = await fetch(`http://127.0.0.1:${port}/api/v1/flights?trips=BLR-HBX&tripDate=2027-01-20&sort=price_ASC`);
        assert.equal(response.status, 200);
        const body = await response.json();
        assert.equal(body.data.length, 1);
        assert.equal(body.data[0].flightNumber, 'SMOKE1');
        assert.equal(body.data[0].departureAirport.City.name, 'Bengaluru');
        assert.equal(body.data[0].arrivalAirport.City.name, 'Hubballi');
        const base = `http://127.0.0.1:${port}/api/v1/flights`;
        for (const [query, expected] of [
            ['departureAirportId=blr&minPrice=1000&maxPrice=1000', 1],
            ['arrivalAirportId=HBX&maxPrice=999', 0],
            ['departureAirportId=HBX', 0],
            ['minPrice=1001', 0]
        ]) {
            const result = await fetch(base + '?' + query);
            assert.equal(result.status, 200);
            assert.equal((await result.json()).data.length, expected);
        }
        assert.equal((await fetch(base + '?minPrice=2000&maxPrice=1000')).status, 400);
    } finally {
        if (server && server.exitCode === null) {
            const exited = new Promise(resolve => server.once('exit', resolve));
            server.kill();
            await exited;
        }
        if (created) await connection.query(`DROP DATABASE \`${name}\``);
        await connection.end();
    }
});
