import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

export const issueBrowserToken = () => randomBytes(32).toString('base64url');
export const digestBrowserToken = (value: string) => createHash('sha256').update(value).digest('hex');
export const isBrowserToken = (value: string) => /^[A-Za-z0-9_-]{43}$/.test(value);

export function browserSessionTokens(cookie: string, csrfScope: string) {
  return {
    fromCookie(header: string | null) {
      const prefix = cookie + '=';
      const matches = header?.split(';').map(value => value.trim()).filter(value => value.startsWith(prefix));
      if (matches?.length !== 1) return;
      const identifier = matches[0]!.slice(prefix.length);
      if (isBrowserToken(identifier)) return identifier;
    },
    csrf(identifier: string) {
      return createHash('sha256').update(csrfScope).update('\0').update(identifier).digest('base64url');
    },
  };
}

export function validBrowserCsrf(expected: string, submitted: string | null) {
  if (!submitted || !isBrowserToken(submitted)) return false;
  const allowed = Buffer.from(expected);
  const actual = Buffer.from(submitted);
  return allowed.length === actual.length && timingSafeEqual(allowed, actual);
}
