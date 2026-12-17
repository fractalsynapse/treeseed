import type { IncomingMessage, ServerResponse } from 'node:http';
import { fileURLToPath } from 'node:url';
import sirv from 'sirv';

export type WebProduct = {
  origin: URL;
  locals(request: Request): Promise<object | Response>;
};

type WebRequestHandler = (request: IncomingMessage, response: ServerResponse) => void | Promise<void>;
export type WebGateway = (webDirectory: URL) => Promise<(product: WebProduct) => WebRequestHandler>;

declare module 'cordis' {
  interface Context {
    treeseedWebGateway: WebGateway;
  }
}

export const astroRequestHandler: WebGateway = async webDirectory => {
  const { handler }: { handler(request: IncomingMessage, response: ServerResponse, next: undefined, locals: object): Promise<void> } =
    await import(new URL('../server/entry.mjs', webDirectory).href);
  const assets = sirv(fileURLToPath(webDirectory));
  return (product: WebProduct): WebRequestHandler => (request, response) => {
    assets(request, response, () => {
      void (async () => {
        const { pathname, search } = new URL(request.url ?? '/', product.origin);
        const context = await product.locals(new Request(new URL(pathname + search, product.origin), {
          method: request.method, headers: new Headers(request.headers as Record<string, string>),
        }));
        if (context instanceof Response) {
          response.writeHead(context.status, Object.fromEntries(context.headers)).end(await context.text());
          return;
        }
        request.url = pathname + search;
        request.headers.host = product.origin.host;
        request.headers['x-forwarded-host'] = product.origin.host;
        request.headers['x-forwarded-proto'] = product.origin.protocol.slice(0, -1);
        for (const header of ['forwarded', 'x-forwarded-port', 'x-forwarded-for', ':authority']) delete request.headers[header];
        await handler(request, response, undefined, context);
      })().catch(() => {
        if (response.headersSent) return response.destroy();
        response.writeHead(503, { 'Cache-Control': 'no-store' }).end('The page is unavailable.');
      });
    });
  };
};
