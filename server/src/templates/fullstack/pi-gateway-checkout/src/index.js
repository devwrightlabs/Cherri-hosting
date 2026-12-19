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

  if (request.method === 'POST' && url.pathname === '/api/checkout/sessions') {
    const body = await readJson(request);
    const amountPi = Number(body.amountPi);
    const description = String(body.description || '').trim();
    const merchantRef = String(body.merchantRef || '').trim() || crypto.randomUUID();
    if (!(amountPi > 0) || !description) return json({ error: 'amountPi and description are required.' }, 400);
    const session = await requireSession(request, env);
    const id = crypto.randomUUID();
    await env.DB.prepare(
      'INSERT INTO checkout_sessions (id, merchant_ref, description, amount_pi, status, pi_uid, username, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    ).bind(id, merchantRef, description, amountPi, 'open', session ? session.pi_uid : null, session ? session.username : null, Date.now()).run();
    await env.DB.prepare(
      'INSERT INTO payments (id, checkout_id, amount_pi, status, created_at) VALUES (?, ?, ?, ?, ?)',
    ).bind(crypto.randomUUID(), id, amountPi, 'pending', Date.now()).run();
    return json({ id, amountPi, description, merchantRef, status: 'open' });
  }

  const sessionMatch = url.pathname.match(/^\/api\/checkout\/sessions\/([^/]+)$/);
  if (request.method === 'GET' && sessionMatch) {
    const checkout = await env.DB.prepare('SELECT * FROM checkout_sessions WHERE id = ?').bind(sessionMatch[1]).first();
    if (!checkout) return json({ error: 'Checkout session not found.' }, 404);
    const payment = await env.DB.prepare('SELECT payment_id, txid, status, verified_at FROM payments WHERE checkout_id = ?').bind(checkout.id).first();
    return json({ checkout, payment });
  }

  if (request.method === 'POST' && url.pathname === '/api/webhooks/pi') {
    const blocked = paymentsUnavailable(env);
    if (blocked) return blocked;
    const { paymentId } = await readJson(request);
    if (!paymentId) return json({ error: 'paymentId is required' }, 400);
    const payment = await piGetPayment(env, paymentId);
    const checkoutId = payment.metadata && payment.metadata.checkoutId;
    const checkout = checkoutId ? await env.DB.prepare('SELECT * FROM checkout_sessions WHERE id = ?').bind(checkoutId).first() : null;
    if (!checkout) return json({ error: 'Checkout session not found.' }, 404);
    if (Math.abs(Number(payment.amount) - Number(checkout.amount_pi)) > 1e-7) return json({ error: 'Payment amount mismatch.' }, 400);
    const paid = Boolean(payment.status && payment.status.developer_completed);
    await env.DB.prepare('UPDATE payments SET payment_id = ?, status = ?, verified_at = ? WHERE checkout_id = ?')
      .bind(paymentId, paid ? 'paid' : 'verified', Date.now(), checkout.id).run();
    if (paid) await env.DB.prepare('UPDATE checkout_sessions SET status = ? WHERE id = ?').bind('paid', checkout.id).run();
    return json({ ok: true, status: paid ? 'paid' : 'verified' });
  }

  if (request.method === 'POST' && (url.pathname === '/api/payments/approve' || url.pathname === '/api/payments/incomplete')) {
    const blocked = paymentsUnavailable(env);
    if (blocked) return blocked;
    const session = await requireSession(request, env);
    if (!session) return json({ error: 'Sign in with Pi first.' }, 401);
    const { paymentId } = await readJson(request);
    const payment = await piGetPayment(env, paymentId);
    if (payment.user_uid !== session.pi_uid) return json({ error: 'Payment belongs to another account.' }, 403);
    const checkoutId = payment.metadata && payment.metadata.checkoutId;
    const checkout = checkoutId ? await env.DB.prepare('SELECT * FROM checkout_sessions WHERE id = ?').bind(checkoutId).first() : null;
    if (!checkout) return json({ error: 'Checkout session not found.' }, 404);
    if (Math.abs(Number(payment.amount) - Number(checkout.amount_pi)) > 1e-7) return json({ error: 'Payment amount mismatch.' }, 400);
    if (!payment.status.developer_approved) await piApprove(env, paymentId);
    await env.DB.prepare('UPDATE checkout_sessions SET status = ?, pi_uid = ?, username = ? WHERE id = ?')
      .bind('approved', session.pi_uid, session.username, checkout.id).run();
    await env.DB.prepare('UPDATE payments SET payment_id = ?, status = ? WHERE checkout_id = ?')
      .bind(paymentId, 'approved', checkout.id).run();
    return json({ status: 'approved', checkoutId: checkout.id });
  }

  if (request.method === 'POST' && url.pathname === '/api/payments/complete') {
    const blocked = paymentsUnavailable(env);
    if (blocked) return blocked;
    const session = await requireSession(request, env);
    if (!session) return json({ error: 'Sign in with Pi first.' }, 401);
    const { paymentId, txid } = await readJson(request);
    const payment = await piGetPayment(env, paymentId);
    if (payment.user_uid !== session.pi_uid) return json({ error: 'Payment belongs to another account.' }, 403);
    const row = await env.DB.prepare('SELECT * FROM payments WHERE payment_id = ?').bind(paymentId).first();
    if (!row) return json({ error: 'Payment not found.' }, 404);
    if (row.status === 'paid') return json({ status: 'already_completed', checkoutId: row.checkout_id });
    const verified = await piGetPayment(env, paymentId);
    if (!verified.status.developer_completed) await piComplete(env, paymentId, txid);
    const again = await piGetPayment(env, paymentId);
    if (!again.status.developer_completed && !again.transaction) {
      return json({ error: 'Pi payment is not completed yet.' }, 409);
    }
    await env.DB.prepare('UPDATE payments SET status = ?, txid = ?, verified_at = ? WHERE id = ?')
      .bind('paid', txid, Date.now(), row.id).run();
    await env.DB.prepare('UPDATE checkout_sessions SET status = ? WHERE id = ?').bind('paid', row.checkout_id).run();
    return json({ status: 'paid', checkoutId: row.checkout_id });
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
