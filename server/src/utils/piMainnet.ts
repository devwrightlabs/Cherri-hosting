/**
 * Mainnet charge gate.
 *
 * Real Pi is armed only when every requirement below is explicitly true.
 * A mainnet API key by itself is not enough: dev, test, sandbox, and
 * half-configured production processes stay on testnet and never call the
 * mainnet Platform API. The checklist is safe to print — it never includes
 * secret values.
 */
import { IntegrationUnavailableError } from './integrations';

export type PiChargeEnv = 'testnet' | 'mainnet';

export interface MainnetRequirement {
  id: string;
  ok: boolean;
  /** Operator-facing text. Never contains secret values. */
  detail: string;
}

export interface MainnetReadiness {
  /** True only when every requirement passed. */
  ready: boolean;
  requirements: MainnetRequirement[];
  blockedReasons: string[];
  /** The browser build flag is not visible to the server; remind operators. */
  clientReminder: string;
}

const CLIENT_REMINDER =
  'The browser build must also set VITE_PI_MAINNET_ENABLED=true. The server never infers mainnet from the client.';

function sandboxForced(value: string | undefined): boolean {
  const normalized = (value ?? '').trim().toLowerCase();
  return normalized === 'true' || normalized === '1' || normalized === 'yes';
}

/** Evaluate the mainnet checklist against an explicit environment object. */
export function mainnetReadiness(env: NodeJS.ProcessEnv = process.env): MainnetReadiness {
  const requirements: MainnetRequirement[] = [
    {
      id: 'MAINNET_ENABLED',
      ok: env.MAINNET_ENABLED?.trim() === 'true',
      detail: 'Set MAINNET_ENABLED=true to explicitly arm real-Pi charges.',
    },
    {
      id: 'PI_NETWORK',
      ok: env.PI_NETWORK?.trim() === 'mainnet',
      detail: 'Set PI_NETWORK=mainnet. Any other value, including unset, stays off mainnet.',
    },
    {
      id: 'PI_API_KEY_MAINNET',
      ok: Boolean(env.PI_API_KEY_MAINNET?.trim()),
      detail:
        'Set PI_API_KEY_MAINNET to the Pi Developer Portal mainnet server API key. The testnet key is never used as a fallback.',
    },
    {
      id: 'SANDBOX_OFF',
      ok: !sandboxForced(env.PI_SANDBOX),
      detail: 'Unset PI_SANDBOX or set it to false. Sandbox mode refuses mainnet.',
    },
    {
      id: 'PRODUCTION_RUNTIME',
      ok: env.NODE_ENV?.trim() === 'production',
      detail: 'NODE_ENV must be production. Development and test runtimes cannot charge mainnet.',
    },
  ];
  const blockedReasons = requirements.filter((req) => !req.ok).map((req) => req.detail);
  return {
    ready: blockedReasons.length === 0,
    requirements,
    blockedReasons,
    clientReminder: CLIENT_REMINDER,
  };
}

/** Non-null when a charge for `env` must be refused. Testnet always returns null. */
export function mainnetBlockedFor(
  env: PiChargeEnv,
  processEnv: NodeJS.ProcessEnv = process.env,
): MainnetReadiness | null {
  if (env !== 'mainnet') return null;
  const readiness = mainnetReadiness(processEnv);
  return readiness.ready ? null : readiness;
}

export class MainnetNotReadyError extends IntegrationUnavailableError {
  readonly readiness: MainnetReadiness;
  constructor(readiness: MainnetReadiness) {
    super('pi', `Mainnet payments are not enabled. ${readiness.blockedReasons.join(' ')}`);
    this.name = 'MainnetNotReadyError';
    this.readiness = readiness;
  }
}

export function assertMainnetChargeable(env: NodeJS.ProcessEnv = process.env): MainnetReadiness {
  const readiness = mainnetReadiness(env);
  if (!readiness.ready) throw new MainnetNotReadyError(readiness);
  return readiness;
}

/** Multi-line operator report. Exit 0 only when `ready` is true. */
export function formatMainnetReport(readiness: MainnetReadiness): string {
  const lines = readiness.requirements.map(
    (req) => `${req.ok ? 'OK' : 'MISSING'}  ${req.id}: ${req.detail}`,
  );
  lines.push(readiness.clientReminder);
  lines.push(readiness.ready ? 'MAINNET READY' : 'MAINNET NOT READY');
  return lines.join('\n');
}
