export const $ = (selector) => document.querySelector(selector);
export const main = $('#main'),
  modal = $('#modal');
export const icon = (name) => `<i data-lucide="${name}"></i>`;
export const icons = () => window.lucide.createIcons();
export const esc = (value) =>
  String(value ?? '').replace(
    /[<>&"']/g,
    (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&#39;' })[c],
  );
export const money = (value) => '₹' + Number(value).toLocaleString('en-IN');
export const dateText = (date) =>
  new Date(date + 'T12:00:00').toLocaleDateString('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  });
export function shift(day, n) {
  return new Date(Date.parse(day + 'T12:00:00Z') + n * 86400000).toISOString().slice(0, 10);
}
export const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Kolkata' });
export const catalog = { airports: [], routes: [], sellers: [] };
export const airport = (code) => catalog.airports.find((a) => a.code === code);
export const city = (code) => esc(airport(code)?.City?.name || code);
export const session = () => JSON.parse(sessionStorage.getItem('account') || 'null');
export const cabin = { E: 'Economy', W: 'Premium economy', B: 'Business', F: 'First' };
let toast;
export function notify(message) {
  const node = $('#notice');
  node.textContent = message;
  node.hidden = false;
  clearTimeout(toast);
  toast = setTimeout(() => (node.hidden = true), 6000);
}
export function show(html) {
  main.innerHTML = html;
  icons();
}
export const bookingPaths = {
  seats: '/flights/booking/checkout/seats',
  review: '/flights/booking/review/',
  passengers: '/flights/booking/passenger-details/',
};
export function go(page) {
  if (bookingPaths[page]) {
    history.pushState(null, '', bookingPaths[page]);
    window.dispatchEvent(new Event('popstate'));
    return;
  }
  if (location.hash === '#' + page) window.dispatchEvent(new Event('popstate'));
  else location.hash = page;
}
export function dialog(title, body) {
  modal.innerHTML = `<div class="row"><h2>${title}</h2><button class="circle" id="close" aria-label="Close">${icon('x')}</button></div>${body}`;
  $('#close').onclick = () => modal.close();
  icons();
  modal.showModal();
}
export function busy(button, task) {
  button.disabled = true;
  return Promise.resolve()
    .then(task)
    .catch((err) => notify(err.message))
    .finally(() => (button.disabled = false));
}
export async function api(path, body, key, pdf = false) {
  const headers = { Accept: pdf ? 'application/pdf' : 'application/json' };
  if (session()) headers.Authorization = 'Bearer ' + session().token;
  if (key) headers['x-idempotency-key'] = key;
  if (body) headers['Content-Type'] = 'application/json';
  const response = await fetch('/api/v1/' + path, {
    method: body ? 'POST' : 'GET',
    headers,
    body: JSON.stringify(body),
  });
  if (response.status === 429)
    throw Error(
      'Too many requests. Try again in ' + (response.headers.get('Retry-After') || 120) + ' seconds.',
    );
  if (pdf && response.ok) return response.blob();
  const result = await response.json().catch(() => ({}));
  if (response.status === 401 && !path.startsWith('auth/')) {
    sessionStorage.removeItem('account');
    updateAccount();
    login();
  }
  if (!response.ok) throw Error(result.message || 'Service unavailable. Try again shortly.');
  return result.data;
}
export function updateAccount() {
  const user = session()?.user;
  $('#account').innerHTML = icon('circle-user-round') + (user ? 'Account' : 'Sign in');
  $('#account').onclick = () => {
    if (!user) return login();
    dialog('Your account', `<p>${esc(user.email)}</p><button class="primary" id="logout">Sign out</button>`);
    $('#logout').onclick = () => {
      sessionStorage.removeItem('account');
      sessionStorage.removeItem('selection');
      modal.close();
      updateAccount();
      go('home');
    };
  };
  icons();
}
export function login(register = false) {
  const action = register ? 'Create account' : 'Sign in';
  dialog(
    action,
    `<form id="auth" class="stack">
      <label>Email address<input name="email" type="email" autocomplete="email" required></label>
      <label>Password<input name="password" type="password" minlength="8" autocomplete="${register ? 'new' : 'current'}-password" required></label>
      <div role="alert" class="error"></div>
      <button class="primary">${action}</button>
      <button type="button" class="outline" id="google-signin">Continue with Google</button>
      <button type="button" id="toggle">${register ? 'Already registered? Sign in' : 'New to SkyRoute? Create an account'}</button>
    </form>`,
  );
  $('#toggle').onclick = () => login(!register);
  $('#google-signin').onclick = async (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    try {
      const [{ auth, provider }, { signInWithPopup, signOut }] = await Promise.all([
        import('/firebase-config.js'), import('https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js')
      ]);
      const result = await signInWithPopup(auth, provider);
      try {
        const credentials = await api('auth/google', { idToken: await result.user.getIdToken() });
        sessionStorage.setItem('account', JSON.stringify(credentials));
        modal.close();
        updateAccount();
        if ([bookingPaths.passengers, bookingPaths.seats, '/payment/'].includes(location.pathname) || !['#home', '', '#results'].includes(location.hash)) {
          window.dispatchEvent(new Event('popstate'));
        }
      } finally { await signOut(auth); }
    } catch (error) {
      const message = error.code === 'auth/unauthorized-domain'
        ? 'This site is not authorized in Firebase. Add its hostname in Authentication settings.'
        : error.code === 'auth/popup-closed-by-user' ? 'The Google sign-in window was closed.'
        : error.message || 'Google sign-in failed.';
      const feedback = document.querySelector('#auth .error');
      if (feedback) feedback.textContent = message;
    } finally { button.disabled = false; }
  };
  $('#auth').onsubmit = (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    busy(form.querySelector('.primary'), async () => {
      try {
        const body = Object.fromEntries(new FormData(form));
        if (register) await api('auth/signup', body);
        const credentials = await api('auth/login', body);
        sessionStorage.setItem('account', JSON.stringify(credentials));
        modal.close();
        updateAccount();
        if ([bookingPaths.passengers, bookingPaths.seats, '/payment/'].includes(location.pathname) || !['#home', '', '#results'].includes(location.hash)) {
          window.dispatchEvent(new Event('popstate'));
        }
      } catch (error) {
        form.querySelector('.error').textContent = error.message;
      }
    });
  };
  $('#auth input').focus();
}
export function flightRow(f, count = 1, button = '') {
  if (!f) return '';
  const from = f.departureAirportId,
    to = f.arrivalAirportId;
  const start = new Date(f.departureTime),
    end = new Date(f.arrivalTime);
  const time = (d, code) =>
    d.toLocaleTimeString('en-GB', {
      hour: '2-digit',
      minute: '2-digit',
      timeZone: airport(code)?.timeZone || 'UTC',
    });
  const day = (d, code) =>
    d.toLocaleDateString('en-GB', {
      day: 'numeric',
      month: 'short',
      timeZone: airport(code)?.timeZone || 'UTC',
    });
  const duration = Math.round((end - start) / 60000);
  const seller = catalog.sellers.find((s) => s.id === f.airlineId);
  return `<div class="flight">
        <div><strong>${esc(f.flightNumber)}</strong><small>${esc(seller?.name || f.modelNumber || '')}</small></div>
        <div><strong>${time(start, from)}</strong><small>${esc(from)} · ${day(start, from)}</small></div>
        <div class="duration">${Math.floor(duration / 60)}h ${duration % 60}m<hr></div>
        <div><strong>${time(end, to)}</strong><small>${esc(to)} · ${day(end, to)}</small></div>
        ${f.price ? `<div><strong>${money(f.price * count)}</strong><small>${cabin[f.cabinClass] || 'Standard'}</small></div>` : ''}
        ${button}
    </div>`;
}
