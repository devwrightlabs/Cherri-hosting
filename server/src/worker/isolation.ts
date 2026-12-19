/**
 * Startup gate for the isolated build worker.
 *
 * The worker must be able to compile untrusted projects without ever holding
 * the main app's credentials. If any of those secrets are present in the
 * process environment, the process refuses to start rather than "mostly"
 * isolating them. Values are never included in the error.
 */

export const APP_SECRET_ENV_NAMES = [
  'DATABASE_URL',
  'DIRECT_URL',
  'SHADOW_DATABASE_URL',
  'POSTGRES_PASSWORD',
  'PI_API_KEY',
  'PI_API_KEY_MAINNET',
  'PI_API_KEY_TESTNET',
  'PI_APP_SECRET',
  'PINATA_JWT',
  'PINATA_API_KEY',
  'PINATA_API_SECRET',
  'JWT_SECRET',
  'ENV_ENCRYPTION_KEY',
  'PI_PROXY_ENCRYPTION_KEY',
  'CHERRI_PROVIDER_API_KEY',
  'PINET_NATIVE_DNS_API_KEY',
  'SUPABASE_SERVICE_ROLE_KEY',
  'SUPABASE_ANON_KEY',
  'RAILWAY_API_TOKEN',
  'SNAPSHOT_ENCRYPTION_KEY',
  'SNAPSHOT_S3_ACCESS_KEY_ID',
  'SNAPSHOT_S3_SECRET_ACCESS_KEY',
  'AWS_ACCESS_KEY_ID',
  'AWS_SECRET_ACCESS_KEY',
  'CLOUDFLARE_API_TOKEN',
  'R2_ACCESS_KEY_ID',
  'R2_SECRET_ACCESS_KEY',
  'HOSTINGER_API_TOKEN',
  'PIRC2_MERCHANT_SECRET',
] as const;

export type AppSecretEnvName = (typeof APP_SECRET_ENV_NAMES)[number];

const MIN_TOKEN_LENGTH = 16;
const DEFAULT_PORT = 4100;
/** 1.5 GiB JSON body — enough for a 1 GiB source tree once base64-encoded. */
const DEFAULT_MAX_BODY_BYTES = Math.floor(1.5 * 1024 * 1024 * 1024);

export function findPresentAppSecrets(env: NodeJS.ProcessEnv): AppSecretEnvName[] {
  const present: AppSecretEnvName[] = [];
  for (const name of APP_SECRET_ENV_NAMES) {
    const value = env[name];
    if (typeof value === 'string' && value.trim().length > 0) present.push(name);
  }
  return present;
}

export interface WorkerProcessConfig {
  token: string;
  port: number;
  maxBodyBytes: number;
}

function parsePort(raw: string | undefined): number {
  if (!raw?.trim()) return DEFAULT_PORT;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > 65535) {
    throw new Error('PORT must be an integer between 1 and 65535.');
  }
  return n;
}

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  if (!raw?.trim()) return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 1) {
    throw new Error('BUILD_WORKER_MAX_BODY_BYTES must be a positive number.');
  }
  return Math.floor(n);
}

/**
 * Validate the worker process environment. Throws a message that names the
 * offending variables and never their values.
 */
export function assertWorkerEnvironment(env: NodeJS.ProcessEnv): WorkerProcessConfig {
  const present = findPresentAppSecrets(env);
  if (present.length > 0) {
    throw new Error(
      `Build worker refuses to start because main-app secrets are present: ${present.join(', ')}. ` +
        'Start the worker with server/scripts/run-build-worker.sh so the app environment is not inherited. Secret values were not logged.',
    );
  }
  const token = env.BUILD_WORKER_TOKEN?.trim() ?? '';
  if (token.length < MIN_TOKEN_LENGTH) {
    throw new Error(
      `BUILD_WORKER_TOKEN must be a dedicated secret of at least ${MIN_TOKEN_LENGTH} characters.`,
    );
  }
  return {
    token,
    port: parsePort(env.PORT),
    maxBodyBytes: parsePositiveInt(env.BUILD_WORKER_MAX_BODY_BYTES, DEFAULT_MAX_BODY_BYTES),
  };
}
