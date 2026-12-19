async function initPi() {
  if (!window.Pi) throw new Error('Open this app in Pi Browser.');
  await Promise.resolve(window.Pi.init({ version: '2.0' }));
}

async function signInWithPi() {
  await initPi();
  const auth = await window.Pi.authenticate(['username', 'payments'], onIncompletePaymentFound);
  const res = await fetch('/api/auth/pi', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ accessToken: auth.accessToken }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Pi sign-in failed');
  localStorage.setItem('pi_session', data.sessionToken);
  return data.user;
}

function sessionHeaders() {
  const token = localStorage.getItem('pi_session');
  return token ? { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' } : { 'Content-Type': 'application/json' };
}

async function api(path, options = {}) {
  const res = await fetch(path, { ...options, headers: { ...sessionHeaders(), ...(options.headers || {}) } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Request failed');
  return data;
}

function onIncompletePaymentFound(payment) {
  fetch('/api/payments/incomplete', {
    method: 'POST',
    headers: sessionHeaders(),
    body: JSON.stringify({ paymentId: payment.identifier }),
  }).catch(() => {});
}

function payWithPi({ amount, memo, metadata }) {
  return new Promise((resolve, reject) => {
    window.Pi.createPayment(
      { amount, memo, metadata },
      {
        onReadyForServerApproval: async (paymentId) => {
          await api('/api/payments/approve', { method: 'POST', body: JSON.stringify({ paymentId }) });
        },
        onReadyForServerCompletion: async (paymentId, txid) => {
          const result = await api('/api/payments/complete', { method: 'POST', body: JSON.stringify({ paymentId, txid }) });
          resolve(result);
        },
        onCancel: () => reject(new Error('Payment cancelled')),
        onError: (err) => reject(err instanceof Error ? err : new Error('Payment failed')),
      },
    );
  });
}

function $(id) { return document.getElementById(id); }
function setStatus(text, ok) {
  const el = $('status');
  if (!el) return;
  el.textContent = text;
  el.className = ok ? 'ok' : 'muted';
}

const DEMO_SERVICES = [
  { id: 'consult', name: '30-min consult', duration_min: 30, deposit_pi: 1.0 },
  { id: 'studio', name: 'Studio session', duration_min: 60, deposit_pi: 2.5 },
  { id: 'review', name: 'Portfolio review', duration_min: 45, deposit_pi: 1.75 },
];
let services = DEMO_SERVICES;

function today() {
  return new Date().toISOString().slice(0, 10);
}

function demoSlots() {
  return ['09:00', '10:00', '11:00', '14:00', '15:30'].map((t) => ({ slotStart: $('date').value + 'T' + t + ':00', label: t, open: true }));
}

async function loadServices() {
  if (window.__CHERRI_PREVIEW__) {
    services = DEMO_SERVICES;
    setStatus('Preview calendar — deploy the Worker to load D1 slots.');
  } else {
    try {
      const data = await api('/api/services');
      services = data.services;
    } catch {
      services = DEMO_SERVICES;
      setStatus('Preview calendar — deploy the Worker to load D1 slots.');
    }
  }
  $('service').innerHTML = services.map((s) => '<option value="' + s.id + '">' + s.name + ' · ' + s.deposit_pi + ' π deposit</option>').join('');
  await loadSlots();
}

async function loadSlots() {
  let slots = demoSlots();
  if (!window.__CHERRI_PREVIEW__) {
    try {
      const data = await api('/api/availability?serviceId=' + encodeURIComponent($('service').value) + '&date=' + encodeURIComponent($('date').value));
      slots = data.slots;
    } catch {}
  }
  $('slots').innerHTML = slots.map((slot) => `
    <article class="card row">
      <div>
        <strong>${slot.label}</strong>
        <div class="muted">${slot.open ? 'Open' : 'Booked'}</div>
      </div>
      <button class="btn" data-slot="${slot.slotStart}" ${slot.open ? '' : 'disabled'}>Book</button>
    </article>`).join('');
  $('slots').querySelectorAll('[data-slot]').forEach((btn) => {
    btn.addEventListener('click', () => book(btn.getAttribute('data-slot')));
  });
}

async function book(slotStart) {
  try {
    if (!localStorage.getItem('pi_session')) throw new Error('Sign in with Pi first.');
    const booking = await api('/api/bookings', {
      method: 'POST',
      body: JSON.stringify({ serviceId: $('service').value, slotStart }),
    });
    await payWithPi({
      amount: booking.depositPi,
      memo: 'Pi Booking deposit',
      metadata: { bookingId: booking.bookingId },
    });
    setStatus('Slot booked.', true);
    await loadSlots();
  } catch (err) {
    setStatus(err.message);
  }
}

$('signin').addEventListener('click', async () => {
  try {
    const user = await signInWithPi();
    $('who').textContent = '@' + user.username;
    setStatus('Signed in with Pi.', true);
  } catch (err) {
    setStatus(err.message);
  }
});
$('service').addEventListener('change', loadSlots);
$('date').addEventListener('change', loadSlots);
$('date').value = today();
loadServices();
