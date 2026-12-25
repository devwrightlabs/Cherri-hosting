import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.join(__dirname, '..');

function read(rel: string): string {
  return fs.readFileSync(path.join(root, rel), 'utf8');
}

test('index.html loads the Pi SDK from sdk.minepi.com', () => {
  const html = fs.readFileSync(path.join(root, '..', 'index.html'), 'utf8');
  assert.match(html, /<script src="https:\/\/sdk\.minepi\.com\/pi-sdk\.js"><\/script>/);
});

test('Pi.init is sandbox-aware: sandbox: true only inside sandbox.minepi.com', () => {
  const src = read('providers/PiSDKProvider.tsx');
  // Both init call sites go through the sandbox-aware options helper.
  assert.match(src, /window\.Pi!\.init\(piInitOptions\(\)\)/);
  assert.match(src, /window\.Pi\.init\(piInitOptions\(\)\)/);
  assert.equal(/init\(\{\s*version/.test(src), false, 'no hardcoded Pi.init options');

  const helper = read('lib/piSandbox.ts');
  assert.match(helper, /ancestorOrigins/);
  assert.match(helper, /document\.referrer/);
  assert.match(helper, /window\.location\.hostname === 'sandbox\.minepi\.com'/);
  assert.match(helper, /catch/);
  assert.match(helper, /\{ version: '2\.0', sandbox: true \}/);
});

type Win = { location: { hostname: string; ancestorOrigins?: ArrayLike<string> } };
function withEnv<T>(win: Win, referrer: string, fn: () => T): T {
  const g = globalThis as unknown as { window?: unknown; document?: unknown };
  const prevW = g.window;
  const prevD = g.document;
  g.window = win;
  g.document = { referrer };
  try {
    return fn();
  } finally {
    g.window = prevW;
    g.document = prevD;
  }
}

test('piInitOptions passes { version: 2.0, sandbox: true } only inside sandbox.minepi.com', async () => {
  const { piInitOptions, isPiSandbox } = await import('../lib/piSandbox');

  // ancestorOrigins (Developer Portal iframe)
  withEnv({ location: { hostname: 'cherri-hosting-app.pages.dev', ancestorOrigins: ['https://sandbox.minepi.com'] } }, '', () => {
    assert.equal(isPiSandbox(), true);
    const opts = piInitOptions();
    assert.deepEqual(opts, { version: '2.0', sandbox: true });
  });

  // referrer
  withEnv({ location: { hostname: 'cherri-hosting-app.pages.dev' } }, 'https://sandbox.minepi.com/app/cherri', () => {
    assert.deepEqual(piInitOptions(), { version: '2.0', sandbox: true });
  });

  // hostname
  withEnv({ location: { hostname: 'sandbox.minepi.com' } }, '', () => {
    assert.deepEqual(piInitOptions(), { version: '2.0', sandbox: true });
  });

  // Everywhere else: no sandbox key at all.
  for (const [host, ancestors, ref] of [
    ['cherri-hosting-app.pages.dev', [], ''],
    ['cherri-hosting-app.pages.dev', ['https://minepi.com'], 'https://minepi.com/'],
    ['app.pinet.com', ['https://app.pinet.com'], ''],
  ] as [string, string[], string][]) {
    withEnv({ location: { hostname: host, ancestorOrigins: ancestors } }, ref, () => {
      const opts = piInitOptions();
      assert.deepEqual(opts, { version: '2.0' });
      assert.equal(Object.prototype.hasOwnProperty.call(opts, 'sandbox'), false);
    });
  }

  // Cross-origin security errors are swallowed -> not sandbox.
  const throwing = {
    location: {
      hostname: 'cherri-hosting-app.pages.dev',
      get ancestorOrigins(): ArrayLike<string> {
        throw new Error('SecurityError');
      },
    },
  };
  withEnv(throwing, '', () => {
    assert.deepEqual(piInitOptions(), { version: '2.0' });
  });
});

test('client runtime has no Pi App Studio backend references', () => {
  const files = ['providers/PiSDKProvider.tsx', 'providers/AuthProvider.tsx', 'lib/api.ts', 'lib/piSandbox.ts'];
  for (const f of files) {
    assert.equal(read(f).includes('piappengine.com'), false, f);
    assert.equal(read(f).includes('appstudio-u7cm9zhmha0ruwv8'), false, f);
  }
});

test('login keeps only the Pi accessToken and does not post uid or username', () => {
  const auth = read('providers/AuthProvider.tsx');
  const api = read('lib/api.ts');
  assert.match(auth, /authenticate\(\s*\['username'\]/);
  assert.match(auth, /const \{ accessToken \} = authResult/);
  assert.equal(auth.includes('piUser.username'), false);
  assert.match(api, /signIn: \(accessToken: string\)/);
  assert.match(api, /\{ accessToken \}/);
  assert.equal(api.includes('username'), false);
});

test('client has no email, password, Google, Gmail, or magic-link sign-in', () => {
  const files = [
    'providers/AuthProvider.tsx',
    'components/PiAuth.tsx',
    'pages/Landing.tsx',
    'lib/api.ts',
  ];
  const blob = files.map(read).join('\n').toLowerCase();
  for (const needle of ['type="password"', 'sign in with google', 'gmail', 'magic link', 'magic-link']) {
    assert.equal(blob.includes(needle), false, `found non-Pi auth: ${needle}`);
  }
});
