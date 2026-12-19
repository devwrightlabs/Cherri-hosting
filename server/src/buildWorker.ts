/**
 * Isolated build worker entrypoint.
 *
 * Run this as its own process/container. It must not be given Cherri's API
 * secrets (database URL, Pi keys, Pinata keys, JWT secret). Boot fails closed
 * if any of those are set. Build steps are the only place user code runs.
 *
 *   npm run worker:dev          # local
 *   node dist/buildWorker.js    # production image
 */

import { createBuildWorkerApp, listenPort } from './services/buildWorkerApp';
import { assertWorkerBootSafe } from './services/buildWorkerConfig';

try {
  assertWorkerBootSafe(process.env);
} catch (err) {
  const message = err instanceof Error ? err.message : 'Build worker refused to start.';
  console.error(message);
  process.exit(1);
}

const port = listenPort(process.env.PORT);
const host = process.env.BUILD_WORKER_BIND?.trim() || '0.0.0.0';
const app = createBuildWorkerApp();
const server = app.listen(port, host, () => {
  const address = server.address();
  const actual = typeof address === 'object' && address ? address.port : port;
  console.log(`cherri-build-worker listening port=${actual}`);
});
