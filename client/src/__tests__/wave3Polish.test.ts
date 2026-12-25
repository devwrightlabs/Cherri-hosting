import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.join(__dirname, '..', '..');
const repo = path.join(root, '..');

function read(rel: string): string {
  return fs.readFileSync(path.join(root, rel), 'utf8');
}

test('public /support renders for signed-out visitors and tickets when signed in', () => {
  const app = read('src/App.tsx');
  assert.match(app, /path:\s*'\/support',\s*element:\s*<SupportRoute \/>/);
  const route = read('src/components/SupportRoute.tsx');
  assert.match(route, /isAuthenticated \? <SupportList \/> : <PublicSupport \/>/);
  const pub = read('src/pages/PublicSupport.tsx');
  assert.match(pub, /Sign in with Pi/);
  assert.match(pub, /max-w-\[430px\]/);
  assert.match(pub, /mx-auto/);
  assert.doesNotMatch(pub, /<a[^>]*>\s*<button/);
});

test('signed-out /templates and /deploy show an in-place sign-in prompt that keeps the redirect', () => {
  const guard = read('src/components/ProtectedRoute.tsx');
  assert.match(guard, /PROMPT_ROUTES = new Set\(\['\/templates', '\/deploy'\]\)/);
  assert.match(guard, /rememberAuthRedirect\(returnTo\);[\s\S]*PROMPT_ROUTES\.has\(path\)[\s\S]*<SignInPrompt \/>/);
  const prompt = read('src/components/SignInPrompt.tsx');
  assert.match(prompt, /rememberAuthRedirect\(returnTo\)/);
  assert.match(prompt, /Sign in with Pi/);
  assert.equal((prompt.match(/Sign in with Pi/g) ?? []).length, 1);
  assert.match(prompt, /\/templates/);
  assert.match(prompt, /\/deploy/);
});

test('index.html allows pinch zoom and ships OG/Twitter meta with a non-Pi favicon', () => {
  const html = read('index.html');
  assert.doesNotMatch(html, /maximum-scale/);
  assert.doesNotMatch(html, /user-scalable\s*=\s*no/);
  for (const tag of ['og:title', 'og:description', 'og:type', 'og:url', 'og:image', 'og:site_name', 'twitter:card', 'twitter:title', 'twitter:description', 'twitter:image']) {
    assert.ok(html.includes(tag), tag);
  }
  assert.match(html, /name="description"/);
  assert.match(html, /href="\/favicon\.ico"/);
  assert.doesNotMatch(html, /favicon\.svg/);
});

test('favicon.ico is a real multi-size ICO and og-image.png is 1200x630', () => {
  const ico = fs.readFileSync(path.join(root, 'public', 'favicon.ico'));
  assert.equal(ico.readUInt16LE(0), 0);
  assert.equal(ico.readUInt16LE(2), 1);
  const count = ico.readUInt16LE(4);
  assert.ok(count >= 2, 'multi-size ico');
  const sizes = new Set<number>();
  for (let i = 0; i < count; i++) sizes.add(ico[6 + i * 16] || 256);
  assert.ok(sizes.has(16) && sizes.has(32));

  const png = fs.readFileSync(path.join(root, 'public', 'og-image.png'));
  assert.equal(png.subarray(1, 4).toString('ascii'), 'PNG');
  assert.equal(png.readUInt32BE(16), 1200);
  assert.equal(png.readUInt32BE(20), 630);
});

test('/validation-key.txt mirrors the public /pi-app-validation.txt bytes', () => {
  const a = fs.readFileSync(path.join(root, 'public', 'pi-app-validation.txt'));
  const b = fs.readFileSync(path.join(root, 'public', 'validation-key.txt'));
  assert.ok(a.equals(b));
  const headers = read('public/_headers');
  assert.match(headers, /\/validation-key\.txt[\s\S]*Content-Type: text\/plain/);
  assert.match(headers, /X-Content-Type-Options: nosniff/);
  assert.match(headers, /Permissions-Policy: camera=\(\), microphone=\(\), geolocation=\(\), payment=\(\)/);
  assert.doesNotMatch(headers, /X-Frame-Options/i);
  const csp = headers.match(/script-src[^;]*/)?.[0] ?? '';
  assert.doesNotMatch(csp, /unsafe-inline/);
});

test('no sub-12px text utility classes remain in client source', () => {
  const offenders: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(tsx|ts|css)$/.test(entry.name)) {
        const text = fs.readFileSync(full, 'utf8');
        if (/text-\[(?:[0-9]|1[01])(?:\.[0-9]+)?px\]/.test(text)) offenders.push(path.relative(root, full));
      }
    }
  };
  walk(path.join(root, 'src'));
  assert.deepEqual(offenders, []);
  assert.match(read('src/pages/NotFound.tsx'), /text-\[12px\][^"]*">404</);
});

test('Pages worker returns real 404 for unknown routes and keeps known routes at 200', () => {
  const worker = fs.readFileSync(path.join(repo, 'pages', '_worker.js'), 'utf8');
  assert.match(worker, /spaShell\(req, env, 404\)/);
  assert.match(worker, /isKnownSpaRoute/);
  assert.match(worker, /'\/support'/);
  assert.match(worker, /'\/templates'/);
  assert.match(worker, /'\/deploy'/);
  assert.match(worker, /flags: \{\}, degraded: true/);
  assert.doesNotMatch(worker, /X-Frame-Options'\s*,\s*'[^']/);
});
