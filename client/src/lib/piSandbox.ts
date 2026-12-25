/**
 * Pi Developer Portal Sandbox detection (matches PegPay's verified helper).
 *
 * True only when this page runs inside sandbox.minepi.com. Checks ancestor
 * origins (iframe embed), the referrer, and the hostname. Any cross-origin
 * security error is swallowed and treated as "not sandbox".
 */
export function isPiSandbox(): boolean {
  try {
    const origins = Array.from(
      (window.location as unknown as { ancestorOrigins?: ArrayLike<string> }).ancestorOrigins ?? [],
    );
    if (origins.some((o) => String(o).includes('sandbox.minepi.com'))) return true;
    if (document.referrer.includes('sandbox.minepi.com')) return true;
    return window.location.hostname === 'sandbox.minepi.com';
  } catch {
    return false;
  }
}

export type PiInitOptions = { version: '2.0'; sandbox?: true };

/**
 * { version: '2.0', sandbox: true } ONLY inside sandbox.minepi.com;
 * { version: '2.0' } (no sandbox key at all) everywhere else.
 */
export function piInitOptions(): PiInitOptions {
  return isPiSandbox() ? { version: '2.0', sandbox: true } : { version: '2.0' };
}
