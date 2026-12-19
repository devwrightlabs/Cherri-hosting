const AUTH_REDIRECT_KEY = 'cherri_auth_redirect';

export function safeInternalPath(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let value = raw.trim();
  try {
    value = decodeURIComponent(value);
  } catch {
    return null;
  }
  if (!value.startsWith('/') || value.startsWith('//') || value.includes('\\')) return null;
  if (value.startsWith('/\\')) return null;
  return value;
}

export function rememberAuthRedirect(path: string): void {
  const safe = safeInternalPath(path);
  if (!safe) return;
  try {
    sessionStorage.setItem(AUTH_REDIRECT_KEY, safe);
  } catch {
    // Private mode can block sessionStorage; the query param still carries the path.
  }
}

export function consumeAuthRedirect(queryRedirect?: string | null): string | null {
  const fromQuery = safeInternalPath(queryRedirect ?? null);
  let fromStore: string | null = null;
  try {
    fromStore = safeInternalPath(sessionStorage.getItem(AUTH_REDIRECT_KEY));
    sessionStorage.removeItem(AUTH_REDIRECT_KEY);
  } catch {
    fromStore = null;
  }
  return fromQuery ?? fromStore;
}

export function peekAuthRedirect(queryRedirect?: string | null): string | null {
  const fromQuery = safeInternalPath(queryRedirect ?? null);
  if (fromQuery) return fromQuery;
  try {
    return safeInternalPath(sessionStorage.getItem(AUTH_REDIRECT_KEY));
  } catch {
    return null;
  }
}
