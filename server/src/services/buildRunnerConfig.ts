/**
 * Where untrusted site builds are allowed to run.
 *
 * Production never falls back to the in-process runner. Local execution exists
 * only as an explicit development opt-in (`BUILD_RUNNER=local`) and is refused
 * when NODE_ENV=production. A half-configured worker (URL without token, or the
 * reverse) is also refused — we do not silently build on the app server.
 */

export type BuildRunnerSelection =
  | { mode: 'remote'; baseUrl: string; token: string }
  | { mode: 'local'; reason: string }
  | { mode: 'refused'; reason: string };

function clean(value: string | undefined): string {
  return value?.trim() ?? '';
}

/**
 * Decide how this process may run a build. Pure: it only reads the env object
 * it is given and does not contact the worker.
 */
export function selectBuildRunner(env: NodeJS.ProcessEnv = process.env): BuildRunnerSelection {
  const url = clean(env.BUILD_WORKER_URL);
  const token = clean(env.BUILD_WORKER_TOKEN);
  const requested = clean(env.BUILD_RUNNER).toLowerCase();
  const production = env.NODE_ENV === 'production';

  if (url && token) {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      return { mode: 'refused', reason: 'BUILD_WORKER_URL is not a valid URL. Untrusted builds are not run on the app server.' };
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return {
        mode: 'refused',
        reason: 'BUILD_WORKER_URL must be an http or https URL. Untrusted builds are not run on the app server.',
      };
    }
    if (parsed.username || parsed.password) {
      return {
        mode: 'refused',
        reason: 'BUILD_WORKER_URL must not embed credentials. Set BUILD_WORKER_TOKEN instead. Untrusted builds are not run on the app server.',
      };
    }
    const baseUrl = `${parsed.origin}${parsed.pathname.replace(/\/$/, '')}`;
    return { mode: 'remote', baseUrl, token };
  }

  if (url || token) {
    return {
      mode: 'refused',
      reason:
        'The remote build worker is only partly configured. Set both BUILD_WORKER_URL and BUILD_WORKER_TOKEN. Untrusted builds are not run on the app server.',
    };
  }

  if (requested === 'local') {
    if (production) {
      return {
        mode: 'refused',
        reason:
          'BUILD_RUNNER=local is disabled in production. Configure BUILD_WORKER_URL and BUILD_WORKER_TOKEN so builds run on an isolated worker.',
      };
    }
    return {
      mode: 'local',
      reason:
        'BUILD_RUNNER=local is set. Builds run in-process on this host with a sanitized environment. This mode is for local development only.',
    };
  }

  if (requested && requested !== 'local') {
    return {
      mode: 'refused',
      reason: `BUILD_RUNNER=${requested} is not a known runner. Use BUILD_RUNNER=local for development, or configure BUILD_WORKER_URL and BUILD_WORKER_TOKEN.`,
    };
  }

  if (production) {
    return {
      mode: 'refused',
      reason:
        'Production refuses to run untrusted builds in-process. Configure an isolated build worker (BUILD_WORKER_URL and BUILD_WORKER_TOKEN).',
    };
  }

  return {
    mode: 'refused',
    reason:
      'No build runner is configured. Set BUILD_RUNNER=local for explicit local development, or BUILD_WORKER_URL and BUILD_WORKER_TOKEN for the isolated worker.',
  };
}
