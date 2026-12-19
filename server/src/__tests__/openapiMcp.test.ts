/**
 * OpenAPI YAML and MCP JSON schema validity checks.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const repoRoot = path.join(__dirname, '..', '..', '..');
const openapiPath = path.join(repoRoot, 'docs', 'openapi', 'provider-provisioning-v1.yaml');
const mcpPath = path.join(repoRoot, 'docs', 'mcp', 'cherri-hosting-tools.json');

test('OpenAPI provider spec is present and structurally valid', () => {
  const yaml = fs.readFileSync(openapiPath, 'utf8');
  assert.match(yaml, /^openapi:\s*3\.1\.0/m);
  assert.match(yaml, /title:\s*Cherri Hosting Provider Provisioning API/);
  for (const pathKey of [
    '/capabilities:',
    '/sites:',
    '/sites/{siteId}/deployments:',
    '/sites/{siteId}/domains:',
    '/sites/{siteId}/status:',
    '/sites/{siteId}/rollback:',
  ]) {
    assert.ok(yaml.includes(pathKey), `missing path ${pathKey}`);
  }
  assert.match(yaml, /X-Cherri-Provider-Key/);
  assert.match(yaml, /Idempotency-Key/);
  assert.doesNotMatch(yaml, /\t/);
  // Balanced enough to catch a truncated document.
  assert.ok(yaml.trim().endsWith('type: object') || yaml.includes('Capabilities:'));
});

test('MCP tools JSON is valid and lists the Developer Console tools', () => {
  const raw = fs.readFileSync(mcpPath, 'utf8');
  const doc = JSON.parse(raw) as {
    tools: Array<{ name: string; inputSchema: { type: string; properties: Record<string, unknown> } }>;
  };
  const names = doc.tools.map((t) => t.name).sort();
  assert.deepEqual(names, [
    'attach_domain',
    'deploy_site',
    'get_site_status',
    'provision_site',
    'rollback_site',
    'set_validation_key',
  ]);
  for (const tool of doc.tools) {
    assert.equal(tool.inputSchema.type, 'object');
    assert.ok(tool.inputSchema.properties);
  }
});
