/**
 * CORS policy for the Cherri API.
 *
 * Dashboard routes stay on the ALLOWED_ORIGIN allow-list. Hosted Pi apps call
 * /api/proxy and /api/pi-usage from arbitrary origins, so those paths use a
 * credential-less permissive policy and must skip the restrictive dashboard
 * handler — otherwise the second cors() throws and Express returns HTTP 500.
 */
import cors from 'cors';
import type { Express, NextFunction, Request, Response } from 'express';

export function dashboardAllowedOrigins(): string[] {
  const allowedOrigins = (process.env.ALLOWED_ORIGIN ?? '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);

  for (const origin of [
    'http://localhost:5000',
    'http://127.0.0.1:5000',
    'http://localhost:5173',
    'http://127.0.0.1:5173',
  ]) {
    if (!allowedOrigins.includes(origin)) allowedOrigins.push(origin);
  }
  return allowedOrigins;
}

export function isHostedAppCorsPath(path: string): boolean {
  return path === '/api/proxy' || path.startsWith('/api/proxy/') || path === '/api/pi-usage' || path.startsWith('/api/pi-usage/');
}

export function applyCors(app: Express): void {
  const allowedOrigins = dashboardAllowedOrigins();
  const hostedAppCors = cors({ origin: true, credentials: false });

  app.use('/api/proxy', hostedAppCors);
  app.use('/api/pi-usage', hostedAppCors);

  const dashboardCors = cors({
    origin: (origin, cb) => {
      if (!origin || allowedOrigins.includes(origin)) return cb(null, true);
      if (
        /\.replit\.app$/.test(origin) ||
        /\.minepi\.com$/.test(origin) ||
        /\.up\.railway\.app$/.test(origin)
      ) {
        return cb(null, true);
      }
      cb(new Error(`CORS: origin ${origin} not allowed`));
    },
    credentials: true,
  });

  app.use((req: Request, res: Response, next: NextFunction) => {
    if (isHostedAppCorsPath(req.path)) return next();
    return dashboardCors(req, res, next);
  });
}
