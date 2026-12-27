const test = require('node:test');
const assert = require('node:assert/strict');

const query = 'trips=CCU-DXB&tripDate=2027-01-27&tripType=O&paxType=A-1_C-0_I-0&cabinClass=E&intl=true';
const countries = { CCU: 'IN', DXB: 'AE', DEL: 'IN' };
const airport = (code) => countries[code] && { countryCode: countries[code] };

test('flight links round-trip through the same parameters as the flight API', async () => {
  const { resultsPath, readSearch, searchParams } = await import('../frontend/flight-search.mjs');
  const oneWay = readSearch(query, airport);
  assert.equal(resultsPath, '/api/v1/flights');
  assert.equal(searchParams(oneWay, airport).toString(), query);
  assert.equal(searchParams({ ...oneWay, to: 'DEL' }, airport).get('intl'), 'false');
  assert.equal(searchParams(readSearch(query.split('&intl')[0], airport), airport).toString(), query);
  const round = { ...oneWay, people: [2, 1, 0], cabin: 'B', round: true, back: '2027-02-01' };
  const params = searchParams(round, airport);
  assert.equal(params.get('tripType'), 'R');
  assert.equal(params.get('returnDate'), round.back);
  assert.equal(params.get('paxType'), 'A-2_C-1_I-0');
  assert.deepEqual(readSearch(params.toString(), airport), round);
  for (const invalid of ['CCU-XYZ', 'CCU-CCU', 'CCU-DXB"']) {
    assert.throws(() => readSearch(query.replace('CCU-DXB', invalid), airport));
  }
  assert.throws(() => readSearch(query.replace('A-1', 'A-0'), airport));
  assert.throws(() => readSearch(query.replace('A-1_C-0', 'A-9_C-1'), airport));
  assert.throws(() => readSearch(query.replace('01-27', '02-31'), airport));
  assert.throws(() => readSearch(query.replace('Type=O', 'Type=R'), airport));
  params.set('returnDate', '2027-01-01');
  assert.throws(() => readSearch(params, airport));
});
