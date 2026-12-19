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

let checkout = null;

function showOrder(data) {
  $('order').textContent = JSON.stringify(data, null, 2);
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

$('start').addEventListener('click', async () => {
  if (window.__CHERRI_PREVIEW__) {
    checkout = { id: 'preview-session', amountPi: Number($('amount').value), description: $('desc').value, status: 'open' };
    showOrder(checkout);
    setStatus('Preview checkout — deploy the Worker to persist sessions.');
    return;
  }
  try {
    checkout = await api('/api/checkout/sessions', {
      method: 'POST',
      body: JSON.stringify({
        amountPi: Number($('amount').value),
        description: $('desc').value,
        merchantRef: 'order-' + Date.now(),
      }),
    });
    showOrder(checkout);
    setStatus('Checkout session created.', true);
  } catch (err) {
    checkout = { id: 'preview-session', amountPi: Number($('amount').value), status: 'open' };
    showOrder(checkout);
    setStatus('Preview checkout — deploy the Worker to persist sessions.');
  }
});

$('pay').addEventListener('click', async () => {
  try {
    if (!localStorage.getItem('pi_session')) throw new Error('Sign in with Pi first.');
    if (!checkout) throw new Error('Start checkout first.');
    await payWithPi({
      amount: checkout.amountPi,
      memo: checkout.description || 'Pi checkout',
      metadata: { checkoutId: checkout.id },
    });
    const status = await api('/api/checkout/sessions/' + checkout.id);
    showOrder(status);
    setStatus('Payment completed.', true);
  } catch (err) {
    setStatus(err.message);
  }
});
