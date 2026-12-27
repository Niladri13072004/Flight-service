import {
  $,
  airport,
  modal,
  api,
  esc,
  icon,
  icons,
  money,
  catalog,
  city,
  cabin,
  today,
  shift,
  dateText,
  show,
  dialog,
  go,
  bookingPaths,
  flightRow,
  updateAccount,
} from './ui.js';
import { resultsPath, searchParams, readSearch } from './flight-search.mjs';
import { checkout } from './checkout.js';

const defaults = {
  from: 'DEL',
  to: 'BOM',
  depart: shift(today, 14),
  back: shift(today, 21),
  round: true,
  people: [1, 0, 0],
  cabin: 'E',
};
const search = JSON.parse(sessionStorage.getItem('search') || 'null') || defaults;
const count = () => search.people.reduce((a, b) => a + b, 0);
const save = () => sessionStorage.setItem('search', JSON.stringify(search));
const types = ['Adult', 'Child', 'Infant'];
function picker(name, symbol, options, current) {
  return `<label class="picker">${icon(symbol)}<select aria-label="${name}" id="${name}">${Object.entries(
    options,
  )
    .map(([key, label]) => `<option value="${key}" ${key === current ? 'selected' : ''}>${label}</option>`)
    .join('')}</select>${icon('chevron-down')}</label>`;
}
function searchForm() {
  const place = (key, label, symbol) => `<button type="button" id="${key}" class="field">${icon(symbol)}
        <span><small>${label}</small><b>${city(search[key])} <em>${esc(search[key])}</em></b></span></button>`;
  const date = (
    key,
    label,
  ) => `<label class="field date">${icon('calendar-days')}<span><small>${label}</small><b>${dateText(search[key])}</b></span>
        <input type="date" id="${key}" aria-label="${label}" value="${search[key]}" min="${key === 'back' ? search.depart : today}" required></label>`;
  return `<form id="search" class="card wrap" autocomplete="off">
      <div class="choices">
        ${picker('trip', 'arrow-right-left', { R: 'Round trip', O: 'One way' }, search.round ? 'R' : 'O')}
        <button type="button" id="people">${icon('user-round')}${count()} traveller${count() > 1 ? 's' : ''}${icon('chevron-down')}</button>
        ${picker('cabin', 'armchair', cabin, search.cabin)}
      </div>
      <div class="fields">
        <div class="places">${place('from', 'From', 'plane-takeoff')}
        <button id="swap" type="button" class="circle" aria-label="Swap airports">${icon('arrow-left-right')}</button>
        ${place('to', 'To', 'plane-landing')}</div>
        <div class="dates">${date('depart', 'Departure')}${search.round ? date('back', 'Return') : ''}</div>
        <button class="primary">${icon('search')}Search flights</button>
      </div>
    </form>`;
}
function pickAirport(key) {
  dialog(
    key === 'from' ? 'Flying from' : 'Flying to',
    `<input id="query" aria-label="Find an airport" placeholder="City, airport or code" autocomplete="off"><div id="options"></div>`,
  );
  const input = $('#query');
  function suggest() {
    const query = input.value.trim().toLowerCase();
    const matches = catalog.airports.filter((a) =>
      [a.name, a.code, a.City?.name].some((s) => s?.toLowerCase().includes(query)),
    );
    $('#options').innerHTML =
      matches
        .map(
          (a) =>
            `<button data-code="${esc(a.code)}"><span>${city(a.code)}<small>${esc(a.name)}</small></span>${esc(a.code)}</button>`,
        )
        .join('') || '<p>No matching airport</p>';
  }
  suggest();
  input.focus();
  input.oninput = suggest;
  input.onkeydown = (e) => {
    if (e.key === 'Enter') $('#options button')?.click();
  };
  $('#options').onclick = (e) => {
    const code = e.target.closest('button')?.dataset.code;
    if (!code) return;
    const other = key === 'from' ? 'to' : 'from';
    if (code === search[other]) search[other] = search[key];
    search[key] = code;
    modal.close();
    refreshForm();
  };
}
function pickPeople() {
  const values = search.people.slice();
  dialog(
    'Travellers',
    types
      .map(
        (label, i) => `<div class="row counter"><b>${label === 'Child' ? 'Children' : label + 's'}</b>
      <button data-i="${i}" data-n="-1" class="circle" aria-label="Remove ${label}">−</button>
      <span>${values[i]}</span><button data-i="${i}" data-n="1" class="circle" aria-label="Add ${label}">+</button></div>`,
      )
      .join('') +
      '<p>Each traveller has a seat at the listed fare.</p><button class="primary" id="done">Done</button>',
  );
  modal.querySelectorAll('[data-i]').forEach(
    (b) =>
      (b.onclick = () => {
        const i = Number(b.dataset.i),
          n = Number(b.dataset.n);
        if (values[i] + n < (i === 0 ? 1 : 0) || values.reduce((a, b) => a + b) + n > 9) return;
        values[i] += n;
        b.parentElement.querySelector('span').textContent = values[i];
      }),
  );
  $('#done').onclick = () => {
    search.people = values;
    modal.close();
    refreshForm();
  };
}
function runSearch() {
  save();
  const url = resultsPath + '?' + searchParams(search, airport);
  if (location.pathname + location.search + location.hash !== url) history.pushState(null, '', url);
  route();
}
function refreshForm() {
  if ($('#list')) return runSearch();
  save();
  $('#search').outerHTML = searchForm();
  bindForm();
  if ($('#deals')) deals();
  icons();
}
function bindForm() {
  $('#trip').onchange = (e) => {
    search.round = e.target.value === 'R';
    refreshForm();
  };
  $('#cabin').onchange = (e) => {
    search.cabin = e.target.value;
    refreshForm();
  };
  $('#people').onclick = pickPeople;
  for (const key of ['from', 'to']) $('#' + key).onclick = () => pickAirport(key);
  $('#swap').onclick = () => {
    [search.from, search.to] = [search.to, search.from];
    refreshForm();
  };
  for (const key of ['depart', 'back']) {
    const field = $('#' + key);
    if (field)
      field.onchange = () => {
        if (field.value && field.validity.valid) {
          search[key] = field.value;
          if (search.back < search.depart) search.back = shift(search.depart, 7);
        }
        refreshForm();
      };
  }
  $('#search').onsubmit = (e) => {
    e.preventDefault();
    runSearch();
  };
}
function deals() {
  const art = ['CDG', 'DXB', 'BOM', 'LHR'];
  const offers = catalog.routes.filter((r) => r.from === search.from);
  offers.sort(
    (a, b) => (art.includes(a.to) ? art.indexOf(a.to) : 4) - (art.includes(b.to) ? art.indexOf(b.to) : 4),
  );
  $('#deals').innerHTML = offers.length
    ? `<div class="row"><h2>Popular flights from ${city(search.from)}</h2>
       <div class="arrows"><button aria-label="Previous destinations" class="circle" id="prev">${icon('arrow-left')}</button><button class="circle" aria-label="Next destinations" id="next">${icon('arrow-right')}</button></div></div>
       <div class="cards">${offers
         .map(
           (r) => `<button class="offer" data-to="${esc(r.to)}">
          <span class="picture photo${art.indexOf(r.to)}"></span>
          <span class="caption"><strong>${city(r.to)}</strong><small>From ${money(r.price)} · One way</small></span>
          ${icon('arrow-up-right')}</button>`,
         )
         .join('')}</div>`
    : '';
  if (!offers.length) return;
  const cards = $('.cards');
  for (const [id, n] of [
    ['prev', -1],
    ['next', 1],
  ]) {
    $('#' + id).onclick = () => {
      const step = cards.firstElementChild.offsetWidth + 20;
      let left = cards.scrollLeft + n * step;
      if (left < -2) left = cards.scrollWidth;
      if (left > cards.scrollWidth - cards.clientWidth + step - 2) left = 0;
      cards.scrollTo({ left, behavior: 'smooth' });
    };
  }
  cards.onclick = (e) => {
    const to = e.target.closest('button')?.dataset.to;
    if (!to) return;
    const route = offers.find((r) => r.to === to);
    Object.assign(search, { to, round: false, cabin: 'E', people: [1, 0, 0] });
    if (route.departureTime) search.depart = route.departureTime.slice(0, 10);
    runSearch();
  };
}
function home() {
  show(`<section class="hero"><div class="wrap"><h1>Where to next?</h1><p>Find flights across India and around the world.</p></div></section>
        <section class="landing">${searchForm()}<div class="wrap" id="deals"></div></section>`);
  bindForm();
  deals();
  icons();
}
async function results(version) {
  const q = structuredClone(search),
    total = count();
  show(
    `<div class="compact">${searchForm()}</div><section id="list" class="wrap" aria-live="polite"><div class="loading">${icon('plane')}Finding flights…</div></section>`,
  );
  bindForm();
  const params = searchParams(q, airport);
  params.set('sort', 'departureTime_ASC');
  let data;
  try {
    data = await api('flights?' + params);
  } catch (error) {
    if (version !== current) return;
    $('#list').innerHTML = `<div class="empty" role="alert"><h3>${esc(error.message)}</h3><button class="outline" id="retry">Try again</button></div>`;
    $('#retry').onclick = route;
    return;
  }
  if (version !== current) return;
  let selected,
    cheapest = false;
  function list() {
    const date = selected ? q.back : q.depart;
    const flights = (selected ? data.returnFlights : q.round ? data.outboundFlights : data).filter(
      (f) =>
        f.airlineId &&
        Date.parse(f.departureTime) > Math.max(Date.now(), selected ? Date.parse(selected.arrivalTime) : 0),
    );
    if (cheapest) flights.sort((a, b) => a.price - b.price);
    const strip = Array.from({ length: 7 }, (_, i) => shift(date, i - 3));
    const heading = selected ? city(q.to) + ' to ' + city(q.from) : city(q.from) + ' to ' + city(q.to);
    $('#list').innerHTML =
      `${selected ? `<article class="card">${flightRow(selected, total, '<button id="change">Change</button>')}</article>` : ''}
          <div class="days">${strip.map((d) => `<button data-day="${d}" class="${d === date ? 'chosen' : ''}" ${d < (selected ? q.depart : today) ? 'disabled' : ''}>${dateText(d)}</button>`).join('')}</div>
          <div class="row"><h2>${heading}</h2><button id="sort">${icon('arrow-up-down')} ${cheapest ? 'Lowest price' : 'Departure time'}</button></div>
          <p>${q.round ? (selected ? 'Round trip · Return' : 'Round trip · Outbound') : 'One way'} · ${dateText(date)} · ${cabin[q.cabin]} · Total for ${total} traveller${total > 1 ? 's' : ''}</p>
          <div class="card rows">${
            flights
              .map((f) =>
                flightRow(f, total, `<button data-flight="${f.id}" class="outline">Select</button>`),
              )
              .join('') ||
            `<div class="empty"><h3>No flights available from ${heading}</h3><p>Try another route, date or cabin.</p>${selected ? '<button class="outline" id="one">Continue one way</button>' : ''}</div>`
          }</div>`;
    icons();
    const proceed = (ids) => {
      const people = q.people.flatMap((n, i) => Array(n).fill(types[i]));
      sessionStorage.setItem('selection', JSON.stringify({ ids, people, key: crypto.randomUUID() }));
      go('review');
    };
    $('#list').onclick = (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.id === 'sort') {
        cheapest = !cheapest;
        list();
      }
      if (b.id === 'change') {
        selected = null;
        list();
      }
      if (b.id === 'one') proceed([selected.id]);
      if (b.dataset.day) {
        Object.assign(search, q, { [selected ? 'back' : 'depart']: b.dataset.day });
        if (search.back < search.depart) search.back = shift(search.depart, 7);
        runSearch();
      }
      if (b.dataset.flight) {
        const f = flights.find((row) => row.id === +b.dataset.flight);
        if (selected) proceed([selected.id, f.id]);
        else if (!q.round) proceed([f.id]);
        else {
          selected = f;
          list();
          window.scrollTo(0, 0);
        }
      }
    };
  }
  list();
}
let current = 0;
async function route() {
  const version = ++current;
  const bookingPage = Object.keys(bookingPaths).find((key) => bookingPaths[key] === location.pathname);
  const paymentId = location.pathname === '/payment/' ? new URLSearchParams(location.search).get('bookingId') : null;
  const page = location.hash.slice(1) || (paymentId && /^[1-9]\d*$/.test(paymentId) ? 'pay/' + paymentId : null) || bookingPage || (location.pathname === resultsPath ? 'results' : 'home');
  modal.close();
  window.scrollTo(0, 0);
  $('#trips').classList.toggle('active', page === 'trips');
  $('#flights').classList.toggle('active', page !== 'trips');
  try {
    if (!catalog.airports.length) Object.assign(catalog, await api('flights/discover'));
    if (version !== current) return;
    if (page === 'home') {
      history.replaceState(null, '', '/flights');
      home();
    } else if (page === 'results') {
      if (location.pathname === resultsPath) {
        const params = readSearch(location.search, airport);
        params.back ??= search.back >= params.depart ? search.back : shift(params.depart, 7);
        Object.assign(search, params);
        save();
      }
      // Normalize legacy #results links and the Change flights link from review.
      history.replaceState(null, '', resultsPath + '?' + searchParams(search, airport));
      await results(version);
    } else {
      if (bookingPaths[page] && !bookingPage) history.replaceState(null, '', bookingPaths[page]);
      if (/^pay\/\d+$/.test(page) && location.pathname !== '/payment/') history.replaceState(null, '', '/payment/?bookingId=' + page.split('/')[1]);
      await checkout(page, () => version === current);
    }
  } catch (err) {
    if (version !== current) return;
    show(
      `<div class="wrap empty"><h2>${esc(err.message)}</h2><button class="outline" id="retry">Try again</button> <a href="#home">Return to search</a></div>`,
    );
    $('#retry').onclick = route;
  }
}
window.addEventListener('popstate', route);
window.addEventListener('DOMContentLoaded', () => {
  updateAccount();
  route();
});

window.addEventListener('pageshow', (event) => { if (event.persisted) location.reload(); });
