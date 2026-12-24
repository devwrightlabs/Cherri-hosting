import React from 'react';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import NotFound from '../pages/NotFound';
import { RouteErrorScreen, routeErrorElement } from '../pages/RouteError';

const root = path.join(__dirname, '..', '..');

function read(rel: string): string {
  return fs.readFileSync(path.join(root, rel), 'utf8');
}

test('router registers a branded catch-all and errorElement', () => {
  const app = read('src/App.tsx');
  assert.match(app, /errorElement/);
  assert.match(app, /path:\s*'\*'/);
  assert.match(app, /NotFound/);
  assert.equal(app.includes('Unexpected Application Error'), false);
});

test('unknown routes render a branded 404 with a home CTA', () => {
  const page = read('src/pages/NotFound.tsx');
  assert.match(page, /max-w-\[430px\]/);
  assert.match(page, /overflow-x-hidden/);
  assert.match(page, /mx-auto/);
  assert.match(page, /px-4/);
  assert.match(page, /bg-surface-950/);
  assert.match(page, /bg-\[#0FB5AE\]/);
  assert.match(page, /text-\[#0F1117\]/);
  assert.match(page, /min-h-\[48px\]/);
  assert.match(page, /min-w-\[44px\]/);
  assert.doesNotMatch(page, /<Button[\s>/]/);
  assert.doesNotMatch(page, /<button[\s>/]/);
  assert.doesNotMatch(page, /Unexpected Application Error/);
  assert.doesNotMatch(page, /Hey developer/);
});

test('route errors use a branded errorElement instead of the React Router default', () => {
  const page = read('src/pages/RouteError.tsx');
  assert.match(page, /useRouteError/);
  assert.match(page, /max-w-\[430px\]/);
  assert.match(page, /mx-auto/);
  assert.match(page, /overflow-x-hidden/);
  assert.match(page, /bg-\[#0FB5AE\]/);
  assert.match(page, /text-\[#0F1117\]/);
  assert.doesNotMatch(page, /<Button[\s>/]/);
  assert.doesNotMatch(page, /<button[\s>/]/);
  assert.doesNotMatch(page, /Unexpected Application Error/);
  assert.doesNotMatch(page, /Hey developer/);
});

const INTERACTIVE = new Set(['a', 'button']);
const VOID_TAGS = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'param',
  'source',
  'track',
  'wbr',
]);

function assertNoNestedInteractive(html: string, label: string) {
  const tagRe = /<\/?([a-zA-Z][\w:-]*)\b[^>]*?>/g;
  const stack: string[] = [];
  for (const match of html.matchAll(tagRe)) {
    const raw = match[0];
    const name = match[1].toLowerCase();
    if (raw.startsWith('</')) {
      const idx = stack.lastIndexOf(name);
      if (idx >= 0) stack.splice(idx, 1);
      continue;
    }
    if (INTERACTIVE.has(name)) {
      const ancestor = stack.find((open) => INTERACTIVE.has(open));
      assert.equal(ancestor, undefined, `${label}: <${name}> is nested inside <${ancestor}>`);
    }
    const selfClosing = raw.endsWith('/>') || VOID_TAGS.has(name);
    if (!selfClosing) stack.push(name);
  }
  assert.equal(html.includes('<button'), false, `${label} rendered a <button>`);
}

function renderedAnchors(html: string): { attrs: string; text: string }[] {
  const anchors: { attrs: string; text: string }[] = [];
  for (const match of html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/g)) {
    anchors.push({
      attrs: match[1],
      text: match[2].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim(),
    });
  }
  return anchors;
}

function classOf(attrs: string): string {
  return attrs.match(/\bclass="([^"]*)"/)?.[1] ?? '';
}

function assertThumbZoneRecovery(html: string, label: string) {
  assertNoNestedInteractive(html, label);
  assert.ok(html.includes('mx-auto'), `${label} is centered`);
  assert.ok(html.includes('max-w-[430px]'), `${label} stays within 430px`);
  assert.ok(html.includes('px-4'), `${label} has balanced horizontal padding`);
  assert.ok(html.includes('overflow-x-hidden'), `${label} clips horizontal overflow`);
  assert.ok(html.includes('bg-surface-950'), `${label} sits on #0F1117`);
  assert.equal(html.split('bg-[#0FB5AE]').length - 1, 1, `${label} has one teal primary CTA`);

  const links = renderedAnchors(html);
  const primary = links.filter((link) => link.text === 'Back to home');
  const secondary = links.filter((link) => link.text === 'Open dashboard');
  assert.equal(primary.length, 1, `${label} primary CTA`);
  assert.equal(secondary.length, 1, `${label} quiet secondary action`);

  const primaryClass = classOf(primary[0].attrs);
  const secondaryClass = classOf(secondary[0].attrs);
  assert.match(primary[0].attrs, /\bhref="\/"/);
  assert.match(secondary[0].attrs, /\bhref="\/dashboard"/);
  assert.ok(primaryClass.includes('bg-[#0FB5AE]'), primaryClass);
  assert.ok(primaryClass.includes('text-[#0F1117]'), primaryClass);
  assert.ok(primaryClass.includes('min-h-[48px]'), primaryClass);
  assert.ok(primaryClass.includes('min-w-[44px]'), primaryClass);
  assert.ok(primaryClass.includes('w-full'), primaryClass);
  assert.ok(secondaryClass.includes('underline'), secondaryClass);
  for (const boxed of ['bg-', 'border', 'rounded', 'shadow', 'w-full']) {
    assert.equal(
      secondaryClass.includes(boxed),
      false,
      `${label} secondary is a quiet text action, found ${boxed} in ${secondaryClass}`,
    );
  }
}

function renderInRouter(node: React.ReactElement): string {
  return renderToStaticMarkup(React.createElement(MemoryRouter, null, node));
}

test('NotFound renders one thumb-zone CTA and a quiet text action with valid HTML', () => {
  const html = renderInRouter(React.createElement(NotFound));
  assert.match(html, /Page not found/);
  assertThumbZoneRecovery(html, 'NotFound');
});

test('RouteError renders one thumb-zone CTA and a quiet text action with valid HTML', () => {
  const generic = renderInRouter(React.createElement(RouteErrorScreen));
  assert.match(generic, /This screen could not load/);
  assertThumbZoneRecovery(generic, 'RouteError');

  const notFound = renderInRouter(
    routeErrorElement({
      status: 404,
      statusText: 'Not Found',
      internal: true,
      data: 'Not Found',
    }),
  );
  assert.match(notFound, /Page not found/);
  assertThumbZoneRecovery(notFound, 'RouteError 404');
});

test('/refund renders or redirects to the dated refund policy', () => {
  const app = read('src/App.tsx');
  const legal = read('src/pages/Legal.tsx');
  const refund = read('src/legal/refund-policy.md');
  assert.match(app, /path:\s*'\/refund'/);
  assert.match(app, /path:\s*'\/refunds'/);
  assert.match(refund, /Last updated|Effective/);
  assert.match(legal, /Refunds|refund-policy\.md/);
});

test('/new routes to the deploy flow or a branded 404', () => {
  const app = read('src/App.tsx');
  assert.match(app, /path:\s*'\/new'/);
  assert.match(app, /\/deploy|\/projects|NotFound/);
});

test('site footer shows Terms, Privacy, and the refund policy together', () => {
  const landing = read('src/pages/Landing.tsx');
  const legal = read('src/pages/Legal.tsx');
  for (const src of [landing, legal]) {
    assert.match(src, /to="\/terms"|to='\/terms'/);
    assert.match(src, /to="\/privacy"|to='\/privacy'/);
    assert.match(src, /to="\/refunds"|to='\/refunds'|to="\/refund"|to='\/refund'/);
  }
});

test('mobile dashboard keeps the floating deploy button clear of page content', () => {
  const shell = read('src/components/AppShell.tsx');
  const dashboard = read('src/pages/Dashboard.tsx');
  const tabs = read('src/components/BottomTabBar.tsx');
  assert.match(dashboard, /AppShell/);
  assert.match(shell, /pb-24|pb-\[calc\(6rem\+env\(safe-area-inset-bottom\)\)\]|pb-\[calc\(6rem\+env\(safe-area-inset-bottom,0px\)\)\]/);
  assert.match(shell, /max-w-\[430px\]/);
  assert.match(shell, /mx-auto/);
  assert.match(shell, /overflow-x-hidden/);
  assert.match(tabs, /mx-auto/);
  assert.match(tabs, /pt-5/);
  assert.match(tabs, /w-12 h-12|min-h-\[44px\]|min-w-\[44px\]/);
  assert.match(tabs, /aria-label="Deploy to Cloudflare"/);
});
