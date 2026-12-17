import { parse, serialize, type CookieOptions } from 'hono/utils/cookie';

export function browserAction(request: Request) {
  const url = new URL(request.url);
  const headers = new Headers();
  const cookie = request.headers.get('cookie') ?? '';
  return {
    request,
    query: (name: string) => url.searchParams.get(name) ?? undefined,
    cookie: (name: string) => parse(cookie, name)[name],
    setCookie: (name: string, value: string, options: CookieOptions) =>
      headers.append('Set-Cookie', serialize(name, value, options)),
    header: (name: string, value: string) => headers.set(name, value),
    body: (body: BodyInit | null, status: number) => new Response(body, { status, headers }),
    text: (text: string, status: number) => {
      headers.set('Content-Type', 'text/plain; charset=UTF-8');
      return new Response(text, { status, headers });
    },
    redirect: (destination: string, status = 302) => {
      headers.set('Location', destination);
      return new Response(null, { status, headers });
    },
  };
}
