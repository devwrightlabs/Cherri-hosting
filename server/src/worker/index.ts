/**
 * Standalone entrypoint for the isolated build worker.
 *
 * Do not import the main app here. This process must start without database,
 * Pi, Pinata, or signing secrets — assertWorkerEnvironment exits otherwise.
 * Launch it with server/scripts/run-build-worker.sh so a dirty parent
 * environment is dropped before Node starts.
 */

import { logger } from '../utils/logger';
import { assertWorkerEnvironment } from './isolation';
import { createBuildWorkerApp } from './server';

const config = assertWorkerEnvironment(process.env);
const worker = createBuildWorkerApp({
  token: config.token,
  maxBodyBytes: config.maxBodyBytes,
});

const server = worker.app.listen(config.port, () => {
  logger.info('Cherri build worker listening', { port: config.port });
});

function shutdown(signal: string): void {
  logger.info('Build worker shutting down', { signal });
  worker.stop();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 10_000).unref();
}

process.once('SIGTERM', () => shutdown('SIGTERM'));
process.once('SIGINT', () => shutdown('SIGINT'));
