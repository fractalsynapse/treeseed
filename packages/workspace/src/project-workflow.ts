import type { Pool, PoolClient } from 'pg';
import type { PublishingDataAccess } from '../../runtime/src/data-access.ts';
import type { Json } from '../../runtime/src/digest.ts';
import { normalizeProjectFields, projectRecords, type ProjectFields, type ProjectPatch, type ProjectRow } from './projects.ts';

type ProjectActor = { id: string; workspaceId: string };
export type ProjectPolicy<Actor, View extends Json> = {
  authorizeManager(actor: Actor): void;
  authorizeCurrent?(db: PoolClient, actor: Actor, row?: ProjectRow): Promise<void>;
  authorizeTeam(db: PoolClient, actor: Actor, team: string): Promise<unknown>;
  project(db: PoolClient, actor: Actor, row: ProjectRow): Promise<View>;
  updatedView(db: PoolClient, actor: Actor, row: ProjectRow): Promise<View>;
  replay(db: PoolClient, actor: Actor, result: View): Promise<View>;
  changed(db: PoolClient, actor: Actor, result: View, previous?: ProjectRow): Promise<unknown>;
  invalid(message: string): Error;
  conflict(message: string): Error;
  unavailable(): Error;
  idempotencyConflict(message: string): Error;
};

export function workspaceProjects<Actor extends ProjectActor, View extends Json>(
  data: Pick<PublishingDataAccess, 'commitIntent'>, pool: Pool, policy: ProjectPolicy<Actor, View>,
) {
  return {
    create(actor: Actor, input: ProjectFields, key: string) {
      const fields = normalizeProjectFields(input, policy.invalid);
      return data.commitIntent(pool, {
        workspaceId: actor.workspaceId, actorId: actor.id, operationId: 'createProject',
        targetId: actor.workspaceId, idempotencyKey: key, normalizedInput: fields,
      }, {
        async authorize(db) {
          policy.authorizeManager(actor);
          if (fields.teamId) await policy.authorizeTeam(db, actor, fields.teamId);
          else await policy.authorizeCurrent?.(db, actor);
        },
        async execute(db) {
          const row = await projectRecords.create(db, actor.workspaceId, fields);
          const result = await policy.project(db, actor, row);
          await policy.changed(db, actor, result);
          return result;
        },
        replay: (db, result) => policy.replay(db, actor, result),
      }, policy.idempotencyConflict);
    },
    update(actor: Actor, id: string, input: ProjectPatch, key: string) {
      const { expectedRevision, state, ...values } = input;
      const fields = normalizeProjectFields(values, policy.invalid);
      let current: ProjectRow;
      return data.commitIntent(pool, {
        workspaceId: actor.workspaceId, actorId: actor.id, operationId: 'updateProject',
        targetId: id, idempotencyKey: key, normalizedInput: { ...fields, expectedRevision, ...(state && { state }) },
      }, {
        async authorize(db) {
          policy.authorizeManager(actor);
          const row = await projectRecords.lock(db, actor.workspaceId, id);
          if (!row) throw policy.unavailable();
          await policy.authorizeCurrent?.(db, actor, row);
          if (!fields.teamId) await policy.authorizeCurrent?.(db, actor);
          if (fields.teamId) await policy.authorizeTeam(db, actor, fields.teamId);
          current = row;
        },
        async execute(db) {
          if (current.revision !== expectedRevision) throw policy.conflict('This record changed. Reopen it and review the current state.');
          const saved = await projectRecords.update(db, actor.workspaceId, current, fields, state);
          const result = await policy.updatedView(db, actor, saved);
          await policy.changed(db, actor, result, current);
          return result;
        },
        replay: (db, result) => policy.replay(db, actor, result),
      }, policy.idempotencyConflict);
    },
  };
}
