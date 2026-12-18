/**
 * PiNet / .pi DNSLink classification and live lookup (mocked DNS-over-HTTPS).
 * No resolver traffic leaves the test.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { classifyDnslink, lookupDnslink, FetchLike } from '../services/domain/dnslinkVerify';
import { hostnameKind, pinetHostname, dnslinkForCid, dnslinkRecordName } from '../services/domain/hostnames';

const CID = 'QmTestCid123456';
const EXPECTED = dnslinkForCid(CID);

function doh(handler: (name: string) => { status: number; body: unknown } | 'throw'): FetchLike {
  return async (input) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const name = new URL(url).searchParams.get('name') ?? '';
    const result = handler(name);
    if (result === 'throw') throw new Error('socket hang up');
    return new Response(JSON.stringify(result.body), { status: result.status });
  };
}

function txtAnswer(name: string, data: string) {
  return {
    status: 200,
    body: { Status: 0, Answer: [{ name, type: 16, data: `"${data}"` }] },
  };
}

test('PiNet host is derived only from the slug', () => {
  assert.equal(pinetHostname('my-app'), 'my-app.pinet.com');
  assert.equal(hostnameKind('my-app.pinet.com'), 'PINET');
  assert.equal(hostnameKind('shop.pi'), 'PI');
  assert.equal(hostnameKind('shop.example.com'), 'CUSTOM');
  assert.equal(dnslinkRecordName('shop.pi'), '_dnslink.shop.pi');
});

test('a matching DNSLink TXT is VERIFIED for a PiNet name', async () => {
  const fetchImpl = doh((name) => (
    name === '_dnslink.my-app.pinet.com' ? txtAnswer(name, EXPECTED) : { status: 200, body: { Status: 0, Answer: [] } }
  ));
  const lookup = await lookupDnslink('my-app.pinet.com', fetchImpl);
  const result = classifyDnslink({ kind: 'PINET', expected: EXPECTED, lookup });
  assert.equal(result.status, 'VERIFIED');
});

test('a different DNSLink TXT is MISMATCH', async () => {
  const fetchImpl = doh((name) => (
    name.startsWith('_dnslink.')
      ? txtAnswer(name, 'dnslink=/ipfs/QmSomeoneElse999')
      : { status: 200, body: { Status: 0 } }
  ));
  const lookup = await lookupDnslink('shop.example.com', fetchImpl);
  const result = classifyDnslink({ kind: 'CUSTOM', expected: EXPECTED, lookup });
  assert.equal(result.status, 'MISMATCH');
});

test('NXDOMAIN on a .pi name is NOT_PUBLIC, not a failed site', async () => {
  const fetchImpl = doh(() => ({ status: 200, body: { Status: 3, Answer: [] } }));
  const lookup = await lookupDnslink('shop.pi', fetchImpl);
  const result = classifyDnslink({ kind: 'PI', expected: EXPECTED, lookup });
  assert.equal(result.status, 'NOT_PUBLIC');
  assert.match(result.detail, /Pi Network/);
});

test('NXDOMAIN on a custom domain is NOT_PUBLISHED', async () => {
  const fetchImpl = doh(() => ({ status: 200, body: { Status: 3 } }));
  const lookup = await lookupDnslink('shop.example.com', fetchImpl);
  const result = classifyDnslink({ kind: 'CUSTOM', expected: EXPECTED, lookup });
  assert.equal(result.status, 'NOT_PUBLISHED');
});

test('HTTP 429 is INDETERMINATE and is not reported as unpublished', async () => {
  const fetchImpl = doh(() => ({ status: 429, body: { Status: 0 } }));
  const lookup = await lookupDnslink('my-app.pinet.com', fetchImpl);
  const result = classifyDnslink({ kind: 'PINET', expected: EXPECTED, lookup });
  assert.equal(result.status, 'INDETERMINATE');
});

test('a network failure is INDETERMINATE', async () => {
  const fetchImpl = doh(() => 'throw');
  const lookup = await lookupDnslink('shop.example.com', fetchImpl);
  const result = classifyDnslink({ kind: 'CUSTOM', expected: EXPECTED, lookup });
  assert.equal(result.status, 'INDETERMINATE');
  assert.match(result.detail, /socket hang up/);
});

test('no CID means there is nothing to verify', () => {
  const result = classifyDnslink({
    kind: 'PINET',
    expected: null,
    lookup: { observed: [], indeterminateDetail: null },
  });
  assert.equal(result.status, 'NO_CID');
});

test('DNS-over-HTTPS requests do not carry a Cloudflare API token', async () => {
  let authorization: string | null = 'unset';
  const fetchImpl: FetchLike = async (_input, init) => {
    authorization = new Headers(init?.headers).get('authorization');
    return new Response(JSON.stringify({ Status: 3 }), { status: 200 });
  };
  await lookupDnslink('shop.pi', fetchImpl);
  assert.equal(authorization, null);
});
