import { createHash, randomUUID } from 'node:crypto';
import type { Context } from 'cordis';
import type { PoolClient } from 'pg';
import { definePlugin } from '../../sdk/src/sdk.ts';
import type { Actor } from '../../access/src/publishing-identity.ts';
import { inTransaction } from '../../runtime/src/postgres.ts';
import { recordId } from '../../runtime/src/record-input.ts';
import type { BookOutline } from './book-outline.ts';
import type {} from './publishing-editions.ts';
import type {} from '../../workspace/src/working-groups.ts';
import type {} from '../../runtime/src/database.ts';
import { evidenceKey, evidencePlacements, mediaKind, type EvidencePlacement, type ReaderEvidence } from './evidence-links.ts';
import { changedEvidence, evidenceText, evidenceUrl, invalidEvidence, readMedia, unavailableEvidence,
  type EvidenceData, type EvidenceFields, type EvidenceType } from './evidence-input.ts';
import { publicReleasePath, sectionAnchor, workspaceEditionPath } from './publishing-references.ts';

type Query = Pick<PoolClient, 'query'>;
type Row = { id: string; group_id: string; kind: EvidenceType; revision: string; parent_id: string | null;
  folder_id: string | null; removed_at: Date | null; data: EvidenceData };
export type LibraryItem = EvidenceData & { id: string; revision: string; type: EvidenceType; folder?: string; source?: string;
  sourceTitle?: string; sourceRevision?: string; removed?: boolean };
export type EvidenceUsage = { book: string; title: string; edition?: number; draft?: boolean; links: { title: string; url: string }[] };
const fields = 'r.id,r.group_id,r.kind,v.id AS revision,r.parent_id,r.folder_id,r.removed_at,v.data';
const current = ' FROM publishing_evidence_records r JOIN publishing_evidence_revisions v ON v.id=r.current_revision';
const revisions = ' FROM publishing_evidence_records r JOIN publishing_evidence_revisions v ON v.record_id=r.id';
const item = (row: Row): LibraryItem => ({ ...row.data, id: row.id, revision: row.revision, type: row.kind,
  ...(row.folder_id && { folder: row.folder_id }), ...(row.parent_id && { source: row.parent_id }),
  ...(row.removed_at && { removed: true }) });

function publishingEvidence(ctx: Context) {
  const pool = ctx.publishingDatabase;
  const groups = ctx.publishingWorkingGroups;
  const books = ctx.publishingBooks;

  async function one(db: Query, group: string, id: string, kind: EvidenceType, lock = false) {
    const { rows: [row] } = await db.query<Row>('SELECT ' + fields + current +
      ' WHERE r.id=$1 AND r.group_id=$2 AND r.kind=$3 AND r.removed_at IS NULL' + (lock ? ' FOR UPDATE OF r' : ''),
    [recordId(id), group, kind]);
    if (!row) throw unavailableEvidence();
    return row;
  }

  async function libraryIn(db: Query, group: string, type: EvidenceType, options: EvidenceFields = {}) {
    const q = evidenceText(options.q, 160).toLowerCase();
    const folder = typeof options.folder === 'string' && options.folder ? options.folder : undefined;
    if (folder && folder !== 'uploads') recordId(folder);
    const selectedSource = options.source ? recordId(options.source) : undefined;
    const limit = 30;
    const page = Math.min(Math.max(Number(options.page) || 1, 1), 1_000_000);
    const byName = options.sort !== 'recent';
    const format = ['image', 'video', 'download'].includes(String(options.type)) ? String(options.type) : '';
    const { rows: files } = await db.query<Row & { source_title: string | null; source_revision: string | null }>(`
      SELECT ${fields},s.current_revision AS source_revision,sv.data->>'title' AS source_title
      ${current}
      LEFT JOIN publishing_evidence_records s ON s.id=r.parent_id AND s.kind='source'
      LEFT JOIN publishing_evidence_revisions sv ON sv.id=s.current_revision
      WHERE r.group_id=$1 AND r.kind=$2 AND r.removed_at IS NULL
        AND (r.kind <> 'passage' OR (s.id IS NOT NULL AND s.removed_at IS NULL))
        AND ($3='' OR strpos(lower(concat_ws(' ',v.data->>'title',v.data->>'filename',v.data->>'excerpt',v.data->>'attribution',sv.data->>'title')),$3)>0)
        AND ($4::text IS NULL OR ($4='uploads' AND r.folder_id IS NULL) OR r.folder_id::text=$4)
        AND ($5::uuid IS NULL OR r.parent_id=$5)
        AND ($6='' OR ($6='image' AND v.data->>'mime' LIKE 'image/%') OR ($6='video' AND v.data->>'mime' LIKE 'video/%')
          OR ($6='download' AND v.data->>'mime' NOT LIKE 'image/%' AND v.data->>'mime' NOT LIKE 'video/%'))
      ORDER BY ${byName ? "lower(v.data->>'title'),r.id" : 'r.updated_at DESC,r.id'} LIMIT $7 OFFSET $8`,
    [group, type, q, folder ?? null, selectedSource ?? null, format, limit + 1, (Math.floor(page) - 1) * limit]);
    const { rows: folders } = type === 'file'
      ? await db.query<Row>('SELECT ' + fields + current +
        " WHERE r.group_id=$1 AND r.kind='folder' AND r.removed_at IS NULL ORDER BY lower(v.data->>'title'),r.id", [group])
      : { rows: [] };
    return { items: files.slice(0, limit).map(row => ({ ...item(row),
      ...(row.source_revision && { sourceRevision: row.source_revision, sourceTitle: row.source_title! }) })),
    folders: folders.map(item), more: files.length > limit };
  }

  async function library(actor: Actor, group: string, type: EvidenceType, options: EvidenceFields) {
    await groups.requireRole(pool, actor, group, 'reader');
    return libraryIn(pool, group, type, options);
  }

  async function version(db: Query, group: string, revision: string) {
    const { rows: [row] } = await db.query<Row>('SELECT ' + fields + revisions +
      ' WHERE v.id=$1 AND r.group_id=$2', [recordId(revision), group]);
    return row;
  }

  async function sourceData(db: Query, group: string, input: EvidenceFields): Promise<{ data: EvidenceData; identity: string }> {
    const title = evidenceText(input.title, 160, true);
    const attribution = evidenceText(input.attribution, 400);
    const common = { title, attribution };
    if (input.sourceKind === 'website') {
      const original = evidenceUrl(input.original, true)!;
      return { data: { ...common, sourceKind: 'website', original }, identity: 'url:' + original };
    }
    if (input.sourceKind === 'upload') {
      const file = recordId(input.file);
      if ((await version(db, group, file))?.kind !== 'file') throw unavailableEvidence();
      return { data: { ...common, sourceKind: 'upload', file }, identity: 'file:' + file };
    }
    if (input.sourceKind === 'book') {
      const edition = recordId(input.edition);
      const [book] = await books.pinnedEditions(db, group, [edition]);
      if (!book) throw unavailableEvidence();
      return { data: { ...common, sourceKind: 'book', edition, original: workspaceEditionPath(book.book_id, book.id) }, identity: 'book:' + edition };
    }
    throw invalidEvidence('Choose a website, uploaded file, or exact book edition.');
  }

  async function saveIn(db: Query, group: string, input: EvidenceFields, bytes?: Buffer) {
    const type = input.type as EvidenceType;
    const existing = input.id ? await one(db, group, String(input.id), type, true) : undefined;
    if (existing && existing.revision !== input.revision) throw changedEvidence();
    if (input.action === 'remove') {
      if (!existing || !['source', 'passage'].includes(type)) throw unavailableEvidence();
      await db.query('UPDATE publishing_evidence_records SET removed_at=now() WHERE id=$1', [existing.id]);
      return { ...item(existing), removed: true };
    }
    if (input.action === 'move') {
      if (!existing || type !== 'file') throw unavailableEvidence();
      const folder = input.folder ? (await one(db, group, String(input.folder), 'folder')).id : null;
      await db.query('UPDATE publishing_evidence_records SET folder_id=$2,updated_at=now() WHERE id=$1', [existing.id, folder]);
      return item({ ...existing, folder_id: folder });
    }

    let data: EvidenceData;
    let identity: string | null = null;
    let parent: string | null = null;
    let folder: string | null = null;
    if (type === 'source') ({ data, identity } = await sourceData(db, group, input));
    else if (type === 'passage') {
      const source = await one(db, group, existing?.parent_id ?? String(input.source ?? ''), 'source', true);
      parent = source.id;
      const location = evidenceText(input.location, 160, true);
      const excerpt = evidenceText(input.excerpt, 262_144, false, true);
      const website = source.data.sourceKind === 'website';
      const link = website ? evidenceUrl(input.link) : undefined;
      data = { title: location, location, excerpt, link, publicExcerpt: website && Boolean(excerpt) && input.publicExcerpt === true };
    } else if (type === 'folder') {
      const title = evidenceText(input.title, 120, true);
      data = { title };
      identity = title.toLowerCase();
    } else if (type === 'file' && bytes && !existing) {
      data = readMedia(input, bytes);
      folder = input.folder ? (await one(db, group, String(input.folder), 'folder')).id : null;
      identity = createHash('sha256').update(bytes).update(JSON.stringify([data.mime, data.share, data.description])).digest('hex');
    } else throw invalidEvidence();

    const id = existing?.id ?? randomUUID();
    if (!existing) {
      const created = await db.query(`INSERT INTO publishing_evidence_records (id,group_id,kind,parent_id,folder_id,identity)
        VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (group_id,kind,identity) WHERE removed_at IS NULL AND identity IS NOT NULL DO NOTHING`,
      [id, group, type, parent, folder, identity]);
      if (!created.rowCount) {
        const { rows: [duplicate] } = await db.query<Row>('SELECT ' + fields + current +
          ' WHERE r.group_id=$1 AND r.kind=$2 AND r.identity=$3 AND r.removed_at IS NULL', [group, type, identity]);
        if (duplicate && type !== 'folder') return item(duplicate);
        throw changedEvidence();
      }
    }
    const revision = randomUUID();
    await db.query('INSERT INTO publishing_evidence_revisions (id,record_id,data,bytes) VALUES ($1,$2,$3,$4)', [revision, id, data, bytes ?? null]);
    try {
      await db.query('UPDATE publishing_evidence_records SET current_revision=$2,identity=$3,updated_at=now() WHERE id=$1', [id, revision, identity]);
    } catch (error) {
      if ((error as {code?: string}).code === '23505') throw changedEvidence();
      throw error;
    }
    return item({ id, revision, kind: type, group_id: group, parent_id: parent, folder_id: folder, removed_at: null, data });
  }

  async function save(actor: Actor, group: string, input: EvidenceFields, bytes?: Buffer) {
    return inTransaction(pool, async db => {
      await groups.requireRole(db, actor, group, 'editor');
      return saveIn(db, group, input, bytes);
    });
  }

  async function resolve(db: Query, group: string, placements: EvidencePlacement[]) {
    const ids = [...new Set(placements.flatMap(entry => entry.sourceRevision ? [entry.revision, entry.sourceRevision] : [entry.revision]))];
    if (!ids.length) return new Map<string, { row: Row; source?: Row }>();
    const { rows } = await db.query<Row>('SELECT ' + fields + revisions + ' WHERE r.group_id=$1 AND v.id=ANY($2::uuid[])', [group, ids]);
    const index = new Map(rows.map(row => [row.revision, row]));
    const result = new Map<string, { row: Row; source?: Row }>();
    for (const placement of placements) {
      const row = index.get(placement.revision);
      const source = placement.sourceRevision ? index.get(placement.sourceRevision) : undefined;
      if (row?.kind === 'file' && !placement.sourceRevision) result.set(evidenceKey(placement), { row });
      if (row?.kind === 'passage' && source?.kind === 'source' && row.parent_id === source.id) result.set(evidenceKey(placement), { row, source });
    }
    return result;
  }

  async function publicationAccess(db: Query, group: string, markdown: string) {
    const placements = evidencePlacements(markdown);
    const resolved = await resolve(db, group, placements);
    const missing = new Set<string>();
    const hidden = new Set<string>();
    const uploads = new Map<string, boolean>();
    for (const placement of placements) {
      const pair = resolved.get(evidenceKey(placement));
      if (!pair) {
        missing.add(placement.label);
        continue;
      }
      if (pair.source?.data.file) {
        const file = pair.source.data.file;
        if (!uploads.has(file)) uploads.set(file, (await version(db, group, file))?.kind === 'file');
        if (!uploads.get(file)) missing.add(placement.label);
      }
      if (pair.source ? pair.source.data.sourceKind !== 'website' ||
          Boolean(pair.row.data.excerpt && !pair.row.data.publicExcerpt) : !pair.row.data.share) {
        hidden.add(placement.label);
      }
    }
    return { missing: [...missing], hidden: [...hidden] };
  }

  async function validate(db: Query, group: string, outline: BookOutline) {
    const placements = outline.chapters.flatMap(chapter => chapter.sections.flatMap(section => evidencePlacements(section.markdown)));
    const resolved = await resolve(db, group, placements);
    const ids = new Set<string>();
    for (const placement of placements) {
      if (ids.has(placement.id)) throw invalidEvidence('Insert each file or citation separately.');
      ids.add(placement.id);
      const record = resolved.get(evidenceKey(placement))?.row;
      if (!record) throw unavailableEvidence();
      if (!placement.label || placement.label.length > 160) throw invalidEvidence('Enter a short display name.');
      if (record.kind === 'file' && mediaKind(record.data.mime!) === 'image' && !(placement.alt?.trim() || record.data.description)) {
        throw invalidEvidence('Describe the image for readers.');
      }
    }
  }

  async function recordUses(db: Query, group: string, outline: BookOutline, book: string, edition: string) {
    for (const chapter of outline.chapters) {
      for (const section of chapter.sections) {
        const placements = evidencePlacements(section.markdown).filter(entry => entry.sourceRevision);
        const resolved = await resolve(db, group, placements);
        const sources = [...new Set([...resolved.values()].flatMap(record => record.source?.id ?? []))];
        if (sources.length) await db.query(`INSERT INTO publishing_evidence_uses (edition_id,book_id,source_id,section_id,section_title)
          SELECT $1,$2,value,$3,$4 FROM unnest($5::uuid[]) AS value`, [edition, book, section.id, section.title, sources]);
      }
    }
  }

  async function usage(actor: Actor, group: string, source: string): Promise<EvidenceUsage[]> {
    await groups.requireRole(pool, actor, group, 'reader');
    const { rows } = await pool.query<{ book: string; title: string; edition: string; number: number; section: string; heading: string }>(`
      SELECT u.book_id AS book,d.title,u.edition_id AS edition,e.number,u.section_id AS section,u.section_title AS heading
      FROM publishing_evidence_uses u JOIN document_editions e ON e.id=u.edition_id JOIN documents d ON d.id=u.book_id
      WHERE u.source_id=$1 AND d.team_id=$2 ORDER BY d.title,d.id,e.number DESC,u.section_title`, [source, group]);
    const saved = [...Map.groupBy(rows, row => row.edition).values()].map(entries => {
      const one = entries[0]!;
      return { book: one.book, title: one.title, edition: one.number,
        links: entries.map(entry => ({ title: entry.heading, url: workspaceEditionPath(entry.book, entry.edition) + '#' + sectionAnchor(entry.edition, entry.section) })) };
    });
    const { rows: drafts } = await pool.query<{ id: string; outline: BookOutline }>(`SELECT id,outline FROM publishing_book_drafts
      WHERE owner_id=$1 AND group_id=$2 AND saved IS NULL ORDER BY updated_at DESC`, [actor.id, group]);
    if (!drafts.length) return saved;
    const { rows: pins } = await pool.query<{ id: string }>('SELECT id FROM publishing_evidence_revisions WHERE record_id=$1', [source]);
    const known = new Set(pins.map(pin => pin.id));
    return [...drafts.flatMap(draft => {
      const links = draft.outline.chapters.flatMap(chapter => chapter.sections.filter(section =>
        evidencePlacements(section.markdown).some(placement => placement.sourceRevision && known.has(placement.sourceRevision)))
        .map(section => ({ title: section.title, url: '/work/drafts/' + draft.id + '?section=' + section.id })));
      return links.length ? [{ title: draft.outline.title, book: draft.id, draft: true, links }] : [];
    }), ...saved];
  }

  async function details(actor: Actor, group: string, source: string, page?: unknown) {
    await groups.requireRole(pool, actor, group, 'reader');
    const record = await one(pool, group, source, 'source');
    const [passages, cited] = await Promise.all([libraryIn(pool, group, 'passage', { source, page }), usage(actor, group, source)]);
    return { source: item(record), passages: passages.items, more: passages.more, cited };
  }

  async function projection(group: string, markdown: string, release?: { slug: string; id: string }, db: Query = pool) {
    const resolved = await resolve(db, group, evidencePlacements(markdown));
    const result: Record<string, ReaderEvidence> = {};
    for (const [key, { row, source }] of resolved) {
      if (!source) {
        const mime = row.data.mime!;
        const url = release ? row.data.share ? publicReleasePath(release.slug, release.id) + '/media/' + row.revision : undefined
          : '/work/media/' + row.revision;
        result[key] = { type: 'file', kind: mediaKind(mime), title: row.data.title, description: row.data.description, url };
      } else {
        const website = source.data.sourceKind === 'website';
        const url = website ? row.data.link || source.data.original
          : release ? undefined : source.data.file ? '/work/media/' + source.data.file : source.data.original;
        result[key] = { type: 'citation', title: source.data.title, attribution: source.data.attribution, location: row.data.location!, url,
          excerpt: !release || (website && row.data.publicExcerpt) ? row.data.excerpt : undefined };
      }
    }
    return result;
  }

  async function file(revision: string, db: Query = pool) {
    const { rows: [row] } = await db.query<Row & { bytes: Buffer }>('SELECT ' + fields + ',v.bytes' + revisions +
      " JOIN tree_groups t ON t.id=r.group_id AND t.workspace_id='standalone' WHERE v.id=$1 AND r.kind='file'", [recordId(revision)]);
    if (!row) throw unavailableEvidence();
    return row;
  }

  async function releaseFile(revision: string, db: Query = pool) {
    const row = await file(revision, db);
    if (!row.data.share || !row.bytes) throw unavailableEvidence();
    return row;
  }

  async function readFile(actor: Actor, revision: string) {
    const row = await file(revision);
    await groups.requireRole(pool, actor, row.group_id, 'reader');
    return row;
  }

  async function groupsForBooks(bookIds: string[]) {
    if (!bookIds.length) return new Map<string, string>();
    const { rows } = await pool.query<{ id: string; team_id: string }>(
      'SELECT id,team_id FROM documents WHERE id=ANY($1::text[]) AND workspace_id=$2', [bookIds, 'standalone']);
    return new Map(rows.map(row => [row.id, row.team_id]));
  }

  async function publicFile(revision: string, manifest: { book_id: string; markdown: string }[]) {
    const row = await file(revision);
    if (!row.data.share) throw unavailableEvidence();
    const ownership = await groupsForBooks(manifest.map(book => book.book_id));
    if (!manifest.some(book => ownership.get(book.book_id) === row.group_id &&
      evidencePlacements(book.markdown).some(item => item.revision === revision && !item.sourceRevision))) throw unavailableEvidence();
    return row;
  }

  return { library, libraryIn, save, saveIn, details, validate, recordUses, projection, publicationAccess, readFile, publicFile, releaseFile, groupsForBooks };
}

declare module 'cordis' {
  interface Context { publishingEvidence: ReturnType<typeof publishingEvidence>; }
}

export default definePlugin({
  catalogScoped: true,
  inject: ['publishingDatabase', 'publishingWorkingGroups', 'publishingBooks'],
  provides: ['publishingEvidence'],
  appendedMigrations: ['../../../config/postgres/migrations/023_publishing_evidence.sql'],
  apply(ctx) { ctx.provide('publishingEvidence', publishingEvidence(ctx)); },
});
