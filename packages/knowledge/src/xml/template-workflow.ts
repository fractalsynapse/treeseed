import type { Pool, PoolClient } from 'pg';
import { commitIntent } from '../../../runtime/src/idempotency.ts';
import type { Json } from '../../../runtime/src/digest.ts';
import type { ArtifactStore } from '../artifacts.ts';
import type { XmlFormat } from './format.ts';
import { fetchSeries, fetchSnapshot, insertSeries, listSnapshots, seriesMetadata, setSnapshotHead, snapshotMetadata, storeHead,
  xmlId, xmlTransaction, type XmlGraph, type XmlSeries } from './snapshots.ts';

type Executor = Pick<Pool, 'query'>;
type Template<TemplateInput> = { id: string; workspace_id: string; private_series_id: string; public_series_id: string; revision: number;
  draft: TemplateInput; graph: XmlGraph; state: 'private' | 'published' | 'withdrawn' };
type Review = { id: string; template_id: string; private_snapshot_id: string;
  public_snapshot_id: string; revision: number; expires_at: Date };
type Publish = { state: 'published'; expectedRevision: number; snapshotId: string; previewId: string; sha256: string };
type Withdraw = { state: 'withdrawn'; expectedRevision: number; snapshotId: string };
type Revision = { expectedRevision: number; snapshotId: string };
function publicUrls(base: string, origin: string, templateId: string, snapshotId: string) {
  return {
    stable: new URL(`${base}templates/${templateId}/file`, origin).href,
    exact: new URL(`${base}snapshots/${snapshotId}/file`, origin).href,
  };
}

export type WorkspaceTemplatePolicy<Actor, Draft> = {
  format: XmlFormat;
  origin: URL;
  issuerOrigin: string;
  apiBase: string;
  publicBase: string;
  referenceTime(): Date;
  unavailable(): Error;
  problem(status: number, code: 'version_conflict' | 'invalid_input', message: string): Error;
  idempotencyConflict(message: string): Error;
  authorize(actor: Actor, publishing: boolean): void;
  graph(db: PoolClient, actor: Actor, draft: Draft, at: Date): Promise<XmlGraph>;
  publicOrigin(db: Executor): Promise<string>;
  internalLink(markdown: string): boolean;
};

export function workspaceTemplates<Actor extends { id: string; workspaceId: string }, TemplateInput extends { title: string; [key: string]: Json }>(
  pool: Pool, artifacts: ArtifactStore, policy: WorkspaceTemplatePolicy<Actor, TemplateInput>,
) {
  const { format, origin, apiBase, publicBase, referenceTime: cutoff, unavailable: unavailableRecord, problem } = policy;
  const getSeries = fetchSeries.bind(null, unavailableRecord);
  const getSnapshot = fetchSnapshot.bind(null, unavailableRecord);
  const saveHead = storeHead.bind(null, format, unavailableRecord);
  const snapshotView = snapshotMetadata.bind(null, format.version, apiBase);
  const seriesView = seriesMetadata.bind(null, format.version, apiBase);

  async function readTemplate(db: Executor, workspace: string, id: string, locked = false) {
    const { rows: [template] } = await db.query<Template<TemplateInput>>(
      'SELECT * FROM knowledge_xml_templates WHERE workspace_id=$1 AND id=$2' + (locked ? ' FOR UPDATE' : ''), [workspace, id]);
    if (!template) throw unavailableRecord();
    return template;
  }

  function requireRevision(template: Template<TemplateInput>, expected: number) {
    if (template.revision !== expected) throw problem(409, 'version_conflict', 'Review the current template revision.');
  }
  async function readPublicSeries(db: Executor, template: Template<TemplateInput>) {
    const series = await getSeries(db, template.workspace_id, template.public_series_id);
    const row = series.head_id ? await getSnapshot(db, template.workspace_id, series.head_id) : null;
    if (template.state !== 'published' || !row) throw unavailableRecord();
    const publicRecordOrigin = await policy.publicOrigin(db);
    return seriesView(series, row, new URL(publicRecordOrigin), publicUrls(publicBase, publicRecordOrigin, template.id, row.id));
  }
  async function project(db: Executor, template: Template<TemplateInput>) {
    const series = await getSeries(db, template.workspace_id, template.private_series_id);
    const row = series.head_id ? await getSnapshot(db, template.workspace_id, series.head_id) : null;
    return { templateId: template.id, title: template.draft.title, revision: template.revision, draft: template.draft,
      privateSeries: seriesView(series, row, origin), publicationState: template.state,
      publicSeries: template.state === 'published' ? await readPublicSeries(db, template) : null };
  }
  function write<T extends Json>(actor: Actor, operationId: string, id: string, key: string, input: Json,
    execute: (tx: PoolClient) => Promise<T>, publishingToPublic = false) {
    return commitIntent(pool, { workspaceId: actor.workspaceId, actorId: actor.id, operationId, targetId: id,
      idempotencyKey: key, normalizedInput: input }, { async authorize() { policy.authorize(actor, publishingToPublic); }, execute }, policy.idempotencyConflict);
  }
  async function privateSeries(actor: Actor, series: XmlSeries) {
    policy.authorize(actor, false);
    if (series.profile !== 'template' || series.audience !== 'authenticated') throw unavailableRecord();
    return series.head_id ? await getSnapshot(pool, actor.workspaceId, series.head_id) : null;
  }
  return {
    privateSeries,
    async listPrivate(actor: Actor, cursor: string | undefined) {
      policy.authorize(actor, false);
      const { rows } = await pool.query<Template<TemplateInput>>(`SELECT * FROM knowledge_xml_templates
        WHERE workspace_id=$1 AND private_series_id>$2 ORDER BY private_series_id LIMIT 26`, [actor.workspaceId, cursor ?? '']);
      const items = await Promise.all(rows.slice(0, 25).map(async template => (await project(pool, template)).privateSeries));
      return { items, nextCursor: rows.length > 25 ? rows[24].private_series_id : null };
    },
    async history(actor: Actor, series: XmlSeries, cursor: string | undefined) {
      await privateSeries(actor, series);
      const after = cursor ? await getSnapshot(pool, actor.workspaceId, cursor) : null;
      if (after && after.series_id !== series.id) throw unavailableRecord();
      const rows = await listSnapshots(pool, actor.workspaceId, series.id, cursor, 26);
      return { items: rows.slice(0, 25).map(row => snapshotView(series, row, origin)),
        nextCursor: rows.length > 25 ? rows[24].id : null };
    },
    async get(actor: Actor, id: string) {
      policy.authorize(actor, false);
      return project(pool, await readTemplate(pool, actor.workspaceId, id));
    },
    create(actor: Actor, input: TemplateInput, key: string) {
      return write(actor, 'createKnowledgeXmlTemplate', actor.workspaceId, key, input, async db => {
        const graph = await policy.graph(db, actor, input, cutoff());
        const id = xmlId('template');
        const privateId = xmlId('series');
        const publicId = xmlId('series');
        for (const [seriesId, audience] of [[privateId, 'authenticated'], [publicId, 'public']] as const) {
          await insertSeries(db, { id: seriesId, workspace_id: actor.workspaceId, profile: 'template', audience,
            scope: { mode: 'template', templateId: id }, owner_id: actor.id, owner_kind: 'human' });
        }
        const { rows: [template] } = await db.query<Template<TemplateInput>>(`INSERT INTO knowledge_xml_templates
          (id,workspace_id,private_series_id,public_series_id,revision,draft,graph,state)
          VALUES($1,$2,$3,$4,1,$5,$6,'private') RETURNING *`, [id, actor.workspaceId, privateId, publicId, input, graph]);
        await saveHead(db, artifacts, await getSeries(db, actor.workspaceId, privateId), graph, cutoff());
        return project(db, template);
      });
    },
    revise(actor: Actor, id: string, input: TemplateInput & { expectedRevision: number }, key: string) {
      return write(actor, 'reviseKnowledgeXmlTemplate', id, key, input, async db => {
        const template = await readTemplate(db, actor.workspaceId, id, true);
        requireRevision(template, input.expectedRevision);
        const draft: Record<string, Json> = { ...input };
        delete draft.expectedRevision;
        const graph = await policy.graph(db, actor, draft as TemplateInput, cutoff());
        const { rows: [updated] } = await db.query<Template<TemplateInput>>(`UPDATE knowledge_xml_templates SET revision=revision+1,draft=$2,graph=$3
          WHERE id=$1 RETURNING *`, [id, draft, graph]);
        await saveHead(db, artifacts, await getSeries(db, actor.workspaceId, template.private_series_id), graph, cutoff());
        return project(db, updated);
      });
    },
    preview(actor: Actor, id: string, input: Revision, key: string) {
      return write(actor, 'previewKnowledgeXmlTemplatePublication', id, key, input, async db => {
        const template = await readTemplate(db, actor.workspaceId, id, true);
        requireRevision(template, input.expectedRevision);
        const privateScope = await getSeries(db, actor.workspaceId, template.private_series_id);
        if (privateScope.head_id !== input.snapshotId) throw problem(409, 'version_conflict', 'Review the current private snapshot.');
        const publicRecordOrigin = await policy.publicOrigin(db);
        const internalOrigins = [origin.origin, policy.issuerOrigin, publicRecordOrigin];
        if (template.graph.records.some(({ markdown }) => markdown &&
          (policy.internalLink(markdown) || internalOrigins.some(origin => markdown.includes(origin))))) {
          throw problem(422, 'invalid_input', 'Replace source-installation links before publishing this template.');
        }
        const at = cutoff();
        const publicScope = await getSeries(db, actor.workspaceId, template.public_series_id);
        const staged = await saveHead(db, artifacts, publicScope, template.graph, at, false);
        const previewId = xmlId('review');
        const expires = new Date(Date.now() + 24 * 60 * 60 * 1000);
        await db.query(`INSERT INTO knowledge_xml_template_reviews
          (id,template_id,private_snapshot_id,public_snapshot_id,revision,expires_at) VALUES($1,$2,$3,$4,$5,$6)`,
        [previewId, id, input.snapshotId, staged.id, template.revision, expires]);
        return { previewId, templateId: id, privateSnapshotId: input.snapshotId, revision: template.revision,
          expiresAt: expires.toISOString(), proposedXmlUrl: publicUrls(publicBase, publicRecordOrigin, id, staged.id).stable,
          sha256: staged.sha256, counts: staged.counts };
      }, true);
    },
    publication(actor: Actor, id: string, input: Publish | Withdraw, key: string) {
      return write(actor, 'setKnowledgeXmlTemplatePublication', id, key, input, async db => {
        const template = await readTemplate(db, actor.workspaceId, id, true);
        requireRevision(template, input.expectedRevision);
        const publicScope = await getSeries(db, actor.workspaceId, template.public_series_id, true);
        if (input.state === 'withdrawn') {
          if (template.state !== 'published' || publicScope.head_id !== input.snapshotId) throw problem(409, 'version_conflict', 'Review the current public snapshot.');
          await db.query('UPDATE knowledge_xml_template_releases SET withdrawn_at=$2 WHERE template_id=$1 AND withdrawn_at IS NULL', [id, cutoff()]);
          await setSnapshotHead(db, publicScope.id, null);
        } else {
          const { rows: [review] } = await db.query<Review>(`SELECT * FROM knowledge_xml_template_reviews
            WHERE id=$1 AND template_id=$2 AND expires_at>clock_timestamp()`, [input.previewId, id]);
          if (!review || review.revision !== template.revision || review.private_snapshot_id !== input.snapshotId) {
            throw problem(409, 'version_conflict', 'Review the exact public template again.');
          }
          const row = await getSnapshot(db, actor.workspaceId, review.public_snapshot_id);
          if (row.series_id !== publicScope.id || row.sha256 !== input.sha256) throw unavailableRecord();
          await db.query('INSERT INTO knowledge_xml_template_releases(snapshot_id,template_id,title,released_at) VALUES($1,$2,$3,$4)', [row.id, id, template.draft.title, cutoff()]);
          await setSnapshotHead(db, publicScope.id, row.id);
        }
        const { rows: [result] } = await db.query<Template<TemplateInput>>(`UPDATE knowledge_xml_templates SET state=$2,revision=revision+1 WHERE id=$1 RETURNING *`, [id, input.state]);
        return project(db, result);
      }, true);
    },
    async listPublic(workspace: string, cursor: string | undefined) {
      return xmlTransaction(pool, async db => {
        const { rows } = await db.query<Template<TemplateInput> & { public_title: string }>(`SELECT t.*,r.title AS public_title
          FROM knowledge_xml_templates t JOIN knowledge_xml_series s ON s.id=t.public_series_id
          JOIN knowledge_xml_template_releases r ON r.snapshot_id=s.head_id AND r.withdrawn_at IS NULL
          WHERE t.workspace_id=$1 AND t.state='published' AND t.id>$2 ORDER BY t.id LIMIT 26`, [workspace, cursor ?? '']);
        const items = await Promise.all(rows.slice(0, 25).map(async template => ({ templateId: template.id,
          title: template.public_title, publicSeries: await readPublicSeries(db, template) })));
        return { items, nextCursor: rows.length > 25 ? rows[24].id : null };
      });
    },
    async publicDownload(workspace: string, id: string) {
      return xmlTransaction(pool, async db => {
        const template = await readTemplate(db, workspace, id);
        const scope = await getSeries(db, workspace, template.public_series_id);
        if (template.state !== 'published' || !scope.head_id) throw unavailableRecord();
        return getSnapshot(db, workspace, scope.head_id);
      });
    },
    async publicExact(workspace: string, id: string) {
      return xmlTransaction(pool, async db => {
        const { rowCount } = await db.query(`SELECT 1 FROM knowledge_xml_template_releases r JOIN knowledge_xml_templates t ON t.id=r.template_id
          WHERE r.snapshot_id=$1 AND r.withdrawn_at IS NULL AND t.workspace_id=$2`, [id, workspace]);
        if (!rowCount) throw unavailableRecord();
        return getSnapshot(db, workspace, id);
      });
    },
  };
}
