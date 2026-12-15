import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { reviewDigest } from './editions.ts';
import { inTransaction } from './postgres.ts';

type Database = Pick<PoolClient, 'query'>;
export type Actor = { id: string; email: string; administrator: boolean };
export type Edition = { id: string; book_id: string; number: number; title: string; markdown: string; related: string | null };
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

export function publishingStore(pool: Pool, policy: PublishingPolicy = {}) {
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
    const { rows } = await pool.query<Edition>('SELECT e.* FROM tree_editions e JOIN tree_books b ON b.id = e.book_id WHERE b.group_id = $1 ORDER BY e.title, e.number DESC', [group]);
    return rows;
  }

  async function editions(actor: Actor, book: string) {
    const { rows: [record] } = await pool.query<{ group_id: string }>('SELECT group_id FROM tree_books WHERE id = $1', [recordId(book)]);
    if (!record) throw new PublishingError(404, 'Record unavailable.');
    await requireRole(pool, actor, record.group_id, 'reader');
    const { rows } = await pool.query<Edition>('SELECT * FROM tree_editions WHERE book_id = $1 ORDER BY number DESC', [book]);
    return { group: record.group_id, editions: rows };
  }

  async function saveEdition(actor: Actor, input: SaveEdition) {
    if (!input.markdown.trim() || input.markdown.length > 2_000_000) throw new PublishingError(400, 'Enter a Markdown document of up to two million characters.');
    return inTransaction(pool, async db => {
      await requireRole(db, actor, input.group, 'editor');
      const book = input.book ? recordId(input.book) : randomUUID();
      let number = 1;
      if (input.book) {
        const { rowCount } = await db.query('SELECT id FROM tree_books WHERE id = $1 AND group_id = $2 FOR UPDATE', [book, input.group]);
        if (!rowCount) throw new PublishingError(404, 'Record unavailable.');
        const { rows: [head] } = await db.query<Edition>('SELECT id, number FROM tree_editions WHERE book_id = $1 ORDER BY number DESC LIMIT 1', [book]);
        if (!head || head.id !== input.base) throw new PublishingError(409, 'A newer edition exists. Reopen the book before revising.');
        number = head.number + 1;
      } else await db.query('INSERT INTO tree_books VALUES ($1, $2)', [book, input.group]);
      const related = input.related ? recordId(input.related) : null;
      if (related) {
        const { rowCount } = await db.query('SELECT e.id FROM tree_editions e JOIN tree_books b ON b.id = e.book_id WHERE e.id = $1 AND b.group_id = $2', [related, input.group]);
        if (!rowCount) throw new PublishingError(400, 'Choose a linked edition from this working group.');
      }
      await policy.checkEdition?.({ ...actor }, { ...input, title: titleText(input.title) });
      await db.query('INSERT INTO tree_editions VALUES ($1, $2, $3, $4, $5, $6, $7)',
        [randomUUID(), book, number, titleText(input.title), input.markdown, related, actor.id]);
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
    const { rows: manifest } = await db.query<Edition>(`SELECT e.id, e.book_id, e.number, e.title, e.markdown, e.related
      FROM unnest($1::uuid[]) WITH ORDINALITY AS p(id, ord)
      JOIN tree_editions e ON e.id = p.id JOIN tree_books b ON b.id = e.book_id
      WHERE b.group_id = $2 ORDER BY p.ord`, [pins.map(recordId), entry.group_id]);
    if (manifest.length !== pins.length || new Set(manifest.map(edition => edition.book_id)).size !== manifest.length) {
      throw new PublishingError(400, 'Choose one available edition per book in the working group.');
    }
    const projected = manifest.map(({ related, ...edition }) => ({ ...edition, related: related && pins.includes(related) ? related : null }));
    if (policy.checkRelease) await policy.checkRelease({ ...actor }, { ...entry }, projected.map(edition => ({ ...edition })));
    return { entry, manifest: projected };
  }

  async function stageRelease(actor: Actor, id: string, pins: string[]) {
    return inTransaction(pool, async db => {
      const projection = await projectRelease(actor, id, pins, db);
      const reviewId = randomUUID();
      await db.query(`INSERT INTO tree_release_reviews (id, collection_id, reviewer_id, edition_ids, projection_digest, expires_at)
        VALUES ($1,$2,$3,$4,$5,clock_timestamp() + interval '30 minutes')`,
      [reviewId, id, actor.id, pins, reviewDigest(projection)]);
      return { ...projection, reviewId };
    });
  }

  async function publish(actor: Actor, id: string, reviewId: string) {
    return inTransaction(pool, async db => {
      recordId(reviewId);
      const entry = await collection(actor, id, 'publisher', db);
      await db.query('SELECT id FROM tree_collections WHERE id = $1 FOR UPDATE', [entry.id]);
      const { rows: [review] } = await db.query<{ edition_ids: string[]; projection_digest: string; expired: boolean }>(
        `SELECT edition_ids, projection_digest, expires_at <= clock_timestamp() AS expired
        FROM tree_release_reviews WHERE id = $1 AND collection_id = $2 AND reviewer_id = $3`, [reviewId, id, actor.id]);
      if (!review) throw new PublishingError(404, 'Release review unavailable.');
      const { rowCount } = await db.query('SELECT id FROM tree_releases WHERE collection_id = $1 AND id = $2', [entry.id, reviewId]);
      if (rowCount) return { slug: entry.slug, id: reviewId };
      if (review.expired) throw new PublishingError(409, 'This release review expired. Preview the collection again.');
      const projection = await projectRelease(actor, id, review.edition_ids, db);
      if (reviewDigest(projection) !== review.projection_digest) {
        throw new PublishingError(409, 'The collection changed. Preview the release again.');
      }
      const { entry: reviewed, manifest } = projection;
      const markdown = [`# ${reviewed.title}`, ...manifest.map(item => `## ${item.title} · Edition ${item.number}\n\n${item.markdown}`)].join('\n\n') + '\n';
      await db.query('INSERT INTO tree_releases (id, collection_id, title, manifest, markdown) VALUES ($1,$2,$3,$4,$5)',
        [reviewId, reviewed.id, reviewed.title, JSON.stringify(manifest), markdown]);
      await db.query('UPDATE tree_collections SET current_release = $2 WHERE id = $1', [reviewed.id, reviewId]);
      return { slug: reviewed.slug, id: reviewId };
    });
  }

  async function releaseHistory(actor: Actor, id: string) {
    await collection(actor, id);
    const { rows } = await pool.query<Pick<Release, 'id' | 'withdrawn_at'>>('SELECT id, withdrawn_at FROM tree_releases WHERE collection_id = $1 ORDER BY issued_at DESC', [id]);
    return rows;
  }

  async function withdraw(actor: Actor, id: string, release: string) {
    return inTransaction(pool, async db => {
      await collection(actor, id, 'publisher', db);
      const result = await db.query('UPDATE tree_releases SET withdrawn_at = COALESCE(withdrawn_at, now()) WHERE collection_id = $1 AND id = $2', [id, recordId(release)]);
      if (!result.rowCount) throw new PublishingError(404, 'Release unavailable.');
    });
  }

  async function publicRelease(slug: string, id?: string) {
    const { rows: [release] } = await pool.query<Release>(`SELECT r.* FROM tree_collections c
      JOIN tree_releases r ON r.collection_id = c.id AND r.id = COALESCE($2::uuid, c.current_release)
      WHERE c.slug = $1 AND r.withdrawn_at IS NULL`, [slug, id ? recordId(id) : null]);
    if (!release) throw new PublishingError(404, 'Release unavailable.');
    return release;
  }

  async function publicLibrary() {
    const { rows } = await pool.query<{ slug: string; title: string }>(`SELECT c.slug, r.title FROM tree_collections c
      JOIN tree_releases r ON r.id = c.current_release WHERE r.withdrawn_at IS NULL ORDER BY r.title`);
    return rows;
  }

  return { collections, groups, createGroup, setMember, groupEditions, editions, saveEdition, createCollection,
    collection, stageRelease, publish, releaseHistory, withdraw, publicRelease, publicLibrary };
}
