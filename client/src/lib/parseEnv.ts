/**
 * Parse a pasted `.env` blob into KEY/VALUE pairs.
 *
 * Supports comments, blank lines, optional `export `, and single- or
 * double-quoted values. Invalid lines are collected rather than aborting the
 * whole paste so the import modal can show what was skipped.
 */

export interface ParsedEnvEntry {
  key: string;
  value: string;
}

export interface ParseEnvResult {
  entries: ParsedEnvEntry[];
  errors: string[];
}

const KEY_PATTERN = /^[A-Z_][A-Z0-9_]{0,127}$/;

function unquote(raw: string): string {
  const value = raw.trim();
  if (
    (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
    (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
  ) {
    const inner = value.slice(1, -1);
    if (value.startsWith('"')) {
      return inner.replace(/\\n/g, '\n').replace(/\\"/g, '"').replace(/\\\\/g, '\\');
    }
    return inner;
  }
  const hash = value.search(/\s+#/);
  return (hash === -1 ? value : value.slice(0, hash)).trim();
}

export function parseEnvFile(text: string): ParseEnvResult {
  const entries: ParsedEnvEntry[] = [];
  const errors: string[] = [];
  const seen = new Set<string>();

  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  lines.forEach((line, index) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) return;

    const withoutExport = trimmed.replace(/^export\s+/, '');
    const eq = withoutExport.indexOf('=');
    if (eq <= 0) {
      errors.push(`Line ${index + 1}: expected KEY=VALUE.`);
      return;
    }

    const key = withoutExport.slice(0, eq).trim();
    const value = unquote(withoutExport.slice(eq + 1));
    if (!KEY_PATTERN.test(key)) {
      errors.push(`Line ${index + 1}: "${key}" is not a valid key.`);
      return;
    }
    if (seen.has(key)) {
      errors.push(`Line ${index + 1}: duplicate key ${key}; the last value is kept.`);
      const existing = entries.findIndex((e) => e.key === key);
      if (existing >= 0) entries.splice(existing, 1);
    }
    seen.add(key);
    entries.push({ key, value });
  });

  return { entries, errors };
}

export function looksLikeSecretKey(key: string): boolean {
  return /(SECRET|TOKEN|PASSWORD|PRIVATE|KEY|CREDENTIAL)/i.test(key);
}
