/**
 * Strip server-only Pi proxy secrets from a Project row before it is JSON'd
 * to the owner. The encrypted API key and proxy-key hash never leave the server.
 */

const SECRET_FIELDS = ['piApiKeyEncrypted', 'piProxyKeyHash'] as const;

export function toPublicProject<T extends Record<string, unknown>>(project: T): Omit<T, (typeof SECRET_FIELDS)[number]> & {
  piProxyEnabled: boolean;
  piApiKeyConfigured: boolean;
} {
  const copy = { ...project } as Record<string, unknown>;
  const piProxyEnabled = Boolean(copy.piProxyKeyHash);
  const piApiKeyConfigured = Boolean(copy.piApiKeyEncrypted);
  for (const field of SECRET_FIELDS) delete copy[field];
  return {
    ...(copy as Omit<T, (typeof SECRET_FIELDS)[number]>),
    piProxyEnabled,
    piApiKeyConfigured,
  };
}
