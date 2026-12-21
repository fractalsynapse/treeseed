import type { Pool, PoolClient } from 'pg';
import type { PublishingDataAccess } from '../../runtime/src/data-access.ts';
import type { OperationChannel } from '../../runtime/src/operations.ts';
import type { Json } from '../../runtime/src/digest.ts';
import { selectEffectiveEditions, exactEditionsVisible } from '../../knowledge/src/documents.ts';
import type { ArtifactStore } from '../../knowledge/src/artifacts.ts';

export type WorkspaceMarkdownOperations<Actor> = {
  unavailable(): Error;
  create(actor: Actor, selected: string[] | undefined, key: string, channel: OperationChannel): Promise<unknown>;
  read(actor: Actor, id: string): Promise<unknown>;
  download(actor: Actor, id: string): Promise<Response>;
};

type ActorScope = { workspaceId: string; id: string };
export type MarkdownEdition = { documentId: string; versionId: string; title: string; effectiveAt: string; citationUri: string };
type SavedReceipt = { exportId: string; asOf: string; documentCount: number; filename: string; sha256: string };
export type WorkspaceMarkdownExportPolicy<Actor, Receipt extends SavedReceipt> = {
  authorize(actor: Actor): void;
  unavailable(): Error;
  idempotencyConflict(message: string): Error;
  referenceTime(): Date | undefined;
  visibleEditions(db: Pool | PoolClient, actor: Actor, editions: readonly MarkdownEdition[]): Promise<boolean>;
  prepare(db: PoolClient, actor: Actor, cutoff: Date, selected?: string[]): Promise<{
    editions: MarkdownEdition[]; body: Iterable<string> | AsyncIterable<string>;
  }>;
  receipt(base: SavedReceipt, selected: boolean, origin?: string): Receipt;
};

const singleLine = (value: string) => value.replace(/[\r\n]+/g, ' ');

export function* workspaceMarkdown(title: string, cutoff: Date, editions: readonly {
  entry: MarkdownEdition; number: number; body: string; details: Iterable<string>;
}[]) {
  yield `# ${singleLine(title)} knowledge pack\n\nApproved workspace editions in force as of ${cutoff.toISOString()}.\n\n`;
  for (const { entry, number, body, details } of editions) {
    yield `## ${singleLine(entry.title)}\n\nEdition ${number} · Effective ${entry.effectiveAt}\n\nCitation: ${entry.citationUri}\n\n`;
    yield* details;
    yield body;
    yield '\n\n---\n\n';
  }
}

export function workspaceMarkdownExports<Actor extends ActorScope, Receipt extends SavedReceipt>(
  data: Pick<PublishingDataAccess, 'commitIntent' | 'exports'>, pool: Pool, artifacts: ArtifactStore, policy: WorkspaceMarkdownExportPolicy<Actor, Receipt>, prefix: string,
) {
  async function savedExport(db: Pool | PoolClient, actor: Actor, id: string) {
    policy.authorize(actor);
    return data.exports.readAuthorizedMarkdownArtifact<Receipt, MarkdownEdition>(db, actor.workspaceId, id,
      editions => policy.visibleEditions(db, actor, editions), policy.unavailable);
  }

  return {
    create(actor: Actor, selected: string[] | undefined, idempotencyKey: string, origin?: string) {
      const selection = selected ? [...selected].sort() : undefined;
      return data.commitIntent<Json>(pool, { workspaceId: actor.workspaceId, actorId: actor.id, operationId: 'createKnowledgeExport',
        targetId: actor.workspaceId, idempotencyKey, normalizedInput: { documentIds: selection ?? null } }, {
        async authorize(db, replay) {
          policy.authorize(actor);
          if (replay && typeof replay === 'object' && !Array.isArray(replay) && typeof replay.exportId === 'string') {
            await savedExport(db, actor, replay.exportId);
          }
        },
        async execute(db) {
          const cutoff = policy.referenceTime() ?? new Date();
          const { editions, body } = await policy.prepare(db, actor, cutoff, selection);
          const receipt = await data.exports.saveWorkspaceMarkdown(db, artifacts, actor.workspaceId, cutoff, prefix, editions, body,
            base => policy.receipt(base, Boolean(selection), origin));
          return receipt as unknown as Json;
        },
      }, policy.idempotencyConflict) as Promise<Receipt>;
    },
    async read(actor: Actor, id: string) {
      const saved = await savedExport(pool, actor, id);
      return { ...saved, markdown: await artifacts.read(id) };
    },
    async download(actor: Actor, id: string) {
      const { receipt } = await savedExport(pool, actor, id);
      return data.exports.downloadMarkdownArtifact(artifacts, id, receipt.filename);
    },
  };
}

export function selectEffectiveExportEditions<Book extends { id: string }, Edition, Entry>(
  snapshot: { books: ReadonlyMap<string, Book>; book(id: string): Book; effective(id: string): Edition | undefined },
  requested: readonly string[] | undefined, policy: {
    missingEdition(): Error;
    empty(): Error;
    entry(book: Book, edition: Edition, id: string): Entry;
  },
) {
  const editions = selectEffectiveEditions(snapshot, requested, policy.missingEdition, true).map(({ book, edition }) => {
    const { id } = book;
    return { edition, entry: policy.entry(book, edition, id) };
  });
  if (!editions.length) throw policy.empty();
  return editions;
}

export function workspaceMarkdownSelection<Actor extends ActorScope, Book extends { id: string }, Edition, Snapshot extends {
  books: ReadonlyMap<string, Book>; book(id: string): Book; effective(id: string): Edition | undefined; exact(id: string, version: string): unknown;
}>(data: Pick<PublishingDataAccess, 'workspaces' | 'exports'>, policy: {
  snapshot(db: Pool | PoolClient, actor: Actor, at: Date): Promise<Snapshot>;
  unavailable(): Error;
  missingEdition(): Error;
  empty(): Error;
  entry(snapshot: Snapshot, book: Book, edition: Edition, id: string): MarkdownEdition;
  render(db: PoolClient, snapshot: Snapshot, entries: { entry: MarkdownEdition; edition: Edition }[], title: string):
    Promise<Iterable<string> | AsyncIterable<string>>;
}): Pick<WorkspaceMarkdownExportPolicy<Actor, SavedReceipt>, 'visibleEditions' | 'prepare'> {
  return {
    async visibleEditions(db, actor, editions) {
      return exactEditionsVisible(await policy.snapshot(db, actor, new Date()), editions);
    },
    async prepare(db, actor, cutoff, selection) {
      const workspace = await data.workspaces.readWorkspace(db, actor.workspaceId);
      if (!workspace) throw policy.unavailable();
      const snapshot = await policy.snapshot(db, actor, cutoff);
      const entries = data.exports.orderExportEditions(selectEffectiveExportEditions(snapshot, selection, {
        ...policy, entry: (book, edition, id) => policy.entry(snapshot, book, edition, id),
      }));
      return { editions: entries.map(({ entry }) => entry), body: await policy.render(db, snapshot, entries, workspace.name) };
    },
  };
}
