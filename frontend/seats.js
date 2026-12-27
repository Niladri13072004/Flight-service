import { $, api, busy, bookingPaths, cabin, esc, icon, icons, money, notify, show } from './ui.js';

function section(layout, map) {
  const { code, start, end, blocks } = layout;
  const unlocked = code === map.cabin;
  const seats = (row) => blocks.map(block => {
    const group = [...block].map(letter => {
      if (!row) return `<span>${letter}</span>`;
      const number = row + letter;
      const available = unlocked && map.available.includes(number);
      const state = !unlocked ? 'Other cabin' : available ? 'Available' :
        map.blocked.includes(number) ? 'Unavailable' : 'Booked';
      const label = cabin[code] + ' ' + number;
      return `<button type="button" class="place" data-seat="${number}" title="${label} · ${state}"
        aria-label="${label} · ${state}" ${available ? 'aria-pressed="false"' : 'disabled'}>
        ${available ? number : unlocked ? '×' : letter}</button>`;
    }).join('');
    return `<div class="bank">${group}</div>`;
  }).join(`<span class="aisle">${row || ''}</span>`);
  let rows = '';
  for (let row = start; row <= end; row++) {
    rows += `<div class="seat-line">${seats(row)}</div>`;
  }
  return `<section class="cabin cabin-${code} ${unlocked ? 'eligible' : 'locked'}" data-section="${code}">
    <h3>${unlocked ? '' : icon('lock-keyhole')}${cabin[code]}${code === 'F' ? ' class' : ''}</h3>
    <div class="facilities"><span title="Exit">${icon('door-open')}</span>
      <span title="Bassinet">${icon('baby')}</span><span title="Toilet">${icon('toilet')}</span>
      <span title="Exit">${icon('door-open')}</span></div>
    <div class="seat-line letters">${seats(0)}</div>${rows}</section>`;
}

export async function selectSeats(selection, flights, total, active) {
  const { ids, draft, key } = selection;
  const maps = await Promise.all(ids.map(id => api('bookings/seat-map/' + id)));
  if (!active()) return;
  const seats = maps.map((map, i) => draft.passengers.map((_, j) => {
    const number = selection.seats?.[i]?.[j];
    return map.available.includes(number) ? number : null;
  }));
  selection.seats = seats;
  let leg = 0;
  let person = 0;
  const save = () => sessionStorage.setItem('selection', JSON.stringify(selection));
  const route = f => esc(f.departureAirportId) + ' → ' + esc(f.arrivalAirportId);
  show(`<div class="seat-page"><div class="seat-grid">
    <aside class="seat-side">
      <a href="${bookingPaths.passengers}">${icon('arrow-left')} Passenger details</a>
      <h1>Select your seat</h1>
      <div class="leg-switch">${flights.map((f, i) => `<button data-leg="${i}">${icon('plane')}${route(f)}</button>`).join('')}</div>
      <div class="card seat-card">
        <div class="seat-info"></div>
        <div class="travellers">${draft.passengers.map((p, i) => `<button data-person="${i}">${icon('user-round')}
          <span>${esc(p.firstName)} ${esc(p.lastName)}</span><b></b></button>`).join('')}</div>
        <div class="seat-key"><span><i></i>Available</span><span><i>×</i>Unavailable</span>
          <span><i>✓</i>Selected</span><span>${icon('baby')}Bassinet</span><span>${icon('door-open')}Exit</span>
          <span>${icon('toilet')}Toilet</span></div>
      </div>
      <div class="seat-total"><b>${money(total)}</b><span aria-live="polite" id="seat-progress"></span></div>
      <button class="primary" id="hold-seats"></button>
      <a class="seat-back outline" href="${bookingPaths.passengers}">${icon('arrow-left')} Back to previous page</a>
    </aside>
    <div class="plane-stage">
      <div class="deck-nav" aria-label="View cabins"></div>
      <div class="deck" tabindex="0" aria-label="Aircraft seating plan"></div>
    </div>
  </div></div>`);
  const deck = $('.deck');
  const submit = $('#hold-seats');
  function jump(code) {
    deck.scrollTop = deck.querySelector('[data-section="' + code + '"]').offsetTop - 12;
  }
  function draw() {
    const map = maps[leg];
    $('.seat-info').innerHTML = `<b>${esc(flights[leg].flightNumber)} · ${cabin[map.cabin]}</b><span>Complimentary</span>`;
    $('.deck-nav').innerHTML = map.cabins.map(({ code }) =>
      `<button data-view="${code}" aria-pressed="${code === map.cabin}">${code === map.cabin ? '' : icon('lock-keyhole')}${cabin[code]}</button>`).join('');
    deck.innerHTML = `<div class="fuselage"><div class="cockpit"></div>${map.cabins.map(c => section(c, map)).join('')}</div>`;
    icons();
    jump(map.cabin);
    update();
  }
  function update() {
    document.querySelectorAll('[data-leg]').forEach((b, i) => b.setAttribute('aria-pressed', i === leg));
    document.querySelectorAll('[data-person]').forEach((b, i) => {
      b.setAttribute('aria-pressed', i === person);
      b.querySelector('b').textContent = seats[leg][i] || (person === i ? 'Choosing' : 'Choose');
    });
    deck.querySelectorAll('.place:enabled').forEach(b => {
      const owner = seats[leg].indexOf(b.dataset.seat);
      b.setAttribute('aria-pressed', owner !== -1);
      b.classList.toggle('other-person', owner !== -1 && owner !== person);
      b.setAttribute('aria-label', b.dataset.seat + (owner < 0 ? ' available' : ' selected by ' + draft.passengers[owner].firstName));
    });
    const all = seats.flat();
    $('#seat-progress').textContent = all.filter(Boolean).length + ' of ' + all.length + ' seats selected';
    submit.disabled = seats[leg].includes(null);
    submit.textContent = all.includes(null) && !submit.disabled ? 'Choose seats on other flight' : 'Reserve for 5 minutes';
    save();
  }
  function changeLeg(index) {
    leg = index;
    person = Math.max(0, seats[leg].indexOf(null));
    draw();
  }
  $('.leg-switch').onclick = e => {
    const button = e.target.closest('[data-leg]');
    if (button) changeLeg(+button.dataset.leg);
  };
  $('.deck-nav').onclick = e => {
    const button = e.target.closest('[data-view]');
    if (button) jump(button.dataset.view);
  };
  $('.travellers').onclick = e => {
    const button = e.target.closest('[data-person]');
    if (!button) return;
    person = +button.dataset.person;
    update();
  };
  deck.onclick = e => {
    const number = e.target.closest('.place:enabled')?.dataset.seat;
    if (!number || !maps[leg].available.includes(number)) return;
    const owner = seats[leg].indexOf(number);
    if (owner !== -1) {
      person = owner;
      seats[leg][owner] = null;
    } else {
      seats[leg][person] = number;
      const next = seats[leg].indexOf(null);
      if (next >= 0) person = next;
    }
    update();
  };
  submit.onclick = () => {
    const missing = seats.findIndex(numbers => numbers.includes(null));
    if (missing >= 0) return changeLeg(missing);
    busy(submit, async () => {
      $('.seat-grid').inert = true;
      try {
        const legs = await api('bookings/checkout', { flightIds: ids, ...draft, seats }, key);
        if (!active()) return;
        sessionStorage.removeItem('selection');
        location.replace('#tickets/' + legs.map(b => b.id).join(','));
      } catch (error) {
        if (!active()) return;
        $('.seat-grid').inert = false;
        notify(error.message);
        if (error.message.includes('seat is unavailable')) window.dispatchEvent(new Event('popstate'));
      }
    });
  };
  changeLeg(0);
}
