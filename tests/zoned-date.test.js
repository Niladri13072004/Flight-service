const test = require('node:test');
const assert = require('node:assert/strict');
const { localTime, zonedDay } = require('../src/utils/helpers/zoned-date');

test('converts airport local times and handles a daylight-saving transition', () => {
    assert.equal(localTime('2027-01-20', 'Asia/Dubai', '09:45').toISOString(), '2027-01-20T05:45:00.000Z');
    assert.equal(localTime('2027-01-20', 'America/New_York', '07:15').toISOString(), '2027-01-20T12:15:00.000Z');
    const [start, end] = zonedDay('2027-03-14', 'America/New_York');
    assert.equal(end - start, 23 * 60 * 60 * 1000);
});
