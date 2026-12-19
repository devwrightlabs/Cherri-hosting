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

async function onVerifiedUser(env, user) {
  await env.DB.prepare(
    'INSERT INTO members (pi_uid, username, created_at) VALUES (?, ?, ?) ON CONFLICT(pi_uid) DO UPDATE SET username = excluded.username',
  ).bind(user.uid, user.username, Date.now()).run();
}

async function handleApi(request, env, url) {
  if (request.method === 'POST' && url.pathname === '/api/auth/pi') return handlePiLogin(request, env);

  if (request.method === 'GET' && url.pathname === '/api/posts') {
    const { results } = await env.DB.prepare('SELECT id, username, body, upvotes, created_at FROM posts ORDER BY created_at DESC').all();
    const posts = [];
    for (const post of results || []) {
      const comments = await env.DB.prepare('SELECT username, body, created_at FROM comments WHERE post_id = ? ORDER BY created_at ASC').bind(post.id).all();
      posts.push({ ...post, comments: comments.results || [] });
    }
    return json({ posts });
  }

  if (request.method === 'POST' && url.pathname === '/api/posts') {
    const session = await requireSession(request, env);
    if (!session) return json({ error: 'Sign in with Pi first.' }, 401);
    const body = String((await readJson(request)).body || '').trim();
    if (!body) return json({ error: 'Post body is required.' }, 400);
    const id = crypto.randomUUID();
    await env.DB.prepare(
      'INSERT INTO posts (id, pi_uid, username, body, upvotes, created_at) VALUES (?, ?, ?, ?, 0, ?)',
    ).bind(id, session.pi_uid, session.username, body, Date.now()).run();
    return json({ id, username: session.username });
  }

  const commentMatch = url.pathname.match(/^\/api\/posts\/([^/]+)\/comments$/);
  if (request.method === 'POST' && commentMatch) {
    const session = await requireSession(request, env);
    if (!session) return json({ error: 'Sign in with Pi first.' }, 401);
    const body = String((await readJson(request)).body || '').trim();
    if (!body) return json({ error: 'Reply body is required.' }, 400);
    await env.DB.prepare(
      'INSERT INTO comments (id, post_id, pi_uid, username, body, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    ).bind(crypto.randomUUID(), commentMatch[1], session.pi_uid, session.username, body, Date.now()).run();
    return json({ ok: true });
  }

  const upvoteMatch = url.pathname.match(/^\/api\/posts\/([^/]+)\/upvote$/);
  if (request.method === 'POST' && upvoteMatch) {
    const session = await requireSession(request, env);
    if (!session) return json({ error: 'Sign in with Pi first.' }, 401);
    await env.DB.prepare('UPDATE posts SET upvotes = upvotes + 1 WHERE id = ?').bind(upvoteMatch[1]).run();
    return json({ ok: true });
  }

  if (request.method === 'POST' && url.pathname === '/api/tips') {
    const session = await requireSession(request, env);
    if (!session) return json({ error: 'Sign in with Pi first.' }, 401);
    const body = await readJson(request);
    const toUsername = String(body.toUsername || '').replace(/^@/, '').trim();
    const amountPi = Number(body.amountPi);
    if (!toUsername || !(amountPi > 0)) return json({ error: 'toUsername and amountPi are required.' }, 400);
    const tipId = crypto.randomUUID();
    await env.DB.prepare(
      'INSERT INTO tips (id, from_uid, to_username, amount_pi, status, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    ).bind(tipId, session.pi_uid, toUsername, amountPi, 'pending', Date.now()).run();
    return json({ tipId, amountPi });
  }

  if (request.method === 'POST' && (url.pathname === '/api/payments/approve' || url.pathname === '/api/payments/incomplete')) {
    const blocked = paymentsUnavailable(env);
    if (blocked) return blocked;
    const session = await requireSession(request, env);
    if (!session) return json({ error: 'Sign in with Pi first.' }, 401);
    const { paymentId } = await readJson(request);
    const payment = await piGetPayment(env, paymentId);
    if (payment.user_uid !== session.pi_uid) return json({ error: 'Payment belongs to another account.' }, 403);
    const tipId = payment.metadata && payment.metadata.tipId;
    const tip = tipId ? await env.DB.prepare('SELECT * FROM tips WHERE id = ?').bind(tipId).first() : null;
    if (!tip || tip.from_uid !== session.pi_uid) return json({ error: 'Tip not found.' }, 404);
    if (Math.abs(Number(payment.amount) - Number(tip.amount_pi)) > 1e-7) return json({ error: 'Tip amount mismatch.' }, 400);
    if (!payment.status.developer_approved) await piApprove(env, paymentId);
    await env.DB.prepare('UPDATE tips SET payment_id = ?, status = ? WHERE id = ?').bind(paymentId, 'approved', tip.id).run();
    return json({ status: 'approved', tipId: tip.id });
  }

  if (request.method === 'POST' && url.pathname === '/api/payments/complete') {
    const blocked = paymentsUnavailable(env);
    if (blocked) return blocked;
    const session = await requireSession(request, env);
    if (!session) return json({ error: 'Sign in with Pi first.' }, 401);
    const { paymentId, txid } = await readJson(request);
    const payment = await piGetPayment(env, paymentId);
    if (payment.user_uid !== session.pi_uid) return json({ error: 'Payment belongs to another account.' }, 403);
    const tip = await env.DB.prepare('SELECT * FROM tips WHERE payment_id = ?').bind(paymentId).first();
    if (!tip || tip.from_uid !== session.pi_uid) return json({ error: 'Tip not found.' }, 404);
    if (tip.status === 'paid') return json({ status: 'already_completed', tipId: tip.id });
    if (!payment.status.developer_completed) await piComplete(env, paymentId, txid);
    await env.DB.prepare('UPDATE tips SET status = ?, txid = ? WHERE id = ?').bind('paid', txid, tip.id).run();
    return json({ status: 'paid', tipId: tip.id });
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
