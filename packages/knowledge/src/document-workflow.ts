import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient, QueryResultRow } from 'pg';
import type { PublishingDataAccess } from '../../runtime/src/data-access.ts';
import type { Json } from '../../runtime/src/digest.ts';
import type { DocumentScope, DocumentVersions } from './documents.ts';

type Scope = { workspaceId: string; actorId: string };
export type NewDocument = { type: string; title: string; teamId?: string; visibility?: 'organization' | 'team' };

export type DocumentCreationPolicy<Input extends NewDocument, Result extends Json> = {
  authorize(db: PoolClient, values: { teamId: string | null; visibility: 'organization' | 'team'; title: string }): Promise<void>;
  project(db: PoolClient, record: { id: string; type: Input['type']; title: string; teamId: string | null;
    visibility: 'organization' | 'team'; effectiveVersionId: null }): Promise<Result>;
  conflict(message: string): Error;
};

export function createWorkspaceDocument<Input extends NewDocument, Result extends Json>(
  data: Pick<PublishingDataAccess, 'commitIntent' | 'versions'>, pool: Pool, scope: Scope, input: Input, idempotencyKey: string,
  policy: DocumentCreationPolicy<Input, Result>,
) {
  const title = input.title.trim();
  const teamId = input.teamId ?? null;
  const visibility = input.visibility ?? 'organization';
  return data.commitIntent<Result>(pool, {
    ...scope, operationId: 'createDocument', targetId: teamId ?? scope.workspaceId, idempotencyKey,
    normalizedInput: { ...input, teamId, visibility, title },
  }, {
    authorize: db => policy.authorize(db, { teamId, visibility, title }),
    async execute(db) {
      const id = `doc_${randomUUID()}`;
      await data.versions.insertDocument(db, { id, workspaceId: scope.workspaceId, kind: input.type, title, teamId, visibility });
      return policy.project(db, { id, type: input.type, title, teamId, visibility, effectiveVersionId: null });
    },
  }, policy.conflict);
}

export type EditionRevision = { title: string; baseVersionId: string | null };

export type DocumentRevisionPolicy<Row extends QueryResultRow, Result extends Json> = {
  normalize(db: PoolClient, title: string): Promise<Json>;
  authorize(db: PoolClient, target: NonNullable<Awaited<ReturnType<DocumentVersions['lockDocument']>>>, replay?: Result): Promise<void>;
  prepare(db: PoolClient, now: Date, title: string): Promise<{
    currentVersionId: string | null;
    content(): Promise<object>;
    project(entry: Row): Promise<Result>;
  }>;
  unavailable(): Error;
  invalidTitle(): Error;
  invalidBase(currentVersionId: string | null): Error;
  conflict(message: string): Error;
};

export function reviseWorkspaceDocument<Row extends QueryResultRow, Result extends Json>(
  data: Pick<PublishingDataAccess, 'commitIntent'>, versions: DocumentVersions, pool: Pool,
  scope: Scope & DocumentScope, documentId: string, input: EditionRevision, idempotencyKey: string,
  policy: DocumentRevisionPolicy<Row, Result>,
) {
  const title = input.title.trim();
  return data.commitIntent<Result>(pool, {
    workspaceId: scope.workspaceId, actorId: scope.actorId, operationId: 'createDocumentVersion', targetId: documentId, idempotencyKey,
    normalizedInput: db => policy.normalize(db, title),
  }, {
    async authorize(db, replay) {
      const target = await versions.lockDocument(db, scope, documentId);
      if (!target) throw policy.unavailable();
      await policy.authorize(db, target, replay);
    },
    async execute(db) {
      if (!title) throw policy.invalidTitle();
      const now = new Date();
      const edition = await policy.prepare(db, now, title);
      const entry = await versions.saveDocumentVersion<Row>(db, {
        documentId, baseVersionId: input.baseVersionId, currentVersionId: edition.currentVersionId, idPrefix: 'ver_',
        invalidBase: policy.invalidBase,
        async prepare() { return { authorId: scope.actorId, now, content: await edition.content() }; },
      });
      return edition.project(entry);
    },
  }, policy.conflict);
}
