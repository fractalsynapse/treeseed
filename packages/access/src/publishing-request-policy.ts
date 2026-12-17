import type { MiddlewareHandler } from 'hono';

export function publishingRequestPolicy(origin: URL): MiddlewareHandler {
  return async (context, next) => {
    context.header('Cache-Control', 'no-store');
    context.header('X-Content-Type-Options', 'nosniff');
    context.header('Referrer-Policy', 'same-origin');
    context.header('Content-Security-Policy', "default-src 'none'; style-src 'self'; font-src 'self'; img-src 'self' https:; form-action 'self'; frame-ancestors 'none'; base-uri 'none'");
    if (context.req.method === 'POST' && context.req.path !== '/mcp' && context.req.header('Origin') !== origin.origin) {
      return context.text('Invalid request origin.', 403);
    }
    await next();
  };
}
