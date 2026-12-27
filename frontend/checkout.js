import { selectSeats } from './seats.js';
import {
  $,
  api,
  esc,
  icon,
  icons,
  money,
  city,
  show,
  session,
  busy,
  login,
  go,
  bookingPaths,
  dialog,
  modal,
  notify,
  flightRow,
} from './ui.js';

let timer, stripeLibrary;
const idList = (legs) => legs.map((b) => b.id).join(',');
const reviewSummary = (
  flights,
  count,
  total,
) => `<article class="card rows">${flights.map((f) => flightRow(f, count)).join('')}
    <div class="row"><b>${count} traveller${count > 1 ? 's' : ''} · ${flights.length === 1 ? 'One way' : 'Round trip'}</b><h2>${money(total)}</h2></div>
    ${flights.length === 2 ? '<p>One payment covers both flights. Cancelling this trip cancels both flights.</p>' : ''}</article>`;

function pageContent(title, body) {
  show(`<section class="wrap flow"><h1>${title}</h1>${body}</section>`);
}
async function review(page, active) {
  const selection = JSON.parse(sessionStorage.getItem('selection') || 'null');
  const { ids, people } = selection;
  const draft = selection.userId === session()?.user.id ? selection.draft : null;
  if (page === 'seats' && !draft) return go('passengers');
  const { flights, total } = await api('flights/review?ids=' + ids.join(',') + '&count=' + people.length);
  if (!active()) return;
  if (page === 'seats') return selectSeats(selection, flights, total, active);
  const summary = reviewSummary(flights, people.length, total);
  if (page === 'review') {
    pageContent(
      'Review your flights',
      `${summary}<div class="row"><a href="#results">Change flights</a>
          <a class="primary" href="${bookingPaths.passengers}">Continue to passengers ${icon('arrow-right')}</a></div>`,
    );
    return;
  }
  const field = (name, label, type = 'text', value = '') =>
    `<label>${label}<input name="${name}" type="${type}" required value="${esc(value)}" maxlength="${type === 'email' ? 254 : 80}"></label>`;
  pageContent(
    'Passenger details',
    `<form class="stack" id="passengers">
        ${people
          .map(
            (type, i) => `<article class="card"><h3>Traveller ${i + 1} · ${type}</h3>
        <div class="pair">${field('first' + i, 'First name')}${field('last' + i, 'Last name')}</div></article>`,
          )
          .join('')}
        <article class="card"><h3>Contact details</h3><div class="pair">
        ${field('email', 'Confirmation email', 'email', session().user.email)}${field('phone', 'Phone with country code', 'tel')}</div></article>
        ${summary}
        <div class="row"><a href="${bookingPaths.review}">Back to review</a>
        <button class="primary">Continue to seats</button></div></form>`,
  );
  if (draft) {
    const fields = $('#passengers').elements;
    draft.passengers.forEach((p, i) => {
      fields['first' + i].value = p.firstName;
      fields['last' + i].value = p.lastName;
    });
    fields.email.value = draft.email;
    fields.phone.value = draft.phone;
  }
  $('#passengers').onsubmit = (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    const data = Object.fromEntries(new FormData(form));
    busy(form.querySelector('button'), async () => {
      const passengers = people.map((type, i) => ({
        type,
        firstName: data['first' + i],
        lastName: data['last' + i],
      }));
      const phone = data.phone.replace(/[\s()-]/g, '');
      if (!/^\+?[0-9]{7,15}$/.test(phone)) throw Error('Enter a phone number with 7 to 15 digits.');
      if (passengers.some(p => !p.firstName.trim() || !p.lastName.trim())) throw Error('Enter each passenger name.');
      selection.userId = session().user.id;
      selection.draft = { passengers, phone, email: data.email };
      sessionStorage.setItem('selection', JSON.stringify(selection));
      go('seats');
    });
  };
}

function status(booking) {
  const payment = {
    refund_due: 'Refund queued',
    refund_pending: 'Refund processing',
    refunded: 'Refunded',
    failed: 'Payment failed',
    succeeded: 'Paid',
    pending: 'Awaiting payment',
    cancelled: 'Payment cancelled',
  }[booking.paymentStatus];
  const seats = {
    release_pending: 'Releasing seats',
    reserve_pending: 'Reserving seats',
    released: 'Seats released',
  }[booking.seatState];
  return [payment, seats].filter(Boolean).join(' · ');
}
function ticket(legs, history) {
  const [b] = legs;
  const round = legs.length === 2;
  const total = legs.reduce((sum, leg) => sum + leg.totalCost, 0);
  const held = legs.every(leg => leg.seatState === 'held');
  const expiresAt = legs.map(leg => leg.expiresAt).sort()[0];
  const seatState = legs.find(leg => leg.seatState.endsWith('_pending'))?.seatState || b.seatState;
  const open = b.status !== 'cancelled' && b.status !== 'booked';
  const expired = open && Date.parse(expiresAt) <= Date.now();
  const label = expired
    ? 'Hold expired'
    : b.status === 'booked'
      ? 'Confirmed'
      : b.status === 'cancelled'
        ? 'Cancelled'
        : 'On hold';
  return `<article class="card ticket">
      <div class="row"><h3>${round ? 'Round trip' : 'Booking'} #${b.id}</h3><b class="state ${b.status}">${label}</b></div>
      ${legs.map(leg => {
        const numbers = leg.journey?.seats?.[leg.journey.flightIds.indexOf(leg.flightId)];
        return flightRow(leg.flight) + (numbers ? '<p>Seats: ' + numbers.map(esc).join(', ') + '</p>' : '');
      }).join('')}
      <div class="row"><div><strong>${money(total)}</strong> · ${b.noOfSeats} seat${b.noOfSeats > 1 ? 's' : ''}
         <small>${status({ ...b, seatState })}</small></div>
      <div class="actions">
      ${history ? `<a href="#tickets/${idList(legs)}">Details</a>` : ''}
      ${b.status === 'booked' ? `<button class="outline" data-ticket="${b.id}">${icon('download')} Ticket</button>` : ''}
      ${b.invoiceUrl ? `<button class="outline" data-invoice="${b.id}">${icon('download')} Invoice</button>` : b.invoiceStatus === 'pending' ? 'Preparing invoice' : ''}
      ${b.status !== 'cancelled' ? `<button class="cancel" data-cancel="${b.id}">${round ? 'Cancel trip' : 'Cancel ticket'}</button>` : ''}
      ${open && !expired && held ? `<a class="primary" href="#pay/${b.id}">Pay ${money(total)}</a>` : ''}
      </div></div>
      ${!history && b.journey ? `<p>${b.journey.passengers.map((p) => esc(p.firstName + ' ' + p.lastName)).join(', ')} · ${esc(b.journey.email)}</p>` : ''}
      ${open && !expired ? `<p data-expiry="${expiresAt}"></p>` : ''}
    </article>`;
}
function clock() {
  clearInterval(timer);
  const tick = () => {
    const nodes = document.querySelectorAll('[data-expiry]');
    if (!nodes.length) clearInterval(timer);
    for (const node of nodes) {
      const seconds = Math.ceil((Date.parse(node.dataset.expiry) - Date.now()) / 1000);
      if (seconds <= 0) {
        clearInterval(timer);
        go('trips');
        return;
      }
      node.textContent =
        'Time left to pay · ' + Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
    }
  };
  timer = setInterval(tick, 1000);
  tick();
}

async function trips(page, active) {
  const history = page === 'trips';
  const ids = page.split('/')[1]?.split(',').map(Number);
  const legs = history ? await api('bookings') : await Promise.all(ids.map((id) => api('bookings/' + id)));
  if (!active()) return;
  const groups = new Map();
  for (const leg of legs) {
    const key = leg.journey?.id || leg.id;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(leg);
  }
  const items = [...groups.values()]
    .map((group) => {
      group.sort((a, b) => a.id - b.id);
      if (group[0].journey?.bookingIds) return `<div class="group">${ticket(group, history)}</div>`;
      return `<div class="stack group">${group.map(b => ticket([b], history)).join('')}</div>`;
    })
    .join('');
  pageContent(
    history ? 'My trips' : legs.every((b) => b.status === 'booked') ? 'Booking confirmed' : 'Your tickets',
    `<div class="row"><a href="${history ? '#home' : '#trips'}">${history ? 'Find flights' : 'All trips'}</a>
        <button id="refresh">${icon('refresh-cw')} Refresh status</button></div>
        ${items || '<article class="card empty">Your bookings will appear here.</article>'}`,
  );
  clock();
  $('#refresh').onclick = () => go(page);
  document.querySelectorAll('[data-cancel]').forEach(
    (button) =>
      (button.onclick = () => {
        const leg = legs.find((b) => b.id === +button.dataset.cancel);
        const round = Boolean(leg.journey?.bookingIds);
        const total = round ? leg.journey.total : leg.totalCost;
        dialog(
          (round ? 'Cancel round trip #' : 'Cancel ticket #') + leg.id + '?',
          `<p>This releases the seats for ${round ? 'both flights' : 'this flight'}. ${leg.status === 'booked' ? money(total) + ' will be requested as a refund.' : 'Any late payment will be refunded.'}</p>
            <button class="primary" id="confirm">Confirm cancellation</button>`,
        );
        $('#confirm').onclick = (e) =>
          busy(e.currentTarget, async () => {
            modal.close();
            await api('bookings/' + leg.id + '/cancel', {});
            if (active()) go(page);
          });
      }),
  );
  document.querySelectorAll('[data-ticket]').forEach(button => {
    button.onclick = () => busy(button, async () => {
      const file = await api('bookings/' + button.dataset.ticket + '/ticket', undefined, undefined, true);
      const link = document.createElement('a');
      link.href = URL.createObjectURL(file);
      link.download = 'flight-ticket-' + button.dataset.ticket + '.pdf';
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 30000);
    });
  });
  document.querySelectorAll('[data-invoice]').forEach(
    (button) =>
      (button.onclick = () =>
        busy(button, async () => {
          const id = button.dataset.invoice;
          const file = await api('bookings/' + id + '/invoice', undefined, undefined, true);
          const link = document.createElement('a');
          link.href = URL.createObjectURL(file);
          link.download = 'ticket-' + id + '.pdf';
          link.click();
          setTimeout(() => URL.revokeObjectURL(link.href), 30000);
        })),
  );
}

function stripeReady() {
  if (!stripeLibrary)
    stripeLibrary = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'https://js.stripe.com/v3/';
      script.onload = resolve;
      script.onerror = () => {
        stripeLibrary = null;
        reject(Error('Could not load Stripe. Check your connection.'));
      };
      document.head.append(script);
    });
  return stripeLibrary;
}
function finishPayment(id) {
  clearInterval(timer);
  history.replaceState(null, '', '/flights#complete/' + id);
  window.dispatchEvent(new Event('popstate'));
}

async function complete(id, active) {
  pageContent('Confirming payment', '<article class="card stack"><p id="progress" role="status">Checking your booking…</p><a href="#trips">My trips</a></article>');
  let delay = 2000;
  while (active()) {
    try {
      const booking = await api('bookings/' + id);
      if (!active()) return;
      const ids = booking.journey?.bookingIds || [id];
      if (booking.status === 'cancelled' || ['failed', 'cancelled', 'refunded', 'refund_due', 'refund_pending'].includes(booking.paymentStatus))
        return go('trips');
      if (booking.status === 'booked' && booking.paymentStatus === 'succeeded') {
        $('main h1').textContent = 'Booking confirmed';
        $('#progress').textContent = 'Preparing your invoice. Your airport walkthrough will open automatically.';
        // A round trip has one invoice on the first booking.
        if (booking.invoiceStatus === 'ready') {
          for (const other of ids.slice(1)) {
            const leg = await api('bookings/' + other);
            if (!active()) return;
            if (leg.status !== 'booked' || leg.paymentStatus !== 'succeeded') return go('trips');
          }
          history.replaceState(null, '', '/flights#trips');
          return location.assign("/flights/LET'S_GO");
        }
      }
    } catch (error) {
      if (!active() || !session()) return;
      $('#progress').textContent = error.message + ' Checking again shortly.';
    }
    await new Promise(resolve => setTimeout(resolve, delay));
    delay = Math.min(delay * 2, 30000);
  }
}

async function payment(id, active) {
  const selected = await api('bookings/' + id);
  const ids = selected.journey?.bookingIds || [id];
  const legs = await Promise.all(ids.map(legId => legId === id ? selected : api('bookings/' + legId)));
  const [b] = legs;
  const total = legs.reduce((sum, leg) => sum + leg.totalCost, 0);
  const expiresAt = legs.map(leg => leg.expiresAt).sort()[0];
  if (!active()) return;
  if (legs.every(leg => leg.status === 'booked')) return finishPayment(b.id);
  if (legs.some(leg => leg.status === 'booked' || leg.status === 'cancelled' || leg.seatState !== 'held') ||
      Date.parse(expiresAt) <= Date.now())
    return go('trips');
  pageContent(
    'Payment',
    `<article class="card stack">
        ${legs.map(leg => flightRow(leg.flight)).join('')}<div class="row"><strong>${legs.length === 2 ? 'Round trip · ' : ''}${money(total)} · Stripe sandbox</strong>
        <span data-expiry="${expiresAt}"></span></div>
        <div id="card">Loading secure card entry…</div>
        <p id="feedback" role="status"></p>
        <div class="row"><a href="#trips">Back to trips</a><button id="pay" class="primary" disabled>Pay ${money(total)}</button></div>
        </article>`,
  );
  clock();
  const [config] = await Promise.all([api('bookings/payment-config'), stripeReady()]);
  if (!active()) return;
  const intent = await api(
    'bookings/payments',
    { bookingId: b.id, totalCost: total },
    'wayfare-' + b.userId + '-' + b.id,
  );
  if (!active()) return;
  if (intent.status === 'booked') return finishPayment(b.id);
  const stripe = window.Stripe(config.publishableKey, intent.stripeAccountId ? { stripeAccount: intent.stripeAccountId } : {});
  const card = stripe.elements().create('card', { hidePostalCode: true });
  $('#card').textContent = '';
  card.mount('#card');
  let cardComplete = false;
  card.on('change', event => {
    cardComplete = event.complete;
    if (!active()) return;
    $('#pay').disabled = !cardComplete;
    $('#feedback').textContent = event.error?.message || '';
  });
  $('#pay').onclick = async (e) => {
    const button = e.currentTarget;
    button.disabled = true;
    $('#feedback').textContent = 'Processing payment…';
    try {
      const result = await stripe.confirmCardPayment(intent.clientSecret, { payment_method: { card } });
      if (!active()) return;
      if (result.error) {
        $('#feedback').textContent = result.error.message;
        button.disabled = !cardComplete;
        return;
      }
      return finishPayment(b.id);
    } catch (error) {
      if (active()) {
        $('#feedback').textContent = error.message + ' Check My trips before retrying.';
        button.disabled = !cardComplete;
      }
    }
  };
}
export async function checkout(page, active) {
  clearInterval(timer);
  if (bookingPaths[page] && !sessionStorage.getItem('selection')) return go('results');
  if (page === 'review') return review(page, active);
  if (!session()) {
    pageContent('Sign in to continue', '<button class="primary" id="signin">Sign in</button>');
    $('#signin').onclick = () => login();
    return login();
  }
  if (page === 'passengers' || page === 'seats') return review(page, active);
  if (/^complete\/\d+$/.test(page)) return complete(Number(page.split('/')[1]), active);
  if (/^pay\/\d+$/.test(page)) return payment(Number(page.split('/')[1]), active);
  if (page === 'trips' || /^tickets\/\d+(,\d+)?$/.test(page)) return trips(page, active);
  go('home');
}
