const APP_STUDIO_LOGIN_URL =
  'https://backend.appstudio-u7cm9zhmha0ruwv8.piappengine.com/pi/auth/v1/login';
const PI_API_BASE = 'https://api.minepi.com/v2';
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
}

async function readJson(request) {
  try {
    return await request.json();
  } catch {
    return {};
  }
}

function bearer(request) {
  const header = request.headers.get('authorization') || '';
  return header.startsWith('Bearer ') ? header.slice(7).trim() : '';
}

async function exchangeAppStudio(accessToken) {
  const response = await fetch(APP_STUDIO_LOGIN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ accessToken }),
  });
  if (!response.ok) {
    const err = new Error('Pi login failed');
    err.status = response.status === 401 ? 401 : 502;
    throw err;
  }
  const payload = await response.json();
  const uid = payload && payload.user && payload.user.uid;
  const username = payload && payload.user && payload.user.username;
  if (!uid || !username) {
    const err = new Error('Pi login returned no verified user');
    err.status = 502;
    throw err;
  }
  return { uid, username };
}

async function createSession(env, user) {
  const token = crypto.randomUUID();
  const expires = Date.now() + SESSION_TTL_MS;
  await env.DB.prepare(
    'INSERT INTO sessions (token, pi_uid, username, expires_at) VALUES (?, ?, ?, ?)',
  ).bind(token, user.uid, user.username, expires).run();
  return token;
}

async function requireSession(request, env) {
  const token = bearer(request);
  if (!token) return null;
  return env.DB.prepare(
    'SELECT token, pi_uid, username FROM sessions WHERE token = ? AND expires_at > ?',
  ).bind(token, Date.now()).first();
}

async function handlePiLogin(request, env) {
  const body = await readJson(request);
  const accessToken = typeof body.accessToken === 'string' ? body.accessToken.trim() : '';
  // Browser-supplied uid/username are ignored. Only App Studio's verified user is trusted.
  if (!accessToken) return json({ error: 'accessToken is required' }, 400);
  try {
    const verified = await exchangeAppStudio(accessToken);
    await onVerifiedUser(env, verified);
    const sessionToken = await createSession(env, verified);
    return json({ sessionToken, user: { username: verified.username } });
  } catch (err) {
    return json({ error: err.message || 'Pi login failed' }, err.status || 502);
  }
}

function piHeaders(env) {
  return {
    Authorization: 'Key ' + env.PI_API_KEY,
    'Content-Type': 'application/json',
  };
}

async function piGetPayment(env, paymentId) {
  const response = await fetch(PI_API_BASE + '/payments/' + paymentId, {
    headers: piHeaders(env),
  });
  if (!response.ok) throw new Error('Could not load Pi payment');
  return response.json();
}

async function piApprove(env, paymentId) {
  const response = await fetch(PI_API_BASE + '/payments/' + paymentId + '/approve', {
    method: 'POST',
    headers: piHeaders(env),
  });
  if (!response.ok) throw new Error('Could not approve Pi payment');
  return response.json();
}

async function piComplete(env, paymentId, txid) {
  const response = await fetch(PI_API_BASE + '/payments/' + paymentId + '/complete', {
    method: 'POST',
    headers: piHeaders(env),
    body: JSON.stringify({ txid }),
  });
  if (!response.ok) throw new Error('Could not complete Pi payment');
  return response.json();
}

function paymentsUnavailable(env) {
  if (!env.PI_API_KEY) {
    return json({ error: 'Pi payments are not configured on this Worker (PI_API_KEY missing).' }, 503);
  }
  return null;
}

async function onVerifiedUser() {}

async function handleApi(request, env, url) {
  if (request.method === 'POST' && url.pathname === '/api/auth/pi') return handlePiLogin(request, env);

  if (request.method === 'GET' && url.pathname === '/api/products') {
    const { results } = await env.DB.prepare('SELECT id, name, description, price_pi, stock FROM products ORDER BY name').all();
    return json({ products: results || [] });
  }

  if (request.method === 'POST' && url.pathname === '/api/orders') {
    const session = await requireSession(request, env);
    if (!session) return json({ error: 'Sign in with Pi first.' }, 401);
    const body = await readJson(request);
    const items = Array.isArray(body.items) ? body.items : [];
    if (items.length === 0) return json({ error: 'Cart is empty.' }, 400);
    let amount = 0;
    const lines = [];
    for (const item of items) {
      const product = await env.DB.prepare('SELECT id, name, price_pi, stock FROM products WHERE id = ?').bind(item.id).first();
      const qty = Number(item.qty) || 0;
      if (!product || qty < 1 || product.stock < qty) return json({ error: 'A cart item is unavailable.' }, 400);
      amount += product.price_pi * qty;
      lines.push({ id: product.id, name: product.name, qty, pricePi: product.price_pi });
    }
    const orderId = crypto.randomUUID();
    await env.DB.prepare(
      'INSERT INTO orders (id, pi_uid, username, items_json, amount_pi, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ).bind(orderId, session.pi_uid, session.username, JSON.stringify(lines), amount, 'pending', Date.now()).run();
    return json({ orderId, amountPi: amount, items: lines });
  }

  if (request.method === 'POST' && (url.pathname === '/api/payments/approve' || url.pathname === '/api/payments/incomplete')) {
    const blocked = paymentsUnavailable(env);
    if (blocked) return blocked;
    const session = await requireSession(request, env);
    if (!session) return json({ error: 'Sign in with Pi first.' }, 401);
    const { paymentId } = await readJson(request);
    if (!paymentId) return json({ error: 'paymentId is required' }, 400);
    const payment = await piGetPayment(env, paymentId);
    if (payment.user_uid !== session.pi_uid) return json({ error: 'Payment belongs to another account.' }, 403);
    const orderId = payment.metadata && payment.metadata.orderId;
    const order = orderId ? await env.DB.prepare('SELECT * FROM orders WHERE id = ?').bind(orderId).first() : null;
    if (!order || order.pi_uid !== session.pi_uid) return json({ error: 'Order not found.' }, 404);
    if (Math.abs(Number(payment.amount) - Number(order.amount_pi)) > 1e-7) return json({ error: 'Payment amount does not match the order.' }, 400);
    if (!payment.status.developer_approved) await piApprove(env, paymentId);
    await env.DB.prepare('UPDATE orders SET payment_id = ?, status = ? WHERE id = ?').bind(paymentId, 'approved', order.id).run();
    return json({ status: 'approved', orderId: order.id });
  }

  if (request.method === 'POST' && url.pathname === '/api/payments/complete') {
    const blocked = paymentsUnavailable(env);
    if (blocked) return blocked;
    const session = await requireSession(request, env);
    if (!session) return json({ error: 'Sign in with Pi first.' }, 401);
    const { paymentId, txid } = await readJson(request);
    if (!paymentId || !txid) return json({ error: 'paymentId and txid are required' }, 400);
    const payment = await piGetPayment(env, paymentId);
    if (payment.user_uid !== session.pi_uid) return json({ error: 'Payment belongs to another account.' }, 403);
    const order = await env.DB.prepare('SELECT * FROM orders WHERE payment_id = ?').bind(paymentId).first();
    if (!order || order.pi_uid !== session.pi_uid) return json({ error: 'Order not found.' }, 404);
    if (order.status === 'paid') return json({ status: 'already_completed', orderId: order.id });
    if (!payment.status.developer_completed) await piComplete(env, paymentId, txid);
    await env.DB.prepare('UPDATE orders SET status = ?, txid = ? WHERE id = ?').bind('paid', txid, order.id).run();
    return json({ status: 'paid', orderId: order.id });
  }

  return json({ error: 'Not found' }, 404);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/')) {
      try {
        return await handleApi(request, env, url);
      } catch (err) {
        return json({ error: err.message || 'Worker error' }, 500);
      }
    }
    if (env.ASSETS) return env.ASSETS.fetch(request);
    return new Response('Not found', { status: 404 });
  },
};
