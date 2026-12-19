import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import type { PublishingDataAccess } from '../../../runtime/src/data-access.ts';
import type { Json } from '../../../runtime/src/digest.ts';

type Query = Pick<Pool, 'query'>;
type File = { sha256: string; source: string; asOf: string; profile: string };
type Review = { importId: string; setupRevision: number; profile: string };
type Commit = { action: string; fileSha256: string; expectedSetupRevision: number };
type ReviewBase = { importId: string; fileSha256: string; sourceName: string; sourceAsOf: string; setupRevision: number; expiresAt: string };

export function workspaceXmlImports<Actor, Source extends File, Preview extends Review & Json, Payload extends Json,
  Receipt extends Json, Input extends Commit & Json, Binding extends Json>(
  data: Pick<PublishingDataAccess, 'commitIntent' | 'xmlImports' | 'workspaceBackups'>, pool: Pool, workspace: string, policy: {
    actor(actor: Actor): string;
    readFile(stream: ReadableStream<Uint8Array>): Promise<Source>;
    checkFresh(db: Query, actor: Actor, expected: number, lock: boolean): Promise<void>;
    checkOwner(db: PoolClient, actor: Actor): Promise<boolean>;
    prepare(db: PoolClient, actor: Actor, file: Source, base: ReviewBase): Promise<{ review: Preview; payload: Payload }>;
    isRestore(input: Input): boolean;
    actionFor(profile: string): string;
    replay(db: PoolClient, id: string, input: Input): Promise<Binding | null>;
    apply(db: PoolClient, actor: Actor, id: string, input: Input, payload: Payload): Promise<{ binding: Binding | null; source?: string; administrator?: string }>;
    now?(input: Input): Date | undefined;
    receipt(input: Input, staged: { id: string; sha256: string; profile: string; workspace: string; completedAt: string }): Receipt;
    invalid(): Error;
    unavailable(): Error;
    idempotencyConflict(message: string): Error;
  },
) {
  async function requireStage(db: Query, actor: Actor, id: string) {
    const stage = await data.xmlImports.find<Preview, Payload, Receipt>(db, workspace, id, policy.actor(actor));
    if (!stage || (!stage.receipt && stage.expires_at.getTime() <= Date.now())) throw policy.unavailable();
    return stage;
  }

  return {
    async stage(actor: Actor, expected: number, key: string, stream: ReadableStream<Uint8Array>) {
      await policy.checkFresh(pool, actor, expected, false);
      const file = await policy.readFile(stream);
      return data.commitIntent<Preview>(pool, { workspaceId: workspace, actorId: policy.actor(actor), targetId: workspace,
        operationId: 'stageKnowledgeXmlImport', idempotencyKey: key, normalizedInput: { expected, sha256: file.sha256 } }, {
        async authorize(db, replay) {
          await policy.checkFresh(db, actor, expected, true);
          if (replay) await requireStage(db, actor, replay.importId);
        },
        async execute(db) {
          const id = 'xml_import_' + randomUUID();
          const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
          if (file.profile === 'historical_knowledge') await data.workspaceBackups.lockArchiveArtifacts(db, workspace);
          const { review, payload } = await policy.prepare(db, actor, file, {
            importId: id, fileSha256: file.sha256, sourceName: file.source, sourceAsOf: file.asOf, setupRevision: expected, expiresAt,
          });
          await data.xmlImports.stage(db, { id, workspace, owner: policy.actor(actor), sha256: file.sha256, review, payload, expiresAt });
          return review;
        },
      }, policy.idempotencyConflict);
    },
    async read(actor: Actor, id: string) {
      const row = await requireStage(pool, actor, id);
      if (!row.receipt) await policy.checkFresh(pool, actor, row.review.setupRevision, false);
      return row.review;
    },
    async receipt(actor: Actor | null, id: string, participant?: string) {
      const receipt = await data.xmlImports.receipt<Receipt>(pool, workspace, id, actor ? policy.actor(actor) : null, participant ?? null);
      if (!receipt) throw policy.unavailable();
      return receipt;
    },
    commit(actor: Actor, id: string, key: string, input: Input) {
      return data.commitIntent<{ receipt: Receipt; binding: Binding | null }>(pool, {
        workspaceId: workspace, actorId: policy.actor(actor), targetId: id,
        operationId: 'commitKnowledgeXmlImport', idempotencyKey: key, normalizedInput: input,
      }, {
        async authorize(db) {
          const owner = await policy.checkOwner(db, actor);
          if (policy.isRestore(input)) await data.workspaceBackups.lockArchiveArtifacts(db, workspace);
          const row = await requireStage(db, actor, id);
          if (!row.receipt && !owner) throw policy.unavailable();
        },
        async execute(db) {
          const row = await requireStage(db, actor, id);
          if (input.action !== policy.actionFor(row.review.profile) || input.fileSha256 !== row.file_sha256
            || input.expectedSetupRevision !== row.review.setupRevision) throw policy.invalid();
          if (row.receipt) return { receipt: row.receipt, binding: await policy.replay(db, id, input) };
          const completedAt = (policy.now?.(input) ?? new Date()).toISOString();
          await policy.checkFresh(db, actor, input.expectedSetupRevision, false);
          if (!row.payload) throw policy.unavailable();
          const { binding, source, administrator } = await policy.apply(db, actor, id, input, row.payload);
          const receipt = policy.receipt(input, { id, sha256: row.file_sha256, profile: row.review.profile, workspace: source ?? workspace, completedAt });
          await data.xmlImports.finish(db, workspace, id, receipt, administrator);
          return { receipt, binding };
        },
      }, policy.idempotencyConflict);
    },
  };
}
