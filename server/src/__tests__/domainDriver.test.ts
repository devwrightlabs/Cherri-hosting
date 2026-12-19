/**
 * DomainDriver selection and adapter contract.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { getDomainDriver, resolveDomainDriverId } from '../services/dns/selectDriver';
import { StandaloneUrlDomainDriver, __resetStandaloneUrlDriverState } from '../services/dns/standaloneUrlDriver';
import {
  PiNetNativeDnsDomainDriver,
  __resetPiNetNativeDnsDriverState,
} from '../services/dns/piNetNativeDnsDriver';
import type { DomainDriver } from '../services/dns/driver';

function withEnv<T>(vars: Record<string, string | undefined>, fn: () => T): T {
  const prior: Record<string, string | undefined> = {};
  for (const k of Object.keys(vars)) prior[k] = process.env[k];
  for (const [k, v] of Object.entries(vars)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  try {
    return fn();
  } finally {
    for (const [k, v] of Object.entries(prior)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

function assertDriverContract(driver: DomainDriver): void {
  for (const method of ['provision', 'verify', 'getStatus', 'teardown', 'getCapabilities'] as const) {
    assert.equal(typeof driver[method], 'function', `${method} must be a function`);
  }
}

test('default DOMAIN_DRIVER is standalone-url', () => {
  withEnv({ DOMAIN_DRIVER: undefined }, () => {
    assert.equal(resolveDomainDriverId(), 'standalone-url');
    assert.equal(getDomainDriver().id, 'standalone-url');
  });
});

test('DOMAIN_DRIVER=pinet-native-dns selects the native adapter', () => {
  withEnv({ DOMAIN_DRIVER: 'pinet-native-dns' }, () => {
    assert.equal(resolveDomainDriverId(), 'pinet-native-dns');
    assert.equal(getDomainDriver().id, 'pinet-native-dns');
  });
});

test('unknown DOMAIN_DRIVER falls back to standalone-url', () => {
  withEnv({ DOMAIN_DRIVER: 'not-a-driver' }, () => {
    assert.equal(resolveDomainDriverId(), 'standalone-url');
  });
});

test('both drivers implement the DomainDriver contract', () => {
  assertDriverContract(new StandaloneUrlDomainDriver());
  assertDriverContract(new PiNetNativeDnsDomainDriver());
});

test('standalone driver provisions hosted-URL guidance without claiming DNS', async () => {
  __resetStandaloneUrlDriverState();
  const driver = new StandaloneUrlDomainDriver();
  const result = await driver.provision({
    siteId: 'site-1',
    domain: 'shop.example',
    hostedUrl: 'https://cherri.example/hosted/site-1/',
    validationKeyUrl: 'https://cherri.example/hosted/site-1/validation-key.txt',
  });
  assert.equal(result.status, 'GUIDANCE');
  assert.equal(result.driver, 'standalone-url');
  assert.ok(result.records.some((r) => r.type === 'CNAME'));
  const caps = driver.getCapabilities();
  assert.equal(caps.nativeDns, false);
  assert.equal(caps.requiresPiCoreTeam, false);
  assert.equal(caps.configured, true);
});

test('pinet-native-dns returns PENDING_CORE_TEAM when credentials are absent', async () => {
  __resetPiNetNativeDnsDriverState();
  await withEnv(
    { PINET_NATIVE_DNS_API_URL: undefined, PINET_NATIVE_DNS_API_KEY: undefined },
    async () => {
      const driver = new PiNetNativeDnsDomainDriver();
      const result = await driver.provision({
        siteId: 'site-2',
        domain: 'app.pinet.com',
        hostedUrl: 'https://cherri.example/hosted/site-2/',
        validationKeyUrl: 'https://cherri.example/hosted/site-2/validation-key.txt',
      });
      assert.equal(result.status, 'PENDING_CORE_TEAM');
      assert.equal(driver.getCapabilities().configured, false);
      assert.equal(driver.getCapabilities().nativeDns, true);
    },
  );
});
