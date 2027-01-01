import type { html } from 'hono/html';
import type { Actor } from '../../../../packages/access/src/publishing-identity.ts';

export type Fields = Record<string, string | File | (string | File)[]>;

export function field(form: Fields, name: string) {
  return typeof form[name] === 'string' ? form[name] : '';
}

export function redirect(location: string, status: number, headers = new Headers()) {
  headers.set('Location', location);
  return new Response(null, { status, headers });
}

export async function readForm(request: Request): Promise<Fields> {
  return Object.fromEntries(await request.formData());
}

type BrowserInput = { request: Request; params: Record<string, string>; actor?: Actor };
export type BrowserOperation = (input: BrowserInput) => Promise<Response>;

export type BrowserView = (title: string, body: ReturnType<typeof html>, actor?: Actor, status?: number, fields?: object) => Promise<Response>;
