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

const DEMO_POSTS = [
  { id: 'post-welcome', username: 'ada', body: 'Welcome to the hub. Sign in with Pi to post.', upvotes: 3, comments: [{ username: 'pioneer', body: 'Glad to be here.' }] },
];
let posts = DEMO_POSTS;

function renderFeed() {
  $('feed').innerHTML = posts.map((post) => `
    <article class="card">
      <div class="row"><strong>@${post.username}</strong><span class="pill">${post.upvotes} upvotes</span></div>
      <p>${post.body}</p>
      <button class="btn ghost" data-up="${post.id}">Upvote</button>
      <div class="muted" style="margin-top:8px">${(post.comments || []).map((c) => '@' + c.username + ': ' + c.body).join('<br>')}</div>
      <input data-reply="${post.id}" placeholder="Write a reply" style="margin-top:8px" />
      <button class="btn secondary" data-send="${post.id}" style="width:100%;margin-top:8px">Reply</button>
    </article>`).join('');
  $('feed').querySelectorAll('[data-up]').forEach((btn) => btn.addEventListener('click', () => upvote(btn.getAttribute('data-up'))));
  $('feed').querySelectorAll('[data-send]').forEach((btn) => btn.addEventListener('click', () => reply(btn.getAttribute('data-send'))));
}

async function loadFeed() {
  if (window.__CHERRI_PREVIEW__) {
    posts = DEMO_POSTS;
    setStatus('Preview feed — deploy the Worker to load D1 posts.');
  } else {
    try {
      const data = await api('/api/posts');
      posts = data.posts;
    } catch {
      posts = DEMO_POSTS;
      setStatus('Preview feed — deploy the Worker to load D1 posts.');
    }
  }
  renderFeed();
}

async function upvote(id) {
  try {
    await api('/api/posts/' + id + '/upvote', { method: 'POST', body: '{}' });
    await loadFeed();
  } catch (err) {
    const post = posts.find((p) => p.id === id);
    if (post) { post.upvotes += 1; renderFeed(); }
    else setStatus(err.message);
  }
}

async function reply(id) {
  const input = document.querySelector('[data-reply="' + id + '"]');
  try {
    await api('/api/posts/' + id + '/comments', { method: 'POST', body: JSON.stringify({ body: input.value }) });
    await loadFeed();
  } catch (err) {
    setStatus(err.message);
  }
}

$('signin').addEventListener('click', async () => {
  try {
    const user = await signInWithPi();
    $('who').textContent = '@' + user.username;
    setStatus('Signed in as @' + user.username, true);
  } catch (err) {
    setStatus(err.message);
  }
});

$('publish').addEventListener('click', async () => {
  try {
    await api('/api/posts', { method: 'POST', body: JSON.stringify({ body: $('post-body').value }) });
    $('post-body').value = '';
    await loadFeed();
  } catch (err) {
    setStatus(err.message);
  }
});

$('tip').addEventListener('click', async () => {
  try {
    const tip = await api('/api/tips', { method: 'POST', body: JSON.stringify({ toUsername: $('tip-user').value.replace(/^@/, ''), amountPi: 0.5 }) });
    await payWithPi({ amount: 0.5, memo: 'Community tip', metadata: { tipId: tip.tipId } });
    setStatus('Tip sent.', true);
  } catch (err) {
    setStatus(err.message);
  }
});

loadFeed();
