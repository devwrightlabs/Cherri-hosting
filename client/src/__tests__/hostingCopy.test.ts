import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEPLOY_PROGRESS_STEPS,
  HOSTING_ENGINE_BADGE,
  IPFS_ADDON_EXPLANATION,
  IPFS_ADDON_LABEL,
  rollbackLabel,
} from '../lib/hostingCopy';

const BANNED = [
  'unlock',
  'unleash',
  'elevate',
  'seamless',
  'supercharge',
  'next-level',
  'effortless',
];

test('hosting engine badge names Cloudflare as the default', () => {
  assert.match(HOSTING_ENGINE_BADGE, /Cloudflare Edge/);
  assert.match(HOSTING_ENGINE_BADGE, /Default/);
});

test('IPFS add-on copy uses concrete verbs and explains the optional pin', () => {
  assert.equal(IPFS_ADDON_LABEL, 'Enable IPFS add-on');
  assert.match(IPFS_ADDON_EXPLANATION, /Cloudflare Edge/);
  assert.match(IPFS_ADDON_EXPLANATION, /optional|only if|Turn on/i);
});

test('deploy progress steps match the Cloudflare publish sequence', () => {
  assert.deepEqual([...DEPLOY_PROGRESS_STEPS], [
    'Validating',
    'Uploading to Cloudflare Edge',
    'Live',
  ]);
});

test('rollback label names the target version', () => {
  assert.equal(rollbackLabel(2), 'Roll back to v2');
});

test('updated hosting copy avoids banned buzzwords', () => {
  const blob = [
    HOSTING_ENGINE_BADGE,
    IPFS_ADDON_LABEL,
    IPFS_ADDON_EXPLANATION,
    ...DEPLOY_PROGRESS_STEPS,
    rollbackLabel(3),
  ]
    .join(' ')
    .toLowerCase();
  for (const word of BANNED) {
    assert.equal(blob.includes(word), false, `banned word present: ${word}`);
  }
});
