/** Client-side hostname checks for the Custom HTTPS Domains form. */

const RESERVED_SUFFIXES = ['cherri.hosting', 'cherri.app', 'sherry.hosting'];

export function normalizeHostnameInput(input: string): string {
  let value = input.trim().toLowerCase();
  value = value.replace(/^https?:\/\//, '');
  value = value.split('/')[0] ?? '';
  if (value.endsWith('.')) value = value.slice(0, -1);
  return value;
}

function isIpv4(hostname: string): boolean {
  const parts = hostname.split('.');
  if (parts.length !== 4) return false;
  return parts.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255);
}

export function validateHostnameInput(input: string): string | null {
  const raw = input.trim();
  if (!raw) return 'Enter a domain name, such as app.yourdomain.com.';
  if (raw.includes('*')) {
    return 'Wildcard domains are not supported. Enter a specific hostname like app.yourdomain.com.';
  }

  const hostname = normalizeHostnameInput(raw);
  if (!hostname.includes('.')) {
    return 'Enter a full hostname, such as app.yourdomain.com.';
  }
  if (isIpv4(hostname) || hostname.includes(':')) {
    return 'IP addresses cannot be used as custom domains.';
  }
  if (
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal')
  ) {
    return 'That hostname is reserved for local or internal use.';
  }
  if (hostname.endsWith('.pi')) {
    return '.pi domains are connected in Pi’s portal, not here.';
  }
  if (RESERVED_SUFFIXES.some((suffix) => hostname === suffix || hostname.endsWith(`.${suffix}`))) {
    return 'That domain is reserved for Cherri Hosting.';
  }
  if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(hostname)) {
    return 'Enter a valid hostname, such as app.yourdomain.com.';
  }
  return null;
}
