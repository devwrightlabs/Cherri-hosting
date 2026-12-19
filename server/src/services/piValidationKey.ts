/**
 * Pi Developer Portal validation-key handling.
 *
 * Pi's exact key format is not publicly specified, so the plausibility check is
 * deliberately lenient: one long unbroken URL-safe token. Callers must sanitize
 * first. The served file is the exact key bytes — UTF-8, no BOM, no newline.
 */

const VALIDATION_KEY_RE = /^[A-Za-z0-9_-]{20,512}$/;

export const VALIDATION_KEY_FORMAT_MESSAGE =
  "That doesn't look like a Pi validation key. It should be one long unbroken string of letters and numbers (no spaces or line breaks) — copy the whole key from Pi's developer portal and paste it exactly.";

/** Strip BOM, wrapping quotes, and surrounding whitespace. Does not alter the token. */
export function sanitizeValidationKey(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  let value = raw.replace(/^\uFEFF/, '').trim();
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    value = value.slice(1, -1).trim();
  }
  // Collapse a single trailing newline that copy-paste often adds; reject keys
  // that still contain interior whitespace after trim.
  value = value.replace(/[\r\n]+$/g, '');
  return value;
}

export function isPlausibleValidationKey(key: string): boolean {
  return VALIDATION_KEY_RE.test(key);
}

export function parseValidationKey(raw: unknown):
  | { ok: true; key: string }
  | { ok: false; error: string } {
  const key = sanitizeValidationKey(raw);
  if (!key) {
    return { ok: false, error: 'Paste the validation key from Pi\'s developer portal.' };
  }
  if (/\s/.test(key)) {
    return { ok: false, error: VALIDATION_KEY_FORMAT_MESSAGE };
  }
  if (!isPlausibleValidationKey(key)) {
    return { ok: false, error: VALIDATION_KEY_FORMAT_MESSAGE };
  }
  return { ok: true, key };
}

export const VALIDATION_KEY_CONTENT_TYPE = 'text/plain; charset=utf-8';
export const VALIDATION_KEY_CACHE_CONTROL = 'no-store';
