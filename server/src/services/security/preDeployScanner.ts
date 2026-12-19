/**
 * Automated pre-deploy phishing, scam, and malicious-script scanner.
 *
 * Runs on every upload/deploy bundle BEFORE publishing. High and critical
 * findings BLOCK the publish; medium findings WARN for review. Findings always
 * include a rule id, file path, matched snippet, and plain-language remediation
 * so a legitimate builder can see exactly what triggered the gate.
 */

import type { DeployFile } from '../../utils/deployFiles';

export type ScanStatus = 'PASS' | 'WARN' | 'BLOCKED';
export type FindingSeverity = 'low' | 'medium' | 'high' | 'critical';

export interface PreDeployFinding {
  ruleId: string;
  severity: FindingSeverity;
  file: string;
  snippet: string;
  message: string;
  remediation: string;
}

export interface PreDeployScanResult {
  status: ScanStatus;
  findings: PreDeployFinding[];
  filesScanned: number;
}

const TEXT_EXT = /\.(html?|js|mjs|cjs|jsx|ts|tsx|css|json|svg|txt|xml)$/i;

const PI_SDK_HOSTS = new Set([
  'sdk.minepi.com',
  'app-cdn.minepi.com',
  'minepi.com',
  'www.minepi.com',
]);

const SUSPICIOUS_SCRIPT_HOSTS = [
  'pastebin.com',
  'paste.ee',
  'ngrok.io',
  'ngrok-free.app',
  'serveo.net',
  'localtunnel.me',
  'ipfs.io',
  'cloudflare-ipfs.com',
];

function isTextFile(file: DeployFile): boolean {
  if (TEXT_EXT.test(file.path)) return true;
  return (
    file.mimeType.startsWith('text/') ||
    file.mimeType.includes('javascript') ||
    file.mimeType.includes('json') ||
    file.mimeType.includes('xml')
  );
}

function clip(snippet: string, max = 160): string {
  const compact = snippet.replace(/\s+/g, ' ').trim();
  return compact.length > max ? `${compact.slice(0, max - 1)}…` : compact;
}

function matchSnippet(content: string, pattern: RegExp): string | null {
  const copy = new RegExp(pattern.source, pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`);
  const m = copy.exec(content);
  return m ? clip(m[0]) : null;
}

function addFinding(
  findings: PreDeployFinding[],
  finding: PreDeployFinding,
): void {
  const dup = findings.some(
    (f) => f.ruleId === finding.ruleId && f.file === finding.file && f.snippet === finding.snippet,
  );
  if (!dup) findings.push(finding);
}

function hostnameOf(url: string): string | null {
  try {
    return new URL(url, 'https://local.invalid').hostname.toLowerCase();
  } catch {
    return null;
  }
}

function isOffsiteAction(action: string): boolean {
  const trimmed = action.trim();
  if (!trimmed || trimmed.startsWith('/') || trimmed.startsWith('./') || trimmed.startsWith('#')) {
    return false;
  }
  if (/^https?:\/\//i.test(trimmed) || trimmed.startsWith('//')) return true;
  return false;
}

function extractForms(html: string): Array<{ action: string; body: string }> {
  const forms: Array<{ action: string; body: string }> = [];
  const re = /<form\b([^>]*)>([\s\S]*?)<\/form>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    const attrs = m[1] ?? '';
    const actionMatch = attrs.match(/action\s*=\s*['"]([^'"]*)['"]/i);
    forms.push({ action: actionMatch?.[1] ?? '', body: m[2] ?? '' });
  }
  return forms;
}

const SEED_PHRASE_RE =
  /\b(24[-\s]?word|seed[-\s]?phrase|secret[-\s]?phrase|recovery[-\s]?phrase|wallet[-\s]?recovery|mnemonic(?:\s+phrase)?|passphrase)\b/i;

const PI_WALLET_BRAND_RE =
  /\b(pi\s*wallet|pi\s*network\s*(login|wallet|unlock)|minepi\.com|unlock\s+your\s+pi)\b/i;

const CREDENTIAL_FIELD_RE =
  /<(input|textarea)\b[^>]*(type\s*=\s*['"]password['"]|name\s*=\s*['"][^'"]*(pass(word|phrase)?|seed|mnemonic|secret|private[_-]?key)[^'"]*['"]|placeholder\s*=\s*['"][^'"]*(pass(word|phrase)?|seed|mnemonic|recovery)[^'"]*['"])/i;

function scanHtml(file: DeployFile, content: string, findings: PreDeployFinding[]): void {
  const asksSeed = SEED_PHRASE_RE.test(content);
  const piBrand = PI_WALLET_BRAND_RE.test(content);
  const hasCredentialField = CREDENTIAL_FIELD_RE.test(content) || /<input\b[^>]*type\s*=\s*['"]password['"]/i.test(content);

  const seedField =
    /<(input|textarea)\b[^>]*(name|placeholder|aria-label|id)\s*=\s*['"][^'"]*(passphrase|seed|mnemonic|recovery)[^'"]*['"]/i.test(
      content,
    );
  if (asksSeed && (hasCredentialField || seedField)) {
    addFinding(findings, {
      ruleId: 'PI_SEED_PHRASE_HARVEST',
      severity: 'critical',
      file: file.path,
      snippet: matchSnippet(content, SEED_PHRASE_RE) ?? 'seed phrase prompt',
      message: 'This page asks for a Pi passphrase, seed phrase, mnemonic, or wallet recovery words.',
      remediation:
        'Remove every field or prompt that asks for a 24-word passphrase, mnemonic, or recovery phrase. Cherri and Pi Wallet never ask builders or users to type those words into a hosted page.',
    });
  }

  if (piBrand && hasCredentialField) {
    addFinding(findings, {
      ruleId: 'FAKE_PI_WALLET_LOGIN',
      severity: 'critical',
      file: file.path,
      snippet: matchSnippet(content, PI_WALLET_BRAND_RE) ?? 'Pi Wallet login',
      message: 'This page impersonates Pi Wallet or minepi.com and collects login credentials.',
      remediation:
        'Use the official Pi SDK (`Pi.authenticate`) instead of a homemade Pi Wallet or minepi.com login form. Do not copy Pi branding onto a password or passphrase form.',
    });
  }

  for (const form of extractForms(content)) {
    const formAsksCreds =
      CREDENTIAL_FIELD_RE.test(form.body) ||
      /type\s*=\s*['"]password['"]/i.test(form.body) ||
      SEED_PHRASE_RE.test(form.body);
    if (formAsksCreds && isOffsiteAction(form.action)) {
      addFinding(findings, {
        ruleId: 'CREDENTIAL_FORM_EXFIL',
        severity: 'critical',
        file: file.path,
        snippet: clip(`<form action="${form.action}">`),
        message: `A login or recovery form submits credentials to an external address (${form.action}).`,
        remediation:
          'Point the form at your own app, or use Pi Auth. Never POST passwords, passphrases, or seed phrases to another website.',
      });
    }
  }

  if (
    /<(div|section|dialog)\b[^>]*(login|signin|wallet)[^>]*>[\s\S]{0,400}<input\b[^>]*type\s*=\s*['"]password['"]/i.test(
      content,
    ) &&
    piBrand
  ) {
    addFinding(findings, {
      ruleId: 'SPOOFED_LOGIN_MODAL',
      severity: 'high',
      file: file.path,
      snippet: 'spoofed login modal',
      message: 'A login modal imitates a Pi or wallet sign-in and asks for a password.',
      remediation:
        'Replace the homemade login modal with Pi.authenticate(). Do not collect Pi account passwords in your own form.',
    });
  }

  const iframeRe = /<iframe\b[^>]*>/gi;
  let iframeMatch: RegExpExecArray | null;
  while ((iframeMatch = iframeRe.exec(content)) !== null) {
    const tag = iframeMatch[0];
    const hidden =
      /\bhidden\b/i.test(tag) ||
      /display\s*:\s*none/i.test(tag) ||
      /visibility\s*:\s*hidden/i.test(tag) ||
      /height\s*=\s*['"]?0/i.test(tag) ||
      /width\s*=\s*['"]?0/i.test(tag);
    const src = tag.match(/src\s*=\s*['"]([^'"]+)['"]/i)?.[1] ?? '';
    if (hidden && /^https?:\/\//i.test(src)) {
      addFinding(findings, {
        ruleId: 'HIDDEN_IFRAME',
        severity: 'high',
        file: file.path,
        snippet: clip(tag),
        message: 'A hidden iframe loads a remote page, which is a common phishing and malware pattern.',
        remediation: 'Remove hidden iframes. If you need an embed, make it visible and load only a trusted origin.',
      });
    }
  }

  const scriptSrcRe = /<script\b[^>]*src\s*=\s*['"]([^'"]+)['"][^>]*>/gi;
  let scriptMatch: RegExpExecArray | null;
  while ((scriptMatch = scriptSrcRe.exec(content)) !== null) {
    const src = scriptMatch[1];
    if (/^(data:|blob:|javascript:)/i.test(src)) {
      addFinding(findings, {
        ruleId: 'INLINE_REMOTE_SCRIPT',
        severity: 'high',
        file: file.path,
        snippet: clip(scriptMatch[0]),
        message: 'A script is loaded from a data:, blob:, or javascript: URL.',
        remediation: 'Host scripts as files in your bundle. Do not load executable code from data: or javascript: URLs.',
      });
      continue;
    }
    const host = hostnameOf(src);
    if (!host || host === 'local.invalid') continue;
    if (PI_SDK_HOSTS.has(host)) continue;
    const suspicious =
      SUSPICIOUS_SCRIPT_HOSTS.some((h) => host === h || host.endsWith(`.${h}`)) ||
      /^\d{1,3}(\.\d{1,3}){3}$/.test(host);
    if (suspicious) {
      addFinding(findings, {
        ruleId: 'SUSPICIOUS_REMOTE_SCRIPT',
        severity: 'high',
        file: file.path,
        snippet: clip(scriptMatch[0]),
        message: `A script is loaded from a suspicious remote host (${host}).`,
        remediation:
          'Bundle your JavaScript with the site. Only the official Pi SDK hosts (sdk.minepi.com) should be loaded from the network.',
      });
    } else if (!src.startsWith('/') && !src.startsWith('./') && /^https?:\/\//i.test(src)) {
      addFinding(findings, {
        ruleId: 'EXTERNAL_SCRIPT_INJECTION',
        severity: 'medium',
        file: file.path,
        snippet: clip(scriptMatch[0]),
        message: `This page loads JavaScript from an external host (${host}).`,
        remediation:
          'Vendor third-party scripts into your upload when you can. External scripts can change after you publish.',
      });
    }
  }
}

function scanScript(file: DeployFile, content: string, findings: PreDeployFinding[]): void {
  const miner = matchSnippet(
    content,
    /\b(coinhive|cryptonight|coin-hive|webminepool|xmrig|minero\.cc|deepminer|cryptoloot)\b/i,
  );
  if (miner) {
    addFinding(findings, {
      ruleId: 'CRYPTO_MINER',
      severity: 'critical',
      file: file.path,
      snippet: miner,
      message: 'A crypto-miner signature was found in this bundle.',
      remediation: 'Remove the miner script and any CoinHive/CryptoNight loader before publishing.',
    });
  }

  const atobEval = matchSnippet(
    content,
    /(?:eval|Function)\s*\(\s*(?:atob|unescape|decodeURIComponent)\s*\(|atob\s*\([^)]+\)[\s\S]{0,40}(?:eval|Function)\s*\(/i,
  );
  if (atobEval) {
    addFinding(findings, {
      ruleId: 'OBFUSCATED_EVAL_ATOB',
      severity: 'critical',
      file: file.path,
      snippet: atobEval,
      message: 'Obfuscated code decodes a payload with atob/unescape and executes it.',
      remediation: 'Ship readable source. Do not eval decoded strings.',
    });
  }

  const fromChar = matchSnippet(
    content,
    /String\.fromCharCode\s*\(\s*\d+\s*(?:,\s*\d+\s*){8,}\)[\s\S]{0,80}(?:eval|Function|document\.write)/i,
  );
  if (fromChar) {
    addFinding(findings, {
      ruleId: 'FROMCHARCODE_EXFIL',
      severity: 'high',
      file: file.path,
      snippet: fromChar,
      message: 'A long fromCharCode payload is executed or written into the page.',
      remediation: 'Replace encoded payloads with normal source files.',
    });
  }

  const evalOnly = matchSnippet(content, /\beval\s*\(/);
  if (evalOnly && !atobEval) {
    addFinding(findings, {
      ruleId: 'EVAL_USAGE',
      severity: 'medium',
      file: file.path,
      snippet: evalOnly,
      message: 'This file calls eval(), which is commonly used to hide malicious code.',
      remediation: 'Remove eval() and use normal functions or JSON.parse for data.',
    });
  }

  const beacon = matchSnippet(
    content,
    /navigator\.sendBeacon\s*\(\s*['"]https?:\/\/[^'"]+['"]/i,
  );
  if (beacon) {
    addFinding(findings, {
      ruleId: 'DATA_EXFIL_BEACON',
      severity: 'high',
      file: file.path,
      snippet: beacon,
      message: 'The page sends a beacon to an external URL, which can leak visitor data.',
      remediation: 'Send analytics only to your own backend, and never include cookies, tokens, or wallet data.',
    });
  }

  const cookieExfil = matchSnippet(
    content,
    /(?:fetch|XMLHttpRequest|navigator\.sendBeacon)[\s\S]{0,120}document\.cookie|document\.cookie[\s\S]{0,120}(?:fetch|sendBeacon)/i,
  );
  if (cookieExfil) {
    addFinding(findings, {
      ruleId: 'COOKIE_EXFIL',
      severity: 'critical',
      file: file.path,
      snippet: cookieExfil,
      message: 'The script reads document.cookie and appears to send it off the page.',
      remediation: 'Do not read or transmit visitor cookies from a hosted static site.',
    });
  }

  if (SEED_PHRASE_RE.test(content) && /(prompt\s*\(|placeholder|innerHTML|textContent)/i.test(content)) {
    addFinding(findings, {
      ruleId: 'PI_SEED_PHRASE_HARVEST',
      severity: 'critical',
      file: file.path,
      snippet: matchSnippet(content, SEED_PHRASE_RE) ?? 'seed phrase prompt',
      message: 'Script code asks for a seed phrase, mnemonic, or wallet recovery words.',
      remediation:
        'Never prompt for a Pi passphrase. Authenticate with the official Pi SDK instead.',
    });
  }
}

function statusFromFindings(findings: PreDeployFinding[]): ScanStatus {
  if (findings.some((f) => f.severity === 'high' || f.severity === 'critical')) return 'BLOCKED';
  if (findings.some((f) => f.severity === 'medium')) return 'WARN';
  return 'PASS';
}

/**
 * Scan a deploy bundle. Pure aside from reading file buffers — no network.
 */
export function scanPreDeployBundle(files: DeployFile[]): PreDeployScanResult {
  const findings: PreDeployFinding[] = [];
  let filesScanned = 0;

  for (const file of files) {
    if (!isTextFile(file)) continue;
    filesScanned += 1;
    const content = file.buffer.toString('utf8');
    const lower = file.path.toLowerCase();
    const html = lower.endsWith('.html') || lower.endsWith('.htm') || file.mimeType === 'text/html';
    const script =
      /\.(js|mjs|cjs|jsx|ts|tsx)$/.test(lower) ||
      file.mimeType.includes('javascript') ||
      html;

    if (html) scanHtml(file, content, findings);
    if (script) scanScript(file, content, findings);
  }

  return {
    status: statusFromFindings(findings),
    findings,
    filesScanned,
  };
}

export function scanBlocksPublish(result: PreDeployScanResult): boolean {
  return result.status === 'BLOCKED';
}

export function publicScanReport(result: PreDeployScanResult): {
  status: ScanStatus;
  findings: PreDeployFinding[];
  filesScanned: number;
  blocked: boolean;
} {
  return {
    status: result.status,
    findings: result.findings,
    filesScanned: result.filesScanned,
    blocked: result.status === 'BLOCKED',
  };
}
