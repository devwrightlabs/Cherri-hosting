/**
 * HTTPS/TLS readiness probe. Injectable for tests. Only hostnames that already
 * passed the project's domain allow-list should be probed (SSRF guard lives in
 * the status checker).
 */

export const TLS_TIMEOUT_MS = 5000;

export type TlsState = 'ready' | 'not_ready' | 'unknown';

export interface TlsProbeResult {
  state: TlsState;
  detail: string;
}

export type TlsProbeFn = (hostname: string) => Promise<TlsProbeResult>;

async function defaultTlsProbe(hostname: string): Promise<TlsProbeResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TLS_TIMEOUT_MS);
  try {
    const res = await fetch(`https://${hostname}/`, {
      method: 'HEAD',
      redirect: 'follow',
      signal: controller.signal,
    });
    return {
      state: 'ready',
      detail: `HTTPS responded with status ${res.status}.`,
    };
  } catch (err) {
    const name = (err as { name?: string }).name;
    if (name === 'AbortError') {
      return { state: 'unknown', detail: 'HTTPS check timed out before a TLS handshake finished.' };
    }
    const message = (err as Error).message || 'HTTPS request failed';
    if (/certificate|SSL|TLS|UNABLE_TO_VERIFY|CERT_/i.test(message)) {
      return { state: 'not_ready', detail: 'TLS handshake failed for this hostname.' };
    }
    return { state: 'not_ready', detail: 'Could not complete an HTTPS request to this hostname.' };
  } finally {
    clearTimeout(timer);
  }
}

let probeFn: TlsProbeFn = defaultTlsProbe;

export function probeTls(hostname: string): Promise<TlsProbeResult> {
  return probeFn(hostname);
}

export function __setTlsProbeFn(fn: TlsProbeFn | null): void {
  probeFn = fn ?? defaultTlsProbe;
}
