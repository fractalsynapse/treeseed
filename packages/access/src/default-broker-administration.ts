import type { Context } from 'cordis';
import { parse } from 'yaml';
import { definePlugin } from '../../sdk/src/sdk.ts';
import { standaloneWorkspaceId } from '../../workspace/src/working-groups.ts';
import { configuredBrokerIssuer, matchesBroker, type BrokerReference } from './identity-connections.ts';
import { accessConflict, accessInvalid, accessPageErrors, accessUnavailable, type PublishingPrincipal } from './default-workspace-access.ts';
import type { IdentityConnectionPolicy } from './identity-connection-operations.ts';

type Broker = BrokerReference & { label: string; alias: string };

function brokerReferences(source: string | undefined): Record<string, Broker> {
  const brokerConfig: unknown = parse(source?.trim() || '{}', { maxAliasCount: 0 });
  if (!brokerConfig || typeof brokerConfig !== 'object' || Array.isArray(brokerConfig)) {
    throw new Error('Set TREESEED_OIDC_BROKERS to an object of provisioned broker references.');
  }
  return Object.fromEntries(Object.entries(brokerConfig).map(([id, value]) => {
    if (!/^[a-z][a-z0-9_-]{0,62}$/.test(id) || id === 'local' || !value || typeof value !== 'object') {
      throw new Error('Invalid broker in TREESEED_OIDC_BROKERS.');
    }
    const { issuer, clientId, credentialRef, label, alias = id } = value as Record<string, unknown>;
    let canonical: string | undefined;
    if (typeof issuer === 'string') {
      try { canonical = configuredBrokerIssuer(issuer); } catch { /* Report configuration context below. */ }
    }
    if (!canonical || typeof clientId !== 'string' || !clientId.trim() || typeof credentialRef !== 'string' || !credentialRef.trim()
      || typeof label !== 'string' || !label.trim() || typeof alias !== 'string' || !/^[a-zA-Z0-9_-]{1,63}$/.test(alias)) {
      throw new Error(`Set a valid HTTPS issuer, clientId, credentialRef, label, and optional alias for broker ${id}.`);
    }
    return [id, { issuer: canonical, clientId, credentialRef, label, alias }];
  }));
}

export function publishingBrokers(ctx: Context) {
  const references = ctx.identityConnectionPolicy.providers;
  const { identityConnections } = ctx.publishingDataAccess;
  const db = ctx.publishingDatabase;
  return {
    references,
    async available(id: string) {
      const row = await identityConnections.provider(db, standaloneWorkspaceId, id);
      return Boolean(row?.enabled && row.state === 'verified' && matchesBroker(references[id], row));
    },
    async enabled() {
      return (await identityConnections.enabled(db, standaloneWorkspaceId))
        .filter(row => row.state === 'verified' && matchesBroker(references[row.provider], row))
        .map(row => ({ id: row.provider, label: references[row.provider].label }));
    },
  };
}

declare module 'cordis' {
  interface Context { publishingBrokers: ReturnType<typeof publishingBrokers>; }
}

export default definePlugin({
  catalogScoped: true,
  defaultProvider: true,
  provides: ['identityConnectionPolicy'],
  prepareRequires: ['publishingDataAccess'],
  async prepare(db, ctx) {
    const references = brokerReferences(process.env.TREESEED_OIDC_BROKERS);
    if (!Object.keys(references).length) return;
    const name = 'TreeSeed';
    await ctx.publishingDataAccess.workspaces.prepareInstalledWorkspace(db, { name, initial: { id: standaloneWorkspaceId, name } });
    await ctx.publishingDataAccess.identityConnections.provision(db, standaloneWorkspaceId, references);
  },
  apply(ctx) {
    const references = brokerReferences(process.env.TREESEED_OIDC_BROKERS);
    const policy: IdentityConnectionPolicy<PublishingPrincipal> = {
      providers: references, credentialLabel: 'Provisioned credential', pageErrors: accessPageErrors,
      unavailable: accessUnavailable, invalid: accessInvalid, conflict: accessConflict, idempotencyConflict: accessConflict,
      canCheck: actor => actor.administrator && actor.workspaceId === standaloneWorkspaceId,
      now: () => undefined,
      // The shared connection records already persist the administrator and the check outcome.
      async changed() {},
      async checked() {},
    };
    ctx.provide('identityConnectionPolicy', policy);
  },
});
