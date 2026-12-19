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

const DAY_SLOTS = ['09:00', '10:00', '11:00', '14:00', '15:30'];

async function handleApi(request, env, url) {
  if (request.method === 'POST' && url.pathname === '/api/auth/pi') return handlePiLogin(request, env);

  if (request.method === 'GET' && url.pathname === '/api/services') {
    const { results } = await env.DB.prepare('SELECT id, name, duration_min, deposit_pi FROM services ORDER BY name').all();
    return json({ services: results || [] });
  }

  if (request.method === 'GET' && url.pathname === '/api/availability') {
    const serviceId = url.searchParams.get('serviceId') || '';
    const date = url.searchParams.get('date') || '';
    if (!serviceId || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return json({ error: 'serviceId and date are required' }, 400);
    const { results } = await env.DB.prepare(
      "SELECT slot_start FROM bookings WHERE service_id = ? AND slot_start LIKE ? AND status != 'cancelled'",
    ).bind(serviceId, date + '%').all();
    const taken = new Set((results || []).map((r) => r.slot_start));
    const slots = DAY_SLOTS.map((label) => {
      const slotStart = date + 'T' + label + ':00';
      return { slotStart, label, open: !taken.has(slotStart) };
    });
    return json({ slots });
  }

  if (request.method === 'POST' && url.pathname === '/api/bookings') {
    const session = await requireSession(request, env);
    if (!session) return json({ error: 'Sign in with Pi first.' }, 401);
    const body = await readJson(request);
    const service = await env.DB.prepare('SELECT * FROM services WHERE id = ?').bind(body.serviceId).first();
    if (!service) return json({ error: 'Service not found.' }, 404);
    if (!body.slotStart) return json({ error: 'slotStart is required' }, 400);
    const bookingId = crypto.randomUUID();
    try {
      await env.DB.prepare(
        'INSERT INTO bookings (id, service_id, pi_uid, username, slot_start, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      ).bind(bookingId, service.id, session.pi_uid, session.username, body.slotStart, 'held', Date.now()).run();
    } catch {
      return json({ error: 'That slot is already booked.' }, 409);
    }
    return json({ bookingId, depositPi: service.deposit_pi, slotStart: body.slotStart });
  }

  if (request.method === 'POST' && (url.pathname === '/api/payments/approve' || url.pathname === '/api/payments/incomplete')) {
    const blocked = paymentsUnavailable(env);
    if (blocked) return blocked;
    const session = await requireSession(request, env);
    if (!session) return json({ error: 'Sign in with Pi first.' }, 401);
    const { paymentId } = await readJson(request);
    const payment = await piGetPayment(env, paymentId);
    if (payment.user_uid !== session.pi_uid) return json({ error: 'Payment belongs to another account.' }, 403);
    const bookingId = payment.metadata && payment.metadata.bookingId;
    const booking = bookingId ? await env.DB.prepare('SELECT * FROM bookings WHERE id = ?').bind(bookingId).first() : null;
    if (!booking || booking.pi_uid !== session.pi_uid) return json({ error: 'Booking not found.' }, 404);
    const service = await env.DB.prepare('SELECT deposit_pi FROM services WHERE id = ?').bind(booking.service_id).first();
    if (Math.abs(Number(payment.amount) - Number(service.deposit_pi)) > 1e-7) return json({ error: 'Deposit amount mismatch.' }, 400);
    if (!payment.status.developer_approved) await piApprove(env, paymentId);
    await env.DB.prepare('UPDATE bookings SET payment_id = ?, status = ? WHERE id = ?').bind(paymentId, 'approved', booking.id).run();
    return json({ status: 'approved', bookingId: booking.id });
  }

  if (request.method === 'POST' && url.pathname === '/api/payments/complete') {
    const blocked = paymentsUnavailable(env);
    if (blocked) return blocked;
    const session = await requireSession(request, env);
    if (!session) return json({ error: 'Sign in with Pi first.' }, 401);
    const { paymentId, txid } = await readJson(request);
    const payment = await piGetPayment(env, paymentId);
    if (payment.user_uid !== session.pi_uid) return json({ error: 'Payment belongs to another account.' }, 403);
    const booking = await env.DB.prepare('SELECT * FROM bookings WHERE payment_id = ?').bind(paymentId).first();
    if (!booking || booking.pi_uid !== session.pi_uid) return json({ error: 'Booking not found.' }, 404);
    if (booking.status === 'confirmed') return json({ status: 'already_completed', bookingId: booking.id });
    if (!payment.status.developer_completed) await piComplete(env, paymentId, txid);
    await env.DB.prepare('UPDATE bookings SET status = ?, txid = ? WHERE id = ?').bind('confirmed', txid, booking.id).run();
    return json({ status: 'confirmed', bookingId: booking.id });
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
