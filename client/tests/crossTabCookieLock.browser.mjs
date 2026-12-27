import { createRequire } from 'node:module';
const require = createRequire('/workspace/devwright-apps/scopelock/package.json');
const { chromium } = require('playwright-core');
const base = process.env.BASE || 'http://127.0.0.1:4533';
const results = [];
const check = (n, ok, d = '') => { results.push(ok); console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? ' — ' + d : '')); };
const user = { id: 'u1', piUid: 'pi-1', username: 'qa_pioneer', tier: 'FREE', storageUsed: 0, storageLimit: 1 };
const PI_UA = 'Mozilla/5.0 (Linux; Android 14) PiBrowser/2.1 Mobile';
const sdk = `window.__piAuthCalls = 0; window.__resolvers = [];
window.Pi = { init: () => Promise.resolve(), authenticate: () => { window.__piAuthCalls++;
  return new Promise((r) => window.__resolvers.push(r)); }, createPayment: () => {} };`;

async function setup(browser, { delaySignIn = () => 0, delaySignOut = () => 0 } = {}) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, userAgent: PI_UA });
  await context.route('https://sdk.minepi.com/**', (r) => r.fulfill({ status: 200, contentType: 'application/javascript', body: sdk }));
  const calls = { signin: 0, signout: 0, events: [] };
  await context.route('**/api/auth/signin', async (r) => {
    calls.signin++;
    const n = calls.signin;
    calls.events.push('signin-start-' + n);
    const d = delaySignIn(n);
    if (d) await new Promise((res) => setTimeout(res, d));
    calls.events.push('signin-end-' + n);
    r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ user, sessionToken: 'sess' + n }) });
  });
  await context.route('**/api/auth/me', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ user }) }));
  await context.route('**/api/auth/signout', async (r) => {
    calls.signout++;
    const n = calls.signout;
    calls.events.push('signout-start-' + n);
    const d = delaySignOut(n);
    if (d) await new Promise((res) => setTimeout(res, d));
    calls.events.push('signout-end-' + n);
    r.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' });
  });
  await context.route('**/api/subscriptions/current', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ subscription: null, user: { tier: 'FREE' } }) }));
  return { context, calls };
}
const signedInHome = async (page) => (await page.getByRole('link', { name: 'Dashboard' }).count()) > 0;
const tokenOf = (page) => page.evaluate(() => localStorage.getItem('pi_access_token'));

const browser = await chromium.launch({ headless: true, executablePath: '/usr/bin/google-chrome' });
try {
  {
    const { context, calls } = await setup(browser);
    const a = await context.newPage();
    await a.goto(base + '/pricing');
    await a.evaluate(() => localStorage.setItem('pi_access_token', 'stored'));
    await a.reload();
    await a.getByRole('button', { name: 'Sign out' }).waitFor({ timeout: 10000 });
    const b = await context.newPage();
    await b.goto(base + '/');
    await b.waitForTimeout(500);
    await a.getByRole('button', { name: 'Sign out' }).click();
    await a.waitForTimeout(800);
    await b.goto(base + '/');
    await b.getByRole('button', { name: 'Sign in with Pi' }).waitFor();
    check('pickup: tab B is signed out before remote sign-in', !(await signedInHome(b)) && (await tokenOf(b)) === null);

    const c = await context.newPage();
    await c.goto(base + '/');
    const btn = c.getByRole('button', { name: 'Sign in with Pi' });
    await btn.waitFor();
    await c.evaluate(() => { window.__auto = setInterval(() => { window.__resolvers.splice(0).forEach((r) => r({ accessToken: 'manual' })); }, 80); });
    await btn.click();
    await c.waitForTimeout(2000);
    await c.evaluate(() => clearInterval(window.__auto));
    check('pickup: signing-in tab is signed in', await signedInHome(c), 'token=' + (await tokenOf(c)));
    await b.waitForTimeout(1500);
    check('pickup: signed-out tab becomes signed in without reload', await signedInHome(b) && (await tokenOf(b)) !== null, 'tokenB=' + (await tokenOf(b)) + ' url=' + b.url() + ' events=' + JSON.stringify(calls.events));
    await context.close();
  }

  {
    // Hold the Pi prompt until after another tab signs out, so the late result
    // is rejected and schedules cookie cleanup. Delay that cleanup sign-out so a
    // newer manual sign-in in another tab overlaps it.
    const { context, calls } = await setup(browser, {
      delaySignOut: (n) => (n === 2 ? 3000 : 0),
    });
    const a = await context.newPage();
    await a.goto(base + '/');
    const btn = a.getByRole('button', { name: 'Sign in with Pi' });
    await btn.waitFor();
    await a.waitForTimeout(800);
    await btn.click();
    await a.waitForTimeout(400);
    const held = await a.evaluate(() => window.__resolvers.length);

    const b = await context.newPage();
    await b.goto(base + '/pricing');
    await b.evaluate(() => localStorage.setItem('pi_access_token', 'stored'));
    await b.reload();
    await b.getByRole('button', { name: 'Sign out' }).waitFor({ timeout: 10000 });
    await b.getByRole('button', { name: 'Sign out' }).click();
    await b.waitForTimeout(900);
    check('cookie race: other tab signed out while prompt pending', (await b.getByRole('button', { name: /Sign out|Signing out/ }).count()) === 0, 'held=' + held + ' events=' + JSON.stringify(calls.events));

    await a.evaluate(() => window.__resolvers.splice(0).forEach((r) => r({ accessToken: 'late' })));
    await a.waitForTimeout(800);
    check('cookie race: late result scheduled cookie cleanup', calls.events.some((e) => e.startsWith('signout-start-2')), JSON.stringify(calls.events));

    await b.goto(base + '/');
    const btnB = b.getByRole('button', { name: 'Sign in with Pi' });
    await btnB.waitFor({ timeout: 10000 });
    await b.evaluate(() => { window.__auto = setInterval(() => { window.__resolvers.splice(0).forEach((r) => r({ accessToken: 'newer' })); }, 80); });
    await btnB.click();
    await b.waitForTimeout(5000);
    await b.evaluate(() => clearInterval(window.__auto));
    const newerIndex = calls.events.findIndex((e) => e.startsWith('signin-end-'));
    const afterNewer = newerIndex >= 0 ? calls.events.slice(newerIndex + 1) : [];
    const signoutAfterNewer = afterNewer.some((e) => e.startsWith('signout'));
    check('cookie race: newer manual sign-in succeeds', (await signedInHome(b)) && (await tokenOf(b)) !== null, 'tokenB=' + (await tokenOf(b)) + ' events=' + JSON.stringify(calls.events));
    check('cookie race: stale cleanup does not clear cookie after newer sign-in', !signoutAfterNewer, JSON.stringify(calls.events));
    await context.close();
  }
} finally {
  await browser.close();
}
const f = results.filter((r) => !r).length;
console.log('TOTAL ' + results.length + ' PASS ' + (results.length - f) + ' FAIL ' + f);
process.exit(f ? 1 : 0);
