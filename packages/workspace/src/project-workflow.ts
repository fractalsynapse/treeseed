import type { Pool, PoolClient } from 'pg';
import type { PublishingDataAccess } from '../../runtime/src/data-access.ts';
import type { Json } from '../../runtime/src/digest.ts';
import { normalizeProjectFields, projectRecords, type ProjectFields, type ProjectPatch, type ProjectRow } from './projects.ts';

type ProjectActor = { id: string; workspaceId: string };
export type ProjectPolicy<Actor, View extends Json> = {
  authorizeManager(actor: Actor): void;
  authorizeTeam(actor: Actor, team: string): void;
  project(actor: Actor, row: ProjectRow): View;
  updatedView(db: PoolClient, actor: Actor, row: ProjectRow): Promise<View>;
  replay(actor: Actor, result: View): View;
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
        async authorize() {
          policy.authorizeManager(actor);
          if (fields.teamId) policy.authorizeTeam(actor, fields.teamId);
        },
        async execute(db) {
          const row = await projectRecords.create(db, actor.workspaceId, fields);
          const result = policy.project(actor, row);
          await policy.changed(db, actor, result);
          return result;
        },
        replay: async (_db, result) => policy.replay(actor, result),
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
          if (fields.teamId) policy.authorizeTeam(actor, fields.teamId);
          current = row;
        },
        async execute(db) {
          if (current.revision !== expectedRevision) throw policy.conflict('This record changed. Reopen it and review the current state.');
          const saved = await projectRecords.update(db, actor.workspaceId, current, fields, state);
          const result = await policy.updatedView(db, actor, saved);
          await policy.changed(db, actor, result, current);
          return result;
        },
        replay: async (_db, result) => policy.replay(actor, result),
      }, policy.idempotencyConflict);
    },
  };
}
