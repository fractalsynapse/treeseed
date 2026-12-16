import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import type { ReleaseRow, Series } from './publishing/releases.ts';
import { releaseService, type ReleaseService } from './publishing/release-service.ts';
import { inTransaction } from './postgres.ts';
import { documentVersions, insertDocument, lockDocument, type DocumentVersions } from './documents.ts';

type Database = Pick<PoolClient, 'query'>;
export type Actor = { id: string; email: string; administrator: boolean };
export type Edition = { id: string; book_id: string; number: number; title: string; markdown: string; related: string | null };
type CollectionBook = { id: string; team_id: string | null };
type CollectionEdition = { id: string; document_id: string; number: number; content: { title: string; bodyMarkdown: string; related?: string } };
const workspaceId = 'standalone';
const editionFromRow = (row: CollectionEdition): Edition => ({
  id: row.id, book_id: row.document_id, number: row.number, title: row.content.title,
  markdown: row.content.bodyMarkdown, related: row.content.related ?? null,
});
export type Collection = { id: string; title: string; slug: string; group_id: string };
export type Release = { id: string; title: string; manifest: Edition[]; markdown: string; withdrawn_at: Date | null };

export class PublishingError extends Error {
  readonly status: 400 | 403 | 404 | 409 | 422 | 503;

  constructor(status: number, message: string) {
    super(message);
    if (status !== 400 && status !== 403 && status !== 404 && status !== 409 && status !== 422 && status !== 503) throw new Error('Unsupported publishing status.');
    this.status = status;
  }
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export function recordId(value: unknown) {
  if (typeof value !== 'string' || !uuid.test(value)) throw new PublishingError(404, 'Record unavailable.');
  return value;
}

export function titleText(value: unknown) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > 160) throw new PublishingError(400, 'Enter a title of up to 160 characters.');
  return value.trim();
}

type Role = 'reader' | 'editor' | 'publisher';
const ranks = { reader: 1, editor: 2, publisher: 3 };

async function requireRole(db: Database, actor: Actor, group: string, role: Role) {
  recordId(group);
  const { rows: [membership] } = await db.query<{ role: Role | null }>(
    'SELECT m.role FROM tree_groups g LEFT JOIN tree_members m ON m.group_id = g.id AND m.user_id = $2 WHERE g.id = $1', [group, actor.id]);
  if (!membership || (!actor.administrator && !membership.role)) throw new PublishingError(404, 'Record unavailable.');
  if (!actor.administrator && ranks[membership.role!] < ranks[role]) throw new PublishingError(403, 'Your group role does not permit this change.');
}

export type SaveEdition = {
  title: string; markdown: string; group: string; book?: string; base?: string; related?: string;
};

export type PublishingPolicy = {
  checkEdition?(actor: Readonly<Actor>, edition: Readonly<SaveEdition>): void | Promise<void>;
  checkRelease?(actor: Readonly<Actor>, collection: Readonly<Collection>, manifest: ReadonlyArray<Readonly<Edition>>): void | Promise<void>;
};

export function publishingStore(
  pool: Pool, policy: PublishingPolicy = {}, releases: ReleaseService = releaseService, versions: DocumentVersions = documentVersions,
) {
  async function collections(actor: Actor) {
    const { rows } = await pool.query<Collection>(
      'SELECT c.* FROM tree_collections c LEFT JOIN tree_members m ON m.group_id = c.group_id AND m.user_id = $1 WHERE $2 OR m.role IS NOT NULL ORDER BY c.title',
      [actor.id, actor.administrator]);
    return rows;
  }

  async function groups(actor: Actor) {
    const { rows } = await pool.query<{ id: string; name: string; role: Role }>(
      "SELECT g.id, g.name, CASE WHEN $2 THEN 'publisher' ELSE m.role END AS role FROM tree_groups g LEFT JOIN tree_members m ON m.group_id = g.id AND m.user_id = $1 WHERE $2 OR m.role IS NOT NULL ORDER BY g.name",
      [actor.id, actor.administrator]);
    return rows;
  }

  async function createGroup(actor: Actor, name: string) {
    if (!actor.administrator) throw new PublishingError(403, 'Only the installation administrator can manage groups.');
    const result = await pool.query('INSERT INTO tree_groups VALUES ($1, $2) ON CONFLICT (name) DO NOTHING', [randomUUID(), titleText(name)]);
    if (result.rowCount === 0) throw new PublishingError(409, 'A group already has that name.');
  }

  async function setMember(actor: Actor, group: string, email: string, role: string) {
    if (!actor.administrator) throw new PublishingError(403, 'Only the installation administrator can manage groups.');
    if (!['reader', 'editor', 'publisher', 'remove'].includes(role)) throw new PublishingError(400, 'Choose a group role.');
    await inTransaction(pool, async db => {
      await requireRole(db, actor, group, 'publisher');
      const { rows } = await db.query<{ id: string }>('SELECT id FROM tree_users WHERE lower(email) = lower($1)', [email.trim()]);
      if (rows.length !== 1) throw new PublishingError(400, 'Ask the participant to sign in first and enter their verified email.');
      if (role === 'remove') await db.query('DELETE FROM tree_members WHERE group_id = $1 AND user_id = $2', [group, rows[0]!.id]);
      else await db.query('INSERT INTO tree_members VALUES ($1, $2, $3) ON CONFLICT (group_id, user_id) DO UPDATE SET role = EXCLUDED.role', [group, rows[0]!.id, role]);
    });
  }

  async function groupEditions(actor: Actor, group: string) {
    await requireRole(pool, actor, group, 'reader');
    const rows = await versions.readEditionRows<CollectionBook, CollectionEdition>(pool, { workspaceId, teams: [group] }, new Date());
    return rows.flatMap(({ edition }) => edition ? [editionFromRow(edition)] : [])
      .sort((left, right) => left.title.localeCompare(right.title) || right.number - left.number);
  }

  async function editions(actor: Actor, book: string) {
    const { rows: [record] } = await pool.query<{ team_id: string }>(
      'SELECT team_id FROM governance_books WHERE id = $1 AND workspace_id = $2', [recordId(book), workspaceId]);
    if (!record) throw new PublishingError(404, 'Record unavailable.');
    await requireRole(pool, actor, record.team_id, 'reader');
    const history = await versions.listStoredEditions<CollectionEdition>(pool, book);
    return { group: record.team_id, editions: history.map(editionFromRow) };
  }

  async function saveEdition(actor: Actor, input: SaveEdition) {
    if (!input.markdown.trim() || input.markdown.length > 2_000_000) throw new PublishingError(400, 'Enter a Markdown document of up to two million characters.');
    return inTransaction(pool, async db => {
      await requireRole(db, actor, input.group, 'editor');
      const book = input.book ? recordId(input.book) : randomUUID();
      const scoped = { workspaceId, teams: [input.group] };
      let head: string | null = null;
      const stale = () => new PublishingError(409, 'A newer edition exists. Reopen the book before revising.');
      if (input.book) {
        const target = await lockDocument(db, scoped, book);
        if (target?.team_id !== input.group) throw new PublishingError(404, 'Record unavailable.');
        head = await versions.readHeadEditionId(db, book) ?? null;
        if (!head) throw stale();
      }
      await versions.saveDocumentVersion(db, {
        documentId: book, baseVersionId: input.book ? input.base ?? null : null, currentVersionId: head, invalidBase: stale,
        async prepare() {
          const related = input.related ? recordId(input.related) : null;
          if (related) {
            const { rowCount } = await db.query(`SELECT e.id FROM governance_editions e JOIN governance_books b ON b.id = e.document_id
              WHERE e.id = $1 AND b.team_id = $2 AND b.workspace_id = $3`, [related, input.group, workspaceId]);
            if (!rowCount) throw new PublishingError(400, 'Choose a linked edition from this working group.');
          }
          const title = titleText(input.title);
          await policy.checkEdition?.({ ...actor }, { ...input, title });
          if (!input.book) await insertDocument(db, { id: book, workspaceId, kind: 'book', title, teamId: input.group, visibility: 'team' });
          return { authorId: actor.id, now: new Date(), content: { title, bodyMarkdown: input.markdown, related } };
        },
      });
      return book;
    });
  }

  async function createCollection(actor: Actor, group: string, title: string, slug: string) {
    await requireRole(pool, actor, group, 'editor');
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || slug.length > 100) throw new PublishingError(400, 'Use a short slug with lowercase letters, numbers and hyphens.');
    const id = randomUUID();
    const { rowCount } = await pool.query('INSERT INTO tree_collections (id, group_id, slug, title) VALUES ($1, $2, $3, $4) ON CONFLICT (slug) DO NOTHING',
      [id, group, slug, titleText(title)]);
    if (!rowCount) throw new PublishingError(409, 'That collection address is already in use.');
    return id;
  }

  async function collection(actor: Actor, id: string, role: Role = 'reader', db: Database = pool) {
    const { rows: [entry] } = await db.query<Collection>('SELECT * FROM tree_collections WHERE id = $1', [recordId(id)]);
    if (!entry) throw new PublishingError(404, 'Record unavailable.');
    await requireRole(db, actor, entry.group_id, role);
    return entry;
  }

  async function projectRelease(actor: Actor, id: string, pins: string[], db: Database = pool) {
    const entry = await collection(actor, id, 'publisher', db);
    if (!pins.length || pins.length > 100 || new Set(pins).size !== pins.length) throw new PublishingError(400, 'Choose between 1 and 100 distinct editions.');
    const { rows } = await db.query<CollectionEdition>(`SELECT e.id, e.document_id, e.number, e.content
      FROM unnest($1::text[]) WITH ORDINALITY AS p(id, ord)
      JOIN governance_editions e ON e.id = p.id JOIN governance_books b ON b.id = e.document_id
      WHERE b.team_id = $2 AND b.workspace_id = $3 ORDER BY p.ord`, [pins.map(recordId), entry.group_id, workspaceId]);
    const manifest = rows.map(editionFromRow);
    if (manifest.length !== pins.length || new Set(manifest.map(edition => edition.book_id)).size !== manifest.length) {
      throw new PublishingError(400, 'Choose one available edition per book in the working group.');
    }
    const projected = manifest.map(({ related, ...edition }) => ({ ...edition, related: related && pins.includes(related) ? related : null }));
    if (policy.checkRelease) await policy.checkRelease({ ...actor }, { ...entry }, projected.map(edition => ({ ...edition })));
    return { entry, manifest: projected };
  }

  const scope = (actor: Actor) => ({ workspaceId, actorId: actor.id });
  type CollectionReview = { collectionId: string; pins: string[]; digest: string; canPublish: boolean };
  type CollectionPublication = Pick<Release, 'title' | 'manifest' | 'markdown'>;
  const series = ({ id, slug }: Collection, versionId: string | null): Series => ({ kind: 'collection', id, slug, versionId });
  const release = ({ id, payload, withdrawn_at }: ReleaseRow<CollectionPublication>) => ({ id, ...payload, withdrawn_at });

  async function stageRelease(actor: Actor, id: string, pins: string[]) {
    return inTransaction(pool, db => releases.stageReleaseReview(db, scope(actor), randomUUID(), undefined, async ({ id: reviewId }) => {
      const projection = await projectRelease(actor, id, pins, db);
      const review: CollectionReview = { collectionId: id, pins, digest: releases.projectedReview(projection, []).digest, canPublish: true };
      return { review, result: { ...projection, reviewId } };
    }));
  }

  async function publish(actor: Actor, id: string, reviewId: string) {
    return inTransaction(pool, async db => {
      recordId(reviewId);
      const entry = await collection(actor, id, 'publisher', db);
      await releases.lockReleases(db, workspaceId);
      const review = await releases.findReview<CollectionReview>(db, scope(actor), reviewId);
      if (review?.preview.collectionId !== id) throw new PublishingError(404, 'Release review unavailable.');
      const result = { slug: entry.slug, id: reviewId };
      const now = await releases.publicationTime(db);
      return releases.confirmRelease({
        saved: review.preview, expiresAt: review.expires_at, now, digest: review.preview.digest, replayExpired: true,
        async existing() { return await releases.findReleaseFromReview(db, workspaceId, reviewId) ? result : undefined; },
        async project() { return releases.projectedReview(await projectRelease(actor, id, review.preview.pins, db), []); },
        async commit({ entry: reviewed, manifest }) {
          const markdown = [`# ${reviewed.title}`, ...manifest.map(item => `## ${item.title} · Edition ${item.number}\n\n${item.markdown}`)].join('\n\n') + '\n';
          await releases.saveRelease(db, scope(actor), { id: reviewId, series: series(reviewed, reviewId), reviewId,
            projection: { title: reviewed.title, manifest, markdown }, now });
          return result;
        },
        reject(reason) {
          throw new PublishingError(409, reason === 'preview_expired' ? 'This release review expired. Preview the collection again.'
            : 'The collection changed. Preview the release again.');
        },
      });
    });
  }

  async function releaseHistory(actor: Actor, id: string) {
    const entry = await collection(actor, id);
    return (await releases.listReleases(pool, workspaceId, { slug: entry.slug })).map(({ id, withdrawn_at }) => ({ id, withdrawn_at }));
  }

  async function withdraw(actor: Actor, id: string, releaseId: string) {
    return inTransaction(pool, async db => {
      const entry = await collection(actor, id, 'publisher', db);
      await releases.lockReleases(db, workspaceId);
      const { rows: [row] } = await db.query<{ slug: string; withdrawn_at: Date | null }>(
        'SELECT slug, withdrawn_at FROM publications WHERE workspace_id = $1 AND id = $2', [workspaceId, recordId(releaseId)]);
      if (row?.slug !== entry.slug) throw new PublishingError(404, 'Release unavailable.');
      if (!row.withdrawn_at) await releases.withdrawRelease(db, scope(actor), releaseId, await releases.publicationTime(db), 'Collection withdrawn');
    });
  }

  async function publicRelease(slug: string, id?: string) {
    const saved = await releases.findPublicRelease<CollectionPublication>(pool, workspaceId, slug, id ? recordId(id) : undefined);
    if (!saved) throw new PublishingError(404, 'Release unavailable.');
    return release(saved);
  }

  async function publicLibrary() {
    const { rows } = await pool.query<{ slug: string; title: string }>(`SELECT slug, title FROM (
      SELECT DISTINCT ON (slug) slug, payload->>'title' AS title, withdrawn_at
      FROM publications WHERE workspace_id = $1 ORDER BY slug, publication_sequence DESC
    ) latest WHERE withdrawn_at IS NULL ORDER BY title`, [workspaceId]);
    return rows;
  }

  return { collections, groups, createGroup, setMember, groupEditions, editions, saveEdition, createCollection,
    collection, stageRelease, publish, releaseHistory, withdraw, publicRelease, publicLibrary };
}
