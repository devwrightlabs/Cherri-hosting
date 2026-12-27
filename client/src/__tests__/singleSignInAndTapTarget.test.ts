import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const landing = fs.readFileSync(path.join(__dirname, '..', 'pages', 'Landing.tsx'), 'utf8');
const css = fs.readFileSync(path.join(__dirname, '..', 'index.css'), 'utf8');
const skip = fs.readFileSync(path.join(__dirname, '..', 'components', 'SkipLink.tsx'), 'utf8');

test('homepage source has exactly one "Sign in with Pi" control', () => {
  const matches = landing.match(/Sign in with Pi/g) ?? [];
  assert.equal(matches.length, 1, 'Landing.tsx must contain exactly one "Sign in with Pi"');
  const heroStart = landing.indexOf('mt-8 flex flex-col gap-3 sm:flex-row sm:justify-center');
  assert.ok(heroStart > 0, 'hero CTA row exists');
  const hero = landing.slice(heroStart, landing.indexOf('{error &&', heroStart));
  assert.match(hero, />\s*Sign in with Pi\s*</);
});

test('landing plan cards use "Explore plans" instead of repeating "Sign in with Pi"', () => {
  const tier = landing.slice(landing.indexOf('function TierContent'));
  assert.match(tier, />\s*Explore plans\s*</);
  assert.doesNotMatch(tier, /Sign in with Pi/);
  assert.match(tier, />\s*Go to dashboard\s*</);
  // Plan cards deep-link to the matching tier on /pricing (Feature C).
  assert.match(tier, /to=\{tierDeepLink\(tier\.key\)\}/);
});

test('unfocused skip link keeps a >=44x44 box while staying visually clipped', () => {
  assert.match(skip, /className="skip-link"/);
  const block = css.match(/\.skip-link \{([\s\S]*?)\n\}/);
  assert.ok(block, '.skip-link rule exists');
  const rule = block![1];
  assert.match(rule, /width:\s*44px/);
  assert.match(rule, /height:\s*44px/);
  assert.match(rule, /min-width:\s*44px/);
  assert.match(rule, /min-height:\s*44px/);
  assert.match(rule, /clip-path:\s*inset\(50%\)/);
  assert.doesNotMatch(rule, /width:\s*1px/);
  assert.doesNotMatch(rule, /height:\s*1px/);
  const focus = css.match(/\.skip-link:focus-visible \{([\s\S]*?)\n\}/);
  assert.ok(focus, 'focused skip link rule exists');
  assert.match(focus![1], /min-height:\s*44px/);
  assert.match(focus![1], /min-width:\s*44px/);
});
