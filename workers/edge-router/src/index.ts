import { serveFromR2, type RouterEnv } from './router';
import { withPiSecurityHeaders } from './securityHeaders';

export interface Env extends RouterEnv {}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/health' || url.pathname === '/healthz') {
      return withPiSecurityHeaders(
        new Response(JSON.stringify({ status: 'ok', engine: 'cloudflare-r2' }), {
          headers: { 'content-type': 'application/json' },
        }),
      );
    }
    const response = await serveFromR2(request, env);
    return withPiSecurityHeaders(response);
  },
};
