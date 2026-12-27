import { createRequire } from 'node:module';
const require = createRequire('/workspace/devwright-apps/scopelock/package.json');
const { chromium } = require('playwright-core');
const base = process.env.BASE || 'http://127.0.0.1:4517';
const results = [];
const check = (n, ok, d = '') => { results.push(ok); console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? ' — ' + d : '')); };
const user = { id: 'u1', piUid: 'pi-1', username: 'qa_pioneer', tier: 'FREE', storageUsed: 0, storageLimit: 1 };
const PI_UA = 'Mozilla/5.0 (Linux; Android 14) PiBrowser/2.1 Mobile';
const OUTSIDE_UA = 'Mozilla/5.0 (Linux; Android 14) Chrome/120 Mobile';
const sdk = `window.__piAuthCalls = 0; window.__resolvers = [];
window.Pi = { init: () => Promise.resolve(), authenticate: () => { window.__piAuthCalls++;
  return new Promise((r) => window.__resolvers.push(r)); }, createPayment: () => {} };`;

async function setup(browser, { ua = PI_UA, delaySignIn = () => 0 } = {}) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, userAgent: ua });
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
    calls.events.push('signout-' + calls.signout);
    r.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' });
  });
  await context.route('**/api/subscriptions/current', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ subscription: null, user: { tier: 'FREE' } }) }));
  return { context, calls };
}

const signedIn = async (page) => (await page.getByRole('button', { name: /Sign out|Signing out/ }).count()) > 0 || (await page.getByRole('link', { name: 'Dashboard' }).count()) > 0;
const tokenOf = (page) => page.evaluate(() => localStorage.getItem('pi_access_token'));
const markerOf = (page) => page.evaluate(() => localStorage.getItem('cherri_explicit_sign_out'));
const resolveAll = (page, token) => page.evaluate((t) => window.__resolvers.splice(0).forEach((r) => r({ accessToken: t })), token);

async function seedSignedIn(page, path) {
  await page.goto(base + path);
  await page.evaluate(() => localStorage.setItem('pi_access_token', 'stored'));
  await page.reload();
  await page.getByRole('button', { name: 'Sign out' }).waitFor({ timeout: 10000 });
}

const browser = await chromium.launch({ headless: true, executablePath: '/usr/bin/google-chrome' });
try {
  // Same tab, outside Pi Browser: silent prompt times out but late approval is still honoured.
  // Hold the silent resolver, sign in manually with a later resolver, sign out, then finish the silent one.
  {
    const { context, calls } = await setup(browser, { ua: OUTSIDE_UA });
    const page = await context.newPage();
    await page.goto(base + '/');
    const btn = page.getByRole('button', { name: 'Sign in with Pi' });
    await btn.waitFor();
    await page.waitForTimeout(7500);
    const held = await page.evaluate(() => {
      window.__held = window.__resolvers.splice(0);
      return window.__held.length;
    });
    await page.evaluate(() => { window.__auto = setInterval(() => { window.__resolvers.splice(0).forEach((r) => r({ accessToken: 'manual' })); }, 100); });
    await btn.click();
    await page.waitForTimeout(2500);
    await page.evaluate(() => clearInterval(window.__auto));
    const signedInNow = await signedIn(page);
    check('same-tab: manual sign-in succeeds while earlier silent prompt is still pending', signedInNow && held >= 1, 'held=' + held + ' token=' + (await tokenOf(page)));
    await page.evaluate(() => { history.pushState({}, '', '/pricing'); window.dispatchEvent(new PopStateEvent('popstate')); });
    // React Router may ignore pushState; click an in-app link if present, else open pricing via anchor.
    const pricingLink = page.locator('a[href="/pricing"]').first();
    if (await pricingLink.count()) await pricingLink.evaluate((el) => el.click());
    else await page.evaluate(() => { const a = document.createElement('a'); a.href = '/pricing'; a.textContent = 'pricing'; document.body.appendChild(a); });
    if (!(await page.getByRole('button', { name: 'Sign out' }).count())) {
      await page.goto(base + '/pricing');
    }
    await page.getByRole('button', { name: 'Sign out' }).first().click();
    await page.waitForTimeout(1000);
    const outAfter = !(await signedIn(page));
    const signoutsAfterOut = calls.signout;
    await page.evaluate(() => (window.__held || []).splice(0).forEach((r) => r({ accessToken: 'late-silent' })));
    await page.waitForTimeout(2500);
    const token = await tokenOf(page);
    check('same-tab: sign-out completes', outAfter && (await markerOf(page)) === '1', 'marker=' + (await markerOf(page)));
    check('same-tab: late sign-in after sign-out does not sign back in', !(await signedIn(page)) && token === null, 'token=' + token + ' events=' + JSON.stringify(calls.events));
    check('same-tab: late sign-in clears cookie again if it exchanged', calls.signin < 2 || calls.signout > signoutsAfterOut, 'signin=' + calls.signin + ' signout=' + calls.signout + ' afterOut=' + signoutsAfterOut + ' events=' + JSON.stringify(calls.events));
    await context.close();
  }

  {
    const { context, calls } = await setup(browser, { delaySignIn: (n) => (n === 1 ? 4000 : 0) });
    const a = await context.newPage();
    await a.goto(base + '/');
    const btn = a.getByRole('button', { name: 'Sign in with Pi' });
    await btn.waitFor();
    await a.waitForTimeout(800);
    await a.evaluate(() => { window.__auto = setInterval(() => { window.__resolvers.splice(0).forEach((r) => r({ accessToken: 'late' })); }, 100); });
    await btn.click();
    await a.waitForTimeout(700);
    await a.evaluate(() => clearInterval(window.__auto));
    check('cross-tab: sign-in exchange started in tab A', calls.signin === 1, JSON.stringify(calls.events));

    const b = await context.newPage();
    await seedSignedIn(b, '/pricing');
    const c = await context.newPage();
    await seedSignedIn(c, '/pricing');
    check('cross-tab: other tabs are signed in before sign-out', (await signedIn(b)) && (await signedIn(c)));

    await b.getByRole('button', { name: 'Sign out' }).click();
    await b.waitForTimeout(1200);
    const bOut = (await b.getByRole('button', { name: /Sign out|Signing out/ }).count()) === 0;
    const cOut = !(await signedIn(c)) && (await tokenOf(c)) === null;
    check('cross-tab: signing-out tab is signed out', bOut);
    check('cross-tab: other signed-in tab becomes signed out', cOut, 'tokenC=' + (await tokenOf(c)) + ' marker=' + (await markerOf(c)));

    await a.waitForTimeout(5500);
    const tokenA = await tokenOf(a);
    check('cross-tab: late sign-in in tab A does not sign the user back in', !(await signedIn(a)) && tokenA === null, 'tokenA=' + tokenA + ' events=' + JSON.stringify(calls.events));
    check('cross-tab: stale sign-in clears the session cookie again', calls.signout >= 2, JSON.stringify(calls.events));
    check('cross-tab: other tabs stay signed out after late response', (await b.getByRole('button', { name: /Sign out|Signing out/ }).count()) === 0 && !(await signedIn(c)), 'tokenB=' + (await tokenOf(b)) + ' tokenC=' + (await tokenOf(c)));
    await context.close();
  }

  {
    const { context, calls } = await setup(browser, { delaySignIn: (n) => (n === 1 ? 8000 : 0) });
    const a = await context.newPage();
    await a.goto(base + '/');
    const btn = a.getByRole('button', { name: 'Sign in with Pi' });
    await btn.waitFor();
    await a.waitForTimeout(800);
    await a.evaluate(() => { window.__auto = setInterval(() => { window.__resolvers.splice(0).forEach((r) => r({ accessToken: 'late' })); }, 100); });
    await btn.click();
    await a.waitForTimeout(700);
    await a.evaluate(() => clearInterval(window.__auto));
    check('newer manual: first exchange in flight', calls.signin === 1, JSON.stringify(calls.events));

    const b = await context.newPage();
    await seedSignedIn(b, '/pricing');
    await b.getByRole('button', { name: 'Sign out' }).click();
    await b.waitForTimeout(1000);
    check('newer manual: other tab signed out', (await b.getByRole('button', { name: /Sign out|Signing out/ }).count()) === 0);

    await b.goto(base + '/');
    const btnB = b.getByRole('button', { name: 'Sign in with Pi' });
    await btnB.waitFor({ timeout: 10000 });
    await b.evaluate(() => { window.__auto = setInterval(() => { window.__resolvers.splice(0).forEach((r) => r({ accessToken: 'manual-new' })); }, 100); });
    await btnB.click();
    await b.waitForTimeout(2500);
    await b.evaluate(() => clearInterval(window.__auto));
    const signoutsAtManual = calls.signout;
    check('newer manual: manual sign-in after sign-out succeeds', (await signedIn(b)) && (await tokenOf(b)) !== null, 'tokenB=' + (await tokenOf(b)) + ' events=' + JSON.stringify(calls.events));

    await a.waitForTimeout(8000);
    const signoutsAfterManual = calls.signout - signoutsAtManual;
    check('newer manual: stale late exchange does not clear the newer session', signoutsAfterManual === 0 && (await signedIn(b)) && (await tokenOf(b)) !== null, 'extraSignouts=' + signoutsAfterManual + ' tokenB=' + (await tokenOf(b)) + ' signedInB=' + (await signedIn(b)) + ' events=' + JSON.stringify(calls.events));
    await context.close();
  }
} finally {
  await browser.close();
}
const f = results.filter((r) => !r).length;
console.log('TOTAL ' + results.length + ' PASS ' + (results.length - f) + ' FAIL ' + f);
process.exit(f ? 1 : 0);
