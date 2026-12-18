/** Shared build vocabulary. Kept free of I/O so the app and the worker can both import it. */

export type PackageManager = 'npm' | 'pnpm' | 'yarn' | 'bun';

export type BuildStatus =
  | 'QUEUED'
  | 'INSTALLING'
  | 'BUILDING'
  | 'COLLECTING'
  | 'DONE'
  | 'FAILED';

export const PACKAGE_MANAGERS: readonly PackageManager[] = ['npm', 'pnpm', 'yarn', 'bun'];

export function isPackageManager(value: unknown): value is PackageManager {
  return typeof value === 'string' && (PACKAGE_MANAGERS as readonly string[]).includes(value);
}
