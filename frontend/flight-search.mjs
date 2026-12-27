export const resultsPath = '/api/v1/flights';

export function searchParams({ from, to, depart, round, back, people, cabin }, airport) {
  const params = new URLSearchParams({
    trips: from + '-' + to,
    tripDate: depart,
    tripType: round ? 'R' : 'O',
    paxType: `A-${people[0]}_C-${people[1]}_I-${people[2]}`,
    cabinClass: cabin,
  });
  if (round) params.set('returnDate', back);
  const origin = airport(from)?.countryCode;
  const destination = airport(to)?.countryCode;
  if (origin && destination) params.set('intl', String(origin !== destination));
  return params;
}

function validDate(day) {
  return /^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(Date.parse(day)) &&
    new Date(day).toISOString().slice(0, 10) === day;
}

export function readSearch(query, airport) {
  const params = new URLSearchParams(query);
  const route = /^([A-Z]{3})-([A-Z]{3})$/.exec(params.get('trips'));
  const pax = /^A-([1-9])_C-(\d)_I-(\d)$/.exec(params.get('paxType'));
  const cabin = params.get('cabinClass');
  const type = params.get('tripType');
  const depart = params.get('tripDate');
  const back = params.get('returnDate');
  if (!route || route[1] === route[2] || !airport(route[1]) || !airport(route[2]) ||
      !pax || !['E', 'B', 'W', 'F'].includes(cabin) || !['O', 'R'].includes(type) ||
      !validDate(depart) || (type === 'R' ? !validDate(back) || back < depart : back !== null)) {
    throw Error('Check the route, dates, travellers and cabin in this flight search.');
  }
  const people = pax.slice(1).map(Number);
  if (people.reduce((a, b) => a + b) > 9) throw Error('Select up to 9 travellers.');
  return { from: route[1], to: route[2], depart, back, round: type === 'R', people, cabin };
}
