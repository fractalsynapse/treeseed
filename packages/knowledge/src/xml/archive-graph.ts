import type { PublishingDataAccess } from '../../../runtime/src/data-access.ts';
import type { PoolClient } from 'pg';
import { digestJson } from '../../../runtime/src/digest.ts';
import type { ArchiveRelation as ArchiveTable, ArchiveStorageRow as ArchiveRow } from '../archive.ts';
import { xmlKey, type XmlRecord } from './format.ts';
import { archiveRelationName as relation, archiveRecordId as recordId, type ArchiveEdge as Edge } from './historical-validation.ts';

export type ArchiveLayout = { edges: Edge[] };

export async function inspectHistoricalGraph(publishing: Pick<PublishingDataAccess, 'archive'>, db: Pick<PoolClient, 'query'>, inventory: readonly ArchiveTable[],
  archiveTables: ReadonlyMap<string, ArchiveTable>, excludedTables: ReadonlySet<string>, additionalEdges: readonly Edge[]): Promise<ArchiveLayout> {
  const rows = await publishing.archive.inspectArchiveSchema(db, inventory, excludedTables);
  const edges = rows.filter(edge => {
    const source = archiveTables.get(edge.source);
    const target = archiveTables.get(edge.target);
    return source && target && edge.from.every(column => source.columns.includes(column))
      && edge.to.every(column => target.columns.includes(column));
  }).map(edge => ({ ...edge, required: true }));
  for (const edge of additionalEdges) {
    if (!edges.some(other => other.source === edge.source && other.from.join() === edge.from.join())) edges.push(edge);
  }
  return { edges: edges.sort((a, b) => relation(a).localeCompare(relation(b), 'en')) };
}

function scope(publishing: Pick<PublishingDataAccess, 'readProjection'>, table: ArchiveTable, workspace: string) {
  if (table.resource === 'workspace') return { where: 't.id=$1', params: [workspace] };
  const predicates: string[] = [];
  const params: unknown[] = [];
  if (table.columns.includes('workspace_id')) { predicates.push('t.workspace_id=$1'); params.push(workspace); }
  if (table.resource === 'xmlImport') predicates.push('t.receipt IS NOT NULL');
  if (table.resource === 'accountSignInChange') predicates.push("t.state='saved'");
  if (table.resource === 'xmlBackupJob') predicates.push("t.state IN ('ready','failed')");
  if (table.resource === 'xmlSnapshot') predicates.push(`NOT EXISTS (
    SELECT 1 FROM ${publishing.readProjection('xmlSeries')} s WHERE s.id=t.series_id AND s.profile='template' AND s.audience='public'
      AND NOT EXISTS (SELECT 1 FROM ${publishing.readProjection('xmlTemplateRelease')} r WHERE r.snapshot_id=t.id))`);
  return { where: predicates.length ? predicates.join(' AND ') : 'true', params };
}

const identity = (table: ArchiveTable, row: ArchiveRow) => xmlKey(table.name, recordId(table, row));

function canonicalId(column: string, target: ArchiveTable, value: string | null, physical: string, logical: string) {
  return value === physical && (column === 'workspace_id' || (target.resource === 'workspace' && column === 'id')) ? logical : value;
}

function prose(row: ArchiveRow): string | undefined {
  if (row.overview_markdown !== undefined || row.body_markdown !== undefined || row.note !== undefined) {
    return row.overview_markdown ?? row.body_markdown ?? row.note ?? undefined;
  }
  if (row.content) {
    const value = JSON.parse(row.content);
    if (typeof value?.bodyMarkdown === 'string') return value.bodyMarkdown;
  }
  return undefined;
}

export async function* readArchiveRecords(publishing: Pick<PublishingDataAccess, 'archive' | 'readProjection'>, db: PoolClient, layout: ArchiveLayout, physical: string, logical: string, policy: {
  inventory: readonly ArchiveTable[];
  logicalTargets: readonly string[];
  additionalLinks(table: ArchiveTable, row: ArchiveRow, exists: (key: string) => boolean): NonNullable<XmlRecord['links']>;
}): AsyncGenerator<XmlRecord> {
  const { inventory, logicalTargets } = policy;
  const archiveTables = new Map(inventory.map(table => [table.name, table]));
  const known = new Set<string>();
  for (const name of logicalTargets) {
    for (const id of await publishing.archive.readArchiveIds(db, archiveTables.get(name)!)) known.add(xmlKey(name, id));
  }
  for (const table of inventory) {
    const edges = layout.edges.filter(edge => edge.source === table.name);
    const refs = edges.map(edge => ({ from: edge.from, to: edge.to, target: archiveTables.get(edge.target)! }));
    for await (const { data, targets } of publishing.archive.readArchiveTable(db, table, refs, scope(publishing, table, physical))) {
      const row = Object.fromEntries(table.columns.map(column => [column, canonicalId(column, table, data[column], physical, logical)]));
      const links = targets.flatMap((parts, index) => {
        if (!parts) return [];
        const edge = edges[index];
        const target = archiveTables.get(edge.target)!;
        const targetRow = Object.fromEntries(target.keys.map((column, i) => [column, canonicalId(column, target, parts[i], physical, logical)]));
        return [{ relation: relation(edge), target: identity(target, targetRow) }];
      });
      links.push(...policy.additionalLinks(table, row, key => known.has(key)));
      yield { key: identity(table, row), kind: table.name, id: recordId(table, row), digest: digestJson(row),
        title: row.title || row.display_name || row.name || undefined, markdown: prose(row), links,
        fields: Object.entries(row).map(([name, value]) => ({ name, value })) };
    }
  }
}
