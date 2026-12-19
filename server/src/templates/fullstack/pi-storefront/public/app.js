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

const DEMO_PRODUCTS = [
  { id: 'cherry-jam', name: 'Cherry jar', description: 'Small-batch preserve, paid in Pi.', price_pi: 1.5, stock: 24 },
  { id: 'gold-tin', name: 'Gold tea tin', description: 'Loose leaf tin for Pi shoppers.', price_pi: 2.25, stock: 12 },
  { id: 'obsidian-mug', name: 'Obsidian mug', description: 'Matte mug with a cherry glaze rim.', price_pi: 3.0, stock: 8 },
];
const cart = new Map();
let products = DEMO_PRODUCTS;

function renderCatalog() {
  $('catalog').innerHTML = products.map((p) => `
    <article class="card">
      <div class="row">
        <div>
          <strong>${p.name}</strong>
          <div class="muted">${p.description}</div>
        </div>
        <div class="price">${p.price_pi} π</div>
      </div>
      <button class="btn secondary" data-add="${p.id}" style="width:100%;margin-top:12px">Add to cart</button>
    </article>`).join('');
  $('catalog').querySelectorAll('[data-add]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-add');
      cart.set(id, (cart.get(id) || 0) + 1);
      renderCart();
    });
  });
}

function renderCart() {
  if (cart.size === 0) {
    $('cart').textContent = 'Your cart is empty.';
    $('cart-total').textContent = '0 π';
    return;
  }
  let total = 0;
  $('cart').innerHTML = [...cart.entries()].map(([id, qty]) => {
    const p = products.find((x) => x.id === id);
    total += p.price_pi * qty;
    return '<div class="row"><span>' + p.name + ' × ' + qty + '</span><span>' + (p.price_pi * qty).toFixed(2) + ' π</span></div>';
  }).join('');
  $('cart-total').textContent = total.toFixed(2) + ' π';
}

async function loadProducts() {
  if (window.__CHERRI_PREVIEW__) {
    products = DEMO_PRODUCTS;
    setStatus('Preview catalog — deploy the Worker to load D1 products.');
  } else {
    try {
      const data = await api('/api/products');
      products = data.products;
    } catch {
      products = DEMO_PRODUCTS;
      setStatus('Preview catalog — deploy the Worker to load D1 products.');
    }
  }
  renderCatalog();
  renderCart();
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

$('checkout').addEventListener('click', async () => {
  try {
    if (!localStorage.getItem('pi_session')) throw new Error('Sign in with Pi first.');
    if (cart.size === 0) throw new Error('Add a product first.');
    const items = [...cart.entries()].map(([id, qty]) => ({ id, qty }));
    const order = await api('/api/orders', { method: 'POST', body: JSON.stringify({ items }) });
    await payWithPi({
      amount: order.amountPi,
      memo: 'Pi Storefront order ' + order.orderId,
      metadata: { orderId: order.orderId },
    });
    cart.clear();
    renderCart();
    setStatus('Order paid.', true);
  } catch (err) {
    setStatus(err.message);
  }
});

loadProducts();
