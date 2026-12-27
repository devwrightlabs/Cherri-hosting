import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  SAMPLE_NEXT_VERSION,
  SAMPLE_PREVIOUS_VERSION,
  compareSiteVersions,
  readSocialPreviewTags,
  socialPreviewSnippet,
  unwrapVersionRoot,
  versionCompareReportText,
} from '../lib/siteVersionCompare';
import { liveInspectIncompleteNotice, liveResultToPastedHeaders } from '../lib/liveReadinessInspect';

const workerUrl = new URL('../../../pages/_worker.js', import.meta.url);

test('sample update reports removed page, removed validation key, broken logo, and lost social tags', () => {
  const report = compareSiteVersions(SAMPLE_PREVIOUS_VERSION, SAMPLE_NEXT_VERSION);
  assert.equal(report.status, 'regression');
  const ids = report.regressions.map((r) => r.id);
  assert.ok(ids.includes('validation-key-removed'), ids.join(','));
  assert.ok(ids.includes('pages-removed'), ids.join(','));
  assert.ok(ids.includes('new-broken-links'), ids.join(','));
  assert.ok(ids.includes('social-preview-removed'), ids.join(','));
  const social = report.regressions.find((r) => r.id === 'social-preview-removed')!;
  assert.match(social.snippet ?? '', /og:title" content="Sunrise Bakery"/);
  assert.match(social.snippet ?? '', /og:image/);
  assert.equal(report.unwrapped.previous, 'my-site');
  assert.ok(report.added.some((c) => c.path === 'contact.html'));
  assert.ok(report.removed.some((c) => c.path === 'menu.html'));
  assert.ok(report.changed.some((c) => c.path === 'css/style.css'));
});

test('identical versions, including a wrapped folder on one side, report no differences', () => {
  const report = compareSiteVersions(SAMPLE_PREVIOUS_VERSION, SAMPLE_PREVIOUS_VERSION.map((f) => ({ ...f, path: f.path.replace(/^my-site\//, '') })));
  assert.equal(report.status, 'identical');
  assert.equal(report.added.length + report.removed.length + report.changed.length, 0);
});

test('a harmless update is reported as changed without regressions', () => {
  const prev = [
    { path: 'index.html', content: '<html><head><meta name="viewport" content="width=device-width"></head><body>Hi</body></html>' },
    { path: 'validation-key.txt', content: 'k' },
  ];
  const next = [
    { path: 'index.html', content: '<html><head><meta name="viewport" content="width=device-width"></head><body>Hello</body></html>' },
    { path: 'validation-key.txt', content: 'k' },
    { path: 'about.html', content: '<html><body>About</body></html>' },
  ];
  const report = compareSiteVersions(prev, next);
  assert.equal(report.status, 'changed');
  assert.equal(report.regressions.length, 0);
  assert.equal(report.added.length, 1);
});

test('removing index.html or adding a secret file is a blocker', () => {
  const prev = [{ path: 'index.html', content: '<html></html>' }];
  const next = [{ path: 'home.html', content: '<html></html>' }, { path: '.env', content: 'TOKEN=do-not-print' }];
  const report = compareSiteVersions(prev, next);
  const ids = report.regressions.map((r) => r.id);
  assert.ok(ids.includes('index-missing'));
  assert.ok(ids.includes('secret-files-added'));
  assert.ok(report.regressions.every((r) => r.severity === 'blocker' || r.id !== 'index-missing'));
  const text = versionCompareReportText(report, { previous: 'old', next: 'new' });
  assert.doesNotMatch(text, /do-not-print/);
  assert.match(text, /\.env/);
});

test('one side missing stays in the empty state', () => {
  const report = compareSiteVersions(SAMPLE_PREVIOUS_VERSION, []);
  assert.equal(report.status, 'empty');
  assert.match(report.summary, /new version/);
  assert.equal(compareSiteVersions([], []).status, 'empty');
});

test('unwrap only removes a wrapping folder that contains index.html', () => {
  assert.equal(unwrapVersionRoot([{ path: 'dist/index.html' }, { path: 'dist/a.css' }]).removed, 'dist');
  assert.equal(unwrapVersionRoot([{ path: 'a/index.html' }, { path: 'b/x.css' }]).removed, '');
  assert.equal(unwrapVersionRoot([{ path: 'index.html' }, { path: 'css/a.css' }]).removed, '');
});

test('social tags are read from property or name and ignore empty content', () => {
  const tags = readSocialPreviewTags('<meta property="og:title" content="A"><meta name="og:image" content=""><meta content="B" property="og:description">');
  assert.equal(tags['og:title'], 'A');
  assert.equal(tags['og:description'], 'B');
  assert.equal(tags['og:image'], undefined);
});

test('viewport removal and new framing block are flagged', () => {
  const prev = [{ path: 'index.html', content: '<meta name="viewport" content="width=device-width">' }];
  const next = [
    { path: 'index.html', content: '<p>x</p>' },
    { path: '_headers', content: '/*\n  X-Frame-Options: DENY\n' },
  ];
  const ids = compareSiteVersions(prev, next).regressions.map((r) => r.id);
  assert.ok(ids.includes('viewport-removed'), ids.join(','));
  assert.ok(ids.includes('framing-blocked'), ids.join(','));
});

test('the compare tool is on the deploy page and leads with the problem', () => {
  const deploy = fs.readFileSync(fileURLToPath(new URL('../pages/Deploy.tsx', import.meta.url)), 'utf8');
  const ui = fs.readFileSync(fileURLToPath(new URL('../components/deploy/SiteVersionCompare.tsx', import.meta.url)), 'utf8');
  assert.match(deploy, /<SiteVersionCompare \/>/);
  assert.match(ui, /quietly drop a page/);
  assert.match(ui, /Try a sample comparison/);
  assert.match(ui, /Copy report/);
  assert.doesNotMatch(ui, /π/);
});

function failingBodyResponse(headers: Record<string, string>) {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode('<html>partial'));
      controller.error(new Error('connection dropped'));
    },
  });
  return new Response(stream, { status: 200, headers });
}

test('inspector marks the check incomplete when the site body fails partway', async () => {
  const worker = (await import(workerUrl.href)).default as { fetch: (req: Request, env: unknown) => Promise<Response> };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.endsWith('/validation-key.txt')) return new Response('abc', { status: 200, headers: { 'content-type': 'text/plain' } });
    return failingBodyResponse({ 'content-type': 'text/html', 'x-frame-options': 'DENY' });
  }) as typeof fetch;
  try {
    const res = await worker.fetch(new Request('https://cherri.test/api/readiness/inspect?url=' + encodeURIComponent('https://gatherroom-app.pages.dev/')), {});
    assert.equal(res.status, 200);
    const body = await res.json() as { incomplete?: boolean; headers: { xFrameOptions: string | null } };
    assert.equal(body.incomplete, true);
    assert.equal(body.headers.xFrameOptions, 'DENY');
    assert.match(liveInspectIncompleteNotice({ url: '', status: 200, headers: { csp: null, xFrameOptions: null, xRobotsTag: null, contentType: null }, validationKey: { status: 200, contentType: null, nonEmpty: true }, incomplete: body.incomplete }), /incomplete/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('inspector marks the check incomplete when validation-key.txt fails partway, and does not call it missing', async () => {
  const worker = (await import(workerUrl.href)).default as { fetch: (req: Request, env: unknown) => Promise<Response> };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.endsWith('/validation-key.txt')) return failingBodyResponse({ 'content-type': 'text/plain' });
    return new Response('<html>ok</html>', { status: 200, headers: { 'content-type': 'text/html' } });
  }) as typeof fetch;
  try {
    const res = await worker.fetch(new Request('https://cherri.test/api/readiness/inspect?url=' + encodeURIComponent('https://gatherroom-app.pages.dev/')), {});
    const body = await res.json() as { incomplete?: boolean; validationKey: { incomplete?: boolean; status: number; contentType: string | null; nonEmpty: boolean } };
    assert.equal(body.incomplete, true);
    assert.equal(body.validationKey.incomplete, true);
    const pasted = liveResultToPastedHeaders({
      url: 'https://gatherroom-app.pages.dev/',
      status: 200,
      headers: { csp: null, xFrameOptions: null, xRobotsTag: null, contentType: null },
      validationKey: body.validationKey,
      incomplete: body.incomplete,
    });
    assert.doesNotMatch(pasted, /validation-key/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('a fully read inspection is not marked incomplete', async () => {
  const worker = (await import(workerUrl.href)).default as { fetch: (req: Request, env: unknown) => Promise<Response> };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => new Response('<html>ok</html>', { status: 200, headers: { 'content-type': 'text/html' } })) as typeof fetch;
  try {
    const res = await worker.fetch(new Request('https://cherri.test/api/readiness/inspect?url=' + encodeURIComponent('https://gatherroom-app.pages.dev/')), {});
    const body = await res.json() as { incomplete?: boolean };
    assert.equal(body.incomplete, false);
    assert.equal(liveInspectIncompleteNotice({ url: '', status: 200, headers: { csp: null, xFrameOptions: null, xRobotsTag: null, contentType: null }, validationKey: { status: 200, contentType: null, nonEmpty: true }, incomplete: false }), '');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('quoted meta values keep < and >, and entities are decoded once for the restore snippet', () => {
  const lt = readSocialPreviewTags('<meta property="og:title" content="A < B">');
  assert.equal(lt['og:title'], 'A < B');
  assert.equal(socialPreviewSnippet(lt, ['og:title']), '<meta property="og:title" content="A &lt; B" />');

  const gt = readSocialPreviewTags('<meta property="og:title" content="A > B"><meta property="og:image" content="cover.png">');
  assert.equal(gt['og:title'], 'A > B');
  assert.equal(gt['og:image'], 'cover.png');
  assert.equal(socialPreviewSnippet(gt, ['og:title']), '<meta property="og:title" content="A &gt; B" />');

  const encoded = readSocialPreviewTags('<meta property="og:title" content="A &lt; B &amp; C">');
  assert.equal(encoded['og:title'], 'A < B & C');
  assert.equal(socialPreviewSnippet(encoded, ['og:title']), '<meta property="og:title" content="A &lt; B &amp; C" />');

  const twice = readSocialPreviewTags('<meta property="og:description" content="Tom &amp;lt; Jerry">');
  assert.equal(twice['og:description'], 'Tom &lt; Jerry');
  assert.equal(socialPreviewSnippet(twice, ['og:description']), '<meta property="og:description" content="Tom &amp;lt; Jerry" />');

  const single = readSocialPreviewTags("<meta property='og:title' content='Say \"hi\" > there'>");
  assert.equal(single['og:title'], 'Say "hi" > there');
});

test('restore snippet for a removed social tag keeps a quoted value that contains <', () => {
  const prev = [{ path: 'index.html', content: '<html><head><meta name="viewport" content="width=device-width"><meta property="og:title" content="Bread < Butter"></head><body>Hi</body></html>' }];
  const next = [{ path: 'index.html', content: '<html><head><meta name="viewport" content="width=device-width"></head><body>Hi</body></html>' }];
  const report = compareSiteVersions(prev, next);
  const social = report.regressions.find((r) => r.id === 'social-preview-removed');
  assert.ok(social, report.regressions.map((r) => r.id).join(','));
  assert.equal(social?.snippet, '<meta property="og:title" content="Bread &lt; Butter" />');
});

test('incomplete notice names both the site and validation-key.txt when both stop partway', async () => {
  const worker = (await import(workerUrl.href)).default as { fetch: (req: Request, env: unknown) => Promise<Response> };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => failingBodyResponse({ 'content-type': 'text/html' })) as typeof fetch;
  try {
    const res = await worker.fetch(new Request('https://cherri.test/api/readiness/inspect?url=' + encodeURIComponent('https://gatherroom-app.pages.dev/')), {});
    const body = await res.json() as { incomplete?: boolean; siteIncomplete?: boolean; validationKey: { incomplete?: boolean; status: number; contentType: string | null; nonEmpty: boolean } };
    assert.equal(body.incomplete, true);
    assert.equal(body.siteIncomplete, true);
    assert.equal(body.validationKey.incomplete, true);
    const notice = liveInspectIncompleteNotice({
      url: '',
      status: 200,
      headers: { csp: null, xFrameOptions: null, xRobotsTag: null, contentType: null },
      validationKey: body.validationKey,
      incomplete: body.incomplete,
      siteIncomplete: body.siteIncomplete,
    });
    assert.match(notice, /The site and \/validation-key\.txt stopped downloading partway/);
  } finally {
    globalThis.fetch = originalFetch;
  }

  const siteOnly = liveInspectIncompleteNotice({
    url: '', status: 200,
    headers: { csp: null, xFrameOptions: null, xRobotsTag: null, contentType: null },
    validationKey: { status: 200, contentType: null, nonEmpty: true, incomplete: false },
    incomplete: true,
    siteIncomplete: true,
  });
  assert.match(siteOnly, /^The site stopped downloading partway/);
  assert.doesNotMatch(siteOnly, /validation-key/);

  const keyOnly = liveInspectIncompleteNotice({
    url: '', status: 200,
    headers: { csp: null, xFrameOptions: null, xRobotsTag: null, contentType: null },
    validationKey: { status: 200, contentType: null, nonEmpty: true, incomplete: true },
    incomplete: true,
    siteIncomplete: false,
  });
  assert.match(keyOnly, /^\/validation-key\.txt stopped downloading partway/);
  assert.doesNotMatch(keyOnly, /The site and/);
});

test('text files over 2 MB are reported as compared by file size only', () => {
  const big = 2 * 1024 * 1024 + 1;
  const report = compareSiteVersions(
    [{ path: 'index.html', content: '<p>Hi</p>', size: 9 }, { path: 'app.js', size: big }],
    [{ path: 'index.html', content: '<p>Hi</p>', size: 9 }, { path: 'app.js', size: big }],
  );
  assert.ok(report.notes.some((n) => /text file over 2 MB compared by file size only/.test(n)), report.notes.join(' | '));

  const small = compareSiteVersions(
    [{ path: 'index.html', content: '<p>Hi</p>' }, { path: 'logo.png', size: 10 }],
    [{ path: 'index.html', content: '<p>Hi</p>' }, { path: 'logo.png', size: 12 }],
  );
  assert.ok(small.notes.some((n) => /compared by file size only/.test(n)));
  assert.ok(!small.notes.some((n) => /text files? over 2 MB/.test(n)), small.notes.join(' | '));
});

test('closed comments still hide social tags, and an unclosed comment keeps the text after it', () => {
  const closed = readSocialPreviewTags('<!-- <meta property="og:title" content="Hidden"> --><meta property="og:image" content="cover.png">');
  assert.equal(closed['og:title'], undefined);
  assert.equal(closed['og:image'], 'cover.png');

  const unclosed = readSocialPreviewTags('<meta property="og:title" content="Kept"><!-- <meta property="og:image" content="Still here">');
  assert.equal(unclosed['og:title'], 'Kept');
  assert.equal(unclosed['og:image'], 'Still here');
});

function unclosedComments(count: number): string {
  return '<meta property="og:title" content="Before">' + '<!--'.repeat(count);
}

function scanMs(html: string): number {
  const started = performance.now();
  const tags = readSocialPreviewTags(html);
  const elapsed = performance.now() - started;
  assert.equal(tags['og:title'], 'Before');
  return elapsed;
}

/** Best of a few runs, so one scheduling pause on a busy machine does not decide the result. */
function bestScanMs(html: string, runs: number): number {
  let best = Infinity;
  for (let run = 0; run < runs; run += 1) best = Math.min(best, scanMs(html));
  return best;
}

test('a large file of unclosed comments is scanned in linear time', () => {
  const small = unclosedComments(25_000);
  const large = unclosedComments(100_000);
  assert.ok(large.length >= 400_000);
  // Compare how time grows when the input grows 4x, instead of a fixed millisecond budget.
  // A busy machine slows both runs, so the ratio stays stable. Linear growth is about 4x;
  // the old regex grew about 16x (about 1.3 s at 25,000 comments and about 22 s at 100,000).
  scanMs(small);
  let ratio = Infinity;
  let smallMs = 0;
  let largeMs = 0;
  for (let attempt = 0; attempt < 3 && ratio >= 8; attempt += 1) {
    smallMs = bestScanMs(small, 5);
    largeMs = scanMs(large);
    // Only repeat the large scan while it is still cheap. A quadratic scan is already slow once.
    if (largeMs < 250) largeMs = Math.min(largeMs, bestScanMs(large, 4));
    ratio = largeMs / Math.max(smallMs, 0.05);
    // A slow large scan with a quadratic ratio is the failure itself, so do not retry it.
    if (largeMs >= 250) break;
  }
  assert.ok(
    ratio < 8,
    'comment scan grew ' + ratio.toFixed(1) + 'x when the input grew 4x (' + smallMs.toFixed(2) + ' ms -> ' + largeMs.toFixed(2) + ' ms)',
  );
  // Loose ceiling only catches a scan that is slow in absolute terms. Linear scans finish in a few ms.
  assert.ok(largeMs < 15_000, 'comment scan took ' + largeMs.toFixed(0) + ' ms');
});

test('restore snippet escapes single quotes in a social preview value', () => {
  const tags = readSocialPreviewTags("<meta property=\"og:title\" content=\"Ann's shop\">");
  assert.equal(tags['og:title'], "Ann's shop");
  assert.equal(socialPreviewSnippet(tags, ['og:title']), '<meta property="og:title" content="Ann&#39;s shop" />');
});

const page = (body: string) => '<!doctype html><html><head><meta name="viewport" content="width=device-width"></head><body>' + body + '</body></html>';

test('removing pi-app-validation.txt is reported even when validation-key.txt stays', () => {
  const previous = [
    { path: 'index.html', content: page('Old') },
    { path: 'validation-key.txt', content: 'sample-key' },
    { path: 'pi-app-validation.txt', content: 'sample-key' },
  ];
  const next = [
    { path: 'index.html', content: page('New') },
    { path: 'validation-key.txt', content: 'sample-key' },
  ];
  const report = compareSiteVersions(previous, next);
  const ids = report.regressions.map((r) => r.id);
  assert.ok(ids.includes('pi-app-validation-removed'), ids.join(','));
  assert.ok(!ids.includes('validation-key-removed'), ids.join(','));
  const found = report.regressions.find((r) => r.id === 'pi-app-validation-removed');
  assert.match(found?.fix ?? '', /pi-app-validation\.txt/);
  assert.equal(report.status, 'regression');
});

test('mismatched validation files in the new version are reported without printing the key', () => {
  const previous = [
    { path: 'index.html', content: page('Old') },
    { path: 'validation-key.txt', content: 'sample-key' },
    { path: 'pi-app-validation.txt', content: 'sample-key' },
  ];
  const next = [
    { path: 'index.html', content: page('New') },
    { path: 'validation-key.txt', content: 'sample-key' },
    { path: 'pi-app-validation.txt', content: 'other-key' },
  ];
  const report = compareSiteVersions(previous, next);
  const ids = report.regressions.map((r) => r.id);
  assert.ok(ids.includes('validation-files-differ'), ids.join(','));
  assert.ok(!ids.includes('pi-app-validation-changed'), ids.join(','));
  const text = versionCompareReportText(report, { previous: 'old', next: 'new' });
  assert.doesNotMatch(text, /sample-key|other-key/);
});

test('matching validation mirrors do not add a problem, and adding the mirror is an improvement', () => {
  const previous = [
    { path: 'index.html', content: page('Old') },
    { path: 'validation-key.txt', content: 'sample-key' },
  ];
  const next = [
    { path: 'index.html', content: page('New') },
    { path: 'validation-key.txt', content: 'sample-key' },
    { path: 'pi-app-validation.txt', content: 'sample-key' },
  ];
  const report = compareSiteVersions(previous, next);
  const ids = report.regressions.map((r) => r.id);
  assert.ok(!ids.some((id) => id.startsWith('pi-app-validation') || id === 'validation-files-differ'), ids.join(','));
  assert.ok(report.improvements.includes('pi-app-validation.txt added.'), report.improvements.join(' | '));

  const same = compareSiteVersions(next, next.map((f) => ({ ...f })));
  assert.equal(same.status, 'identical');
  assert.equal(same.regressions.length, 0);
});

test('a changed pi-app-validation.txt that still matches validation-key.txt is reported once', () => {
  const previous = [
    { path: 'index.html', content: page('Old') },
    { path: 'validation-key.txt', content: 'sample-key' },
    { path: 'pi-app-validation.txt', content: 'sample-key' },
  ];
  const next = [
    { path: 'index.html', content: page('Old') },
    { path: 'validation-key.txt', content: 'rotated-key' },
    { path: 'pi-app-validation.txt', content: 'rotated-key' },
  ];
  const ids = compareSiteVersions(previous, next).regressions.map((r) => r.id);
  assert.ok(ids.includes('pi-app-validation-changed'), ids.join(','));
  assert.ok(!ids.includes('validation-files-differ'), ids.join(','));
});
