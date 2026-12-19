import type { Pool, PoolClient } from 'pg';
import type { PublishingDataAccess } from '../../runtime/src/data-access.ts';
import { inTransaction } from '../../runtime/src/postgres.ts';
import { pageWorkspaceRecords, type PageErrors } from '../../workspace/src/paging.ts';
import { identityConnections, matchesBroker, configuredBrokerIssuer, checkedBrokerRevision, projectIdentityConnection,
  type BrokerReference, type ConnectionRow } from './identity-connections.ts';

type Query = Pick<Pool, 'query'>;
type Actor = { workspaceId: string; id: string };
type Revision = { expectedRevision: number };
type Settings = Revision & BrokerReference;
export type IdentityConnectionChange =
  | { operation: 'saveIdentityConnection'; settings: Settings }
  | { operation: 'verifyIdentityConnection'; settings: Revision }
  | { operation: 'disableIdentityConnection'; settings: Revision & { reason: string } };

export type BrokerPolicy = {
  providers: Readonly<Record<string, BrokerReference & { label: string }>>;
  credentialLabel: string;
  pageErrors: PageErrors;
  unavailable(): Error;
  invalid(message: string): Error;
  conflict(message: string): Error;
  idempotencyConflict(message: string): Error;
};

export function identityConnectionWorkflow(policy: BrokerPolicy) {
  async function find(db: Query, workspace: string, id: string, lock = false) {
    const row = await identityConnections.read(db, workspace, id, lock);
    if (!row) throw policy.unavailable();
    return row;
  }
  return {
    find,
    list(db: Query, actor: Actor, input: { cursor?: string; limit?: number }) {
      return pageWorkspaceRecords(db, actor, input, ['identity-connections'], policy.pageErrors, async (after, limit) =>
        (await identityConnections.list(db, actor.workspaceId, after, limit)).map(projectIdentityConnection));
    },
    async options(db: Query, actor: Actor, id: string) {
      const row = await find(db, actor.workspaceId, id);
      const broker = policy.providers[row.provider];
      return { items: broker?.issuer.startsWith('https://') ? [{
        issuer: broker.issuer, clientId: broker.clientId, credentialRef: broker.credentialRef,
        issuerLabel: broker.label, credentialLabel: policy.credentialLabel,
      }] : [] };
    },
    change(data: Pick<PublishingDataAccess, 'commitIntent'>, pool: Pool, actor: Actor, id: string, change: IdentityConnectionChange, key: string,
      onChange: (db: PoolClient, result: ReturnType<typeof projectIdentityConnection>) => Promise<unknown>) {
      return data.commitIntent(pool, {
        workspaceId: actor.workspaceId, actorId: actor.id, operationId: change.operation, targetId: id,
        idempotencyKey: key, normalizedInput: change.settings,
      }, {
        async authorize(db) {
          const row = await find(db, actor.workspaceId, id, true);
          if (change.operation !== 'saveIdentityConnection') return;
          const { issuer: supplied, clientId, credentialRef } = change.settings;
          if (!configuredBrokerIssuer(supplied)) throw policy.invalid('Enter a canonical HTTPS issuer URL.');
          if (!matchesBroker(policy.providers[row.provider], { issuer: supplied, client_id: clientId, credential_ref: credentialRef })) {
            throw policy.invalid('Use the issuer, client ID, and credential reference provisioned for this broker.');
          }
        },
        async execute(db) {
          const row = await find(db, actor.workspaceId, id, true);
          if (row.revision !== change.settings.expectedRevision) throw policy.conflict('This record changed. Reopen it and review the current state.');
          let saved: ConnectionRow;
          switch (change.operation) {
            case 'saveIdentityConnection': {
              const { issuer, clientId, credentialRef } = change.settings;
              saved = (await identityConnections.configure(db, actor.workspaceId, id, actor.id,
                { issuer: new URL(issuer).href, clientId, credentialRef }))!;
              break;
            }
            case 'disableIdentityConnection': {
              const reason = change.settings.reason.trim();
              if (!reason) throw policy.invalid('Enter a reason for the change.');
              saved = (await identityConnections.disable(db, actor.workspaceId, id, actor.id, reason))!;
              break;
            }
            case 'verifyIdentityConnection':
              if (!checkedBrokerRevision(row, policy.providers[row.provider])) {
                throw policy.conflict('Complete a successful broker test for this exact configuration first.');
              }
              saved = (await identityConnections.verify(db, actor.workspaceId, id, actor.id))!;
          }
          const result = projectIdentityConnection(saved);
          await onChange(db, result);
          return result;
        },
      }, policy.idempotencyConflict);
    },
    async beginCheck(db: Query, actor: Actor, id: string) {
      const row = await find(db, actor.workspaceId, id);
      if (row.state === 'unconfigured' || !matchesBroker(policy.providers[row.provider], row)) {
        throw policy.conflict('Save the provisioned broker settings before testing the connection.');
      }
      return { provider: row.provider, connectionCheckId: row.id, connectionCheckRevision: row.revision };
    },
    reportCheck(pool: Pool, actor: Actor, id: string, revision: number, passed: boolean, at: Date | undefined,
      onCheck: (db: PoolClient) => Promise<unknown>) {
      return inTransaction(pool, async db => {
        if (!await identityConnections.recordCheck(db, actor.workspaceId, id, revision, passed, at)) return false;
        await onCheck(db);
        return true;
      });
    },
  };
}
