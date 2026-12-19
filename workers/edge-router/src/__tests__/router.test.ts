import { test } from 'node:test';
import assert from 'node:assert/strict';
import { serveFromR2 } from '../router';
import { MemoryR2Bucket } from '../memoryR2';
import { withPiSecurityHeaders } from '../securityHeaders';

async function seedSite(
  bucket: MemoryR2Bucket,
  projectId: string,
  deployId: string,
  html: string,
): Promise<void> {
  await bucket.put(`projects/${projectId}/${deployId}/index.html`, html, {
    httpMetadata: { contentType: 'text/html' },
  });
  await bucket.put(`projects/${projectId}/${deployId}/assets/app.js`, `console.log("${html}")`, {
    httpMetadata: { contentType: 'application/javascript' },
  });
  await bucket.put(
    `projects/${projectId}/active.json`,
    JSON.stringify({ projectId, deployId, slug: projectId }),
    { httpMetadata: { contentType: 'application/json' } },
  );
  await bucket.put(`slugs/${projectId.toLowerCase()}.json`, JSON.stringify({ projectId }), {
    httpMetadata: { contentType: 'application/json' },
  });
}

test('edge router serves Project A and Project B from distinct R2 prefixes', async () => {
  const bucket = new MemoryR2Bucket();
  await seedSite(bucket, 'projectA', 'deploy-a1', 'site-a');
  await seedSite(bucket, 'projectB', 'deploy-b1', 'site-b');

  const env = { BUNDLES: bucket as unknown as R2Bucket, PUBLIC_HOST_SUFFIX: 'cherri.app' };
  const a = await serveFromR2(new Request('https://edge.example/hosted/projectA/index.html'), env);
  const b = await serveFromR2(new Request('https://projectB.cherri.app/'), env);
  assert.equal(a.status, 200, await a.clone().text());
  assert.equal(b.status, 200, await b.clone().text());
  assert.equal(await a.text(), 'site-a');
  assert.equal(await b.text(), 'site-b');
});

test('edge router blocks path traversal across tenants', async () => {
  const bucket = new MemoryR2Bucket();
  await seedSite(bucket, 'projectA', 'deploy-a1', 'site-a');
  await seedSite(bucket, 'projectB', 'deploy-b1', 'site-b');
  const env = { BUNDLES: bucket as unknown as R2Bucket };

  // Node's Request constructor normalizes `..` before fetch. Pass the raw URL
  // so we prove the Worker itself rejects a cross-tenant prefix escape.
  const escaped = await serveFromR2(
    { url: 'https://edge.example/hosted/projectA/../projectB/deploy-b1/index.html' } as Request,
    env,
  );
  assert.equal(escaped.status, 400);
  assert.doesNotMatch(await escaped.text(), /site-b/);

  const encoded = await serveFromR2(
    { url: 'https://edge.example/hosted/projectA/%2e%2e/projectB/deploy-b1/index.html' } as Request,
    env,
  );
  assert.equal(encoded.status, 400);
  assert.doesNotMatch(await encoded.text(), /site-b/);
});

test('edge router responses omit X-Frame-Options and set Pi CSP', async () => {
  const bucket = new MemoryR2Bucket();
  await seedSite(bucket, 'projectA', 'deploy-a1', 'site-a');
  const raw = await serveFromR2(
    new Request('https://edge.example/hosted/projectA/'),
    { BUNDLES: bucket as unknown as R2Bucket },
  );
  const secured = withPiSecurityHeaders(raw);
  assert.equal(secured.headers.get('X-Frame-Options'), null);
  assert.match(secured.headers.get('Content-Security-Policy') || '', /sdk\.minepi\.com/);
});
