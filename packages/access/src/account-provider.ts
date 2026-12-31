import { createHash } from 'node:crypto';
import { createTransport } from 'nodemailer';
import type { AccountDetails, AccountField, keycloakAccounts, RealmRequest } from './keycloak-accounts.ts';

export type SignInChange = { kind: 'email'; email: string; purpose?: 'secondary' };
export type DirectChange = { kind: 'username'; username: string } | { kind: 'password'; newPassword: string };
export type Confirmation = { kind: 'email'; code: string };
export type CredentialKind = AccountField;
export type SignInDetails = AccountDetails & { reauthenticationRequired: boolean };

export const digest = (parts: unknown[]) => createHash('sha256').update(JSON.stringify(parts)).digest('hex');

export function accountSignInProvider(admin: (() => Promise<RealmRequest>) | undefined, accounts: typeof keycloakAccounts,
  providerUnavailable: () => Error, unavailableRecord: () => Error) {
  return async function session() {
    if (!admin) throw providerUnavailable();
    const provider = accounts(await admin().catch(() => { throw providerUnavailable(); }));
    return {
      async read(subject: string) {
        const details = await provider.read(subject).catch(() => { throw providerUnavailable(); });
        if (!details) throw unavailableRecord();
        return { details, snapshot: digest([details.username, details.email, details.emailVerified]) };
      },
      write(subject: string, kind: CredentialKind, proposed: string | null, password: string | undefined) {
        return provider.write(subject, kind, kind === 'password' ? password : proposed);
      },
    };
  };
}

export function accountSignInMail(origin: string | undefined, product: string, recovery: string) {
  const send = localAccountMail(origin, product);
  return (address: string, code?: string) => send(address, signInMailMessage(product, recovery, code));
}

export function localAccountMail(origin: string | undefined, product: string) {
  const endpoint = origin ? new URL('/api/v1/send', origin) : undefined;
  return async (address: string, { subject, text }: { subject: string; text: string }) => {
    if (!endpoint) return false;
    const response = await fetch(endpoint, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(5_000), redirect: 'error',
      body: JSON.stringify({ From: { Email: 'identity@example.invalid', Name: product }, To: [{ Email: address }],
        Subject: subject, Text: text }),
    }).catch(() => undefined);
    return response?.ok === true;
  };
}

function signInMailMessage(product: string, recovery: string, code?: string) {
  return code
    ? { subject: `${product} new address verification code`, text: `Your verification code is ${code}. Enter it in ${product} within 10 minutes.` }
    : { subject: `Your ${product} email address changed`,
      text: `Your ${product} sign-in email address changed. If you did not make this change, ${recovery}.` };
}

export function hostedAccountSignInMail(address: string | undefined, from: string | undefined, product: string, recovery: string): ReturnType<typeof accountSignInMail> {
  const send = hostedAccountMail(address, from, product);
  return (to, code) => send(to, signInMailMessage(product, recovery, code));
}

export function hostedAccountMail(address: string | undefined, from: string | undefined, product: string): ReturnType<typeof localAccountMail> {
  if (!address && !from) return async () => false;
  const relay = URL.parse(address ?? '');
  if (!relay || !['smtp:', 'smtps:'].includes(relay.protocol) || !relay.hostname || relay.search || relay.hash ||
      !['', '/'].includes(relay.pathname) || !from || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(from)) {
    throw new Error(`Set a TLS SMTP relay and a valid ${product} account email sender.`);
  }
  const secure = relay.protocol === 'smtps:';
  const transport = createTransport({
    host: relay.hostname, port: Number(relay.port || (secure ? 465 : 587)), secure, requireTLS: !secure,
    ...(relay.username || relay.password ? { auth: { user: decodeURIComponent(relay.username), pass: decodeURIComponent(relay.password) } } : {}),
    connectionTimeout: 5_000, greetingTimeout: 5_000, socketTimeout: 10_000,
  });
  return async (to, message) => {
    const result = await transport.sendMail({ from, to, ...message }).catch(() => undefined);
    return Boolean(result?.accepted.length);
  };
}
