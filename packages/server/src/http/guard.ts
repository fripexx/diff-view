import type { MiddlewareHandler } from 'hono';

const CONTENT_POLICY = [
  "default-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

/**
 * The server shows source code, so only its own page may talk to it. The host check stops DNS
 * rebinding: another site can point its name at 127.0.0.1, but cannot change the Host header.
 */
export const guard = (port: () => number): MiddlewareHandler => {
  return async (context, next) => {
    const hosts = [`127.0.0.1:${port()}`, `localhost:${port()}`];
    const host = context.req.header('host') ?? '';
    const origin = context.req.header('origin');
    const site = context.req.header('sec-fetch-site');
    const isRead = context.req.method === 'GET' || context.req.method === 'HEAD';
    const isApi = context.req.path.startsWith('/api/');
    const allowed =
      hosts.includes(host) &&
      (origin === undefined ? isRead : origin === `http://${host}`) &&
      (!isApi || site === undefined || site === 'same-origin' || site === 'none');
    if (!allowed) return context.json({ error: 'Запит не з екрана Diff View' }, 403);

    await next();
    context.header('Content-Security-Policy', CONTENT_POLICY);
    context.header('X-Content-Type-Options', 'nosniff');
    context.header('Referrer-Policy', 'no-referrer');
    context.header('Cross-Origin-Resource-Policy', 'same-origin');
    if (isApi) context.header('Cache-Control', 'no-store');
  };
};
