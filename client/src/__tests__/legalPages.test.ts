import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.join(__dirname, '..', '..');

function read(rel: string): string {
  return fs.readFileSync(path.join(root, rel), 'utf8');
}

function extractMarkers(src: string): string[] {
  return [...src.matchAll(/\[(?:BRENDEN TO CONFIRM|ATTORNEY REVIEW REQUIRED)(?::[^\]]*)?\]/g)].map(
    (match) => match[0],
  );
}

const TERMS_PROHIBITED_CLAUSES = [
  'Prohibited Content, Apps, Goods & Conduct',
  'Cherri Hosting enforces all Pi Network rules and Ecosystem guidelines',
  'Malware, ransomware, spyware, stalkerware, trojans, worms, rootkits, keyloggers, clipboard hijackers',
  'Cryptocurrency or Pi wallet drainers, seed-phrase or private-key stealers',
  'Phishing pages, fake login screens, fake wallet-connection or "wallet verification/unlock" pages',
  'Impersonation of Pi Network, the Pi Core Team, Pi apps, wallets, brands, banks, governments',
  'Child sexual abuse material or any child sexual exploitation or abuse (CSAE) content or conduct',
  'Cherri has **zero tolerance** for CSAE',
  'Illegal drugs and controlled substances, and drug paraphernalia sold unlawfully',
  'Guns, firearms, firearm parts, ammunition, explosives, and other weapons',
  'Gambling, betting, lottery, or casino services involving Pi, directly or indirectly',
  'Money laundering, sanctions evasion, or unauthorized sale or transfer of Pi or Pi accounts',
  'Content that infringes copyright, trademark, or other rights, including pirated software, media, or books',
  'Unauthorized collection, exposure, or sale of personal data, doxxing, or non-consensual intimate images',
  'Using "Pi", "Pi Network", or the Pi logo in a way that suggests Cherri or your site is an official Pi product',
  'Spam, deceptive redirects, cloaking, or pages whose only purpose is to send visitors to external sites deceptively',
];

const PRIVACY_PI_CLAUSES = [
  'In line with Pi Network\'s Mainnet Listing Requirements, Cherri collects only the data it needs to run the service',
  'We never receive or store your Pi passphrase, seed phrase, or private keys',
  'To scan for malware, phishing, and other prohibited content and enforce the Terms and AUP',
  'including reports of child sexual exploitation or other serious illegal content',
  'Cherri is not directed to anyone under 18, consistent with Pi Network\'s 18+ platform',
  'We do not sell your personal information and we do not use it for third-party advertising',
];

const REFUND_SEVEN_DAY_CLAUSES = [
  '7-day first-plan refund',
  'First-time paid Cherri Hosting plans are eligible for a **full refund within 7 days of the initial purchase**',
  'limited to **one refund per customer**',
  'First-time paid plan**, requested within **7 days** of the initial purchase (one per customer)',
  'Yes — full refund',
];

test('router serves /terms, /privacy, /refund, and /refunds', () => {
  const app = read('src/App.tsx');
  assert.match(app, /path:\s*'\/terms'/);
  assert.match(app, /path:\s*'\/privacy'/);
  assert.match(app, /path:\s*'\/refund'/);
  assert.match(app, /path:\s*'\/refunds'/);
  assert.match(app, /TermsPage/);
  assert.match(app, /PrivacyPage/);
  assert.match(app, /RefundsPage/);
});

test('/terms stages the Pi-compliant draft with prohibited-content clauses intact', () => {
  const terms = read('src/legal/terms-of-service.md');
  const legal = read('src/pages/Legal.tsx');
  assert.match(legal, /terms-of-service\.md/);
  assert.match(legal, /TermsPage/);
  for (const clause of TERMS_PROHIBITED_CLAUSES) {
    assert.equal(terms.includes(clause), true, `missing terms clause: ${clause}`);
  }
  assert.match(terms, /## 6\. Prohibited Content, Apps, Goods & Conduct/);
});

test('/privacy stages the Pi-compliant draft with Pi data and prohibited-content rules intact', () => {
  const privacy = read('src/legal/privacy-policy.md');
  const legal = read('src/pages/Legal.tsx');
  assert.match(legal, /privacy-policy\.md/);
  assert.match(legal, /PrivacyPage/);
  for (const clause of PRIVACY_PI_CLAUSES) {
    assert.equal(privacy.includes(clause), true, `missing privacy clause: ${clause}`);
  }
});

test('/refund and /refunds stage the 7-day first-plan refund draft', () => {
  const refund = read('src/legal/refund-policy.md');
  const legal = read('src/pages/Legal.tsx');
  const app = read('src/App.tsx');
  assert.match(legal, /refund-policy\.md/);
  assert.match(app, /path:\s*'\/refund'[\s\S]*RefundsPage|RefundsPage[\s\S]*path:\s*'\/refund'/);
  for (const clause of REFUND_SEVEN_DAY_CLAUSES) {
    assert.equal(refund.includes(clause), true, `missing refund clause: ${clause}`);
  }
  assert.match(legal, /billingApi\.requestRefund/);
});

test('legal drafts keep every Brenden and attorney marker verbatim', () => {
  const files = [
    'src/legal/terms-of-service.md',
    'src/legal/privacy-policy.md',
    'src/legal/refund-policy.md',
  ];
  const legal = read('src/pages/Legal.tsx');
  const renderer = read('src/components/LegalMarkdown.tsx');
  assert.match(legal, /LegalMarkdown/);
  assert.match(renderer, /BRENDEN TO CONFIRM/);
  assert.match(renderer, /ATTORNEY REVIEW REQUIRED/);

  const expectedCounts: Record<string, number> = {
    'src/legal/terms-of-service.md': 21,
    'src/legal/privacy-policy.md': 10,
    'src/legal/refund-policy.md': 11,
  };

  for (const file of files) {
    const src = read(file);
    const markers = extractMarkers(src);
    assert.equal(
      markers.length,
      expectedCounts[file],
      `${file} marker count drifted: ${markers.length}`,
    );
    for (const marker of markers) {
      assert.equal(src.includes(marker), true);
    }
  }

  assert.match(
    read('src/legal/terms-of-service.md'),
    /\[BRENDEN TO CONFIRM: legal entity name, whether "DevWright Labs" is incorporated, and its registered address\]/,
  );
  assert.match(
    read('src/legal/privacy-policy.md'),
    /\[BRENDEN TO CONFIRM: legal entity name and registered address\]/,
  );
  assert.match(read('src/legal/refund-policy.md'), /\[BRENDEN TO CONFIRM\]/);
  assert.match(
    read('src/legal/terms-of-service.md'),
    /\[ATTORNEY REVIEW REQUIRED: governing law and dispute resolution\. The Bahamas is the expected choice, but counsel should confirm, including consumer-law limits\.\]/,
  );
});

test('legal pages show a draft banner and keep the phone-native shell', () => {
  const legal = read('src/pages/Legal.tsx');
  assert.match(legal, /legal draft awaiting Brenden(?:'|’)s confirmation before publication/i);
  assert.match(legal, /max-w-\[430px\]/);
  assert.match(legal, /mx-auto/);
  assert.match(legal, /overflow-x-hidden/);
  assert.match(legal, /bg-surface-950/);
  assert.match(legal, /to="\/terms"|to='\/terms'|to: '\/terms'/);
  assert.match(legal, /to="\/privacy"|to='\/privacy'|to: '\/privacy'/);
  assert.match(legal, /to="\/refunds"|to='\/refunds'|to="\/refund"|to='\/refund'|to: '\/refunds'/);
});

test('legal markdown renderer highlights confirmation markers without dropping them', () => {
  const renderer = read('src/components/LegalMarkdown.tsx');
  assert.match(renderer, /legal-marker|data-legal-marker/);
  assert.match(renderer, /break-words|overflow-wrap|break-all/);
  assert.match(renderer, /max-w-full|min-w-0/);
});
