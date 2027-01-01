import { createHash } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { Context } from 'cordis';
import { PublishingError } from '../../runtime/src/record-input.ts';
import { evidenceKey, evidencePlacements, privateEvidenceMarker, rewriteEvidenceDestinations, type ReaderEvidence }
  from '../../knowledge/src/evidence-links.ts';
import { publicReleasePath } from '../../knowledge/src/publishing-references.ts';
import { editionRecords } from '../../knowledge/src/xml/edition-records.ts';
import { transferXml } from '../../knowledge/src/xml/transfer-format.ts';
import type { Collection, Edition, Release } from './collections.ts';
import type { PublicReleaseSnapshot, ReleaseArtifact, ReleaseMedia } from './collection-release-contract.ts';

type Query = Pick<PoolClient, 'query'>;
type Evidence = Context['publishingEvidence'];

export function releaseArtifact(name: string, path: string, mime: string, contents: string | Buffer): ReleaseArtifact {
  return { name, path, mime, bytes: Buffer.byteLength(contents), sha256: createHash('sha256').update(contents).digest('hex') };
}

export function collectionReleaseXml({ id, title, manifest, created_at, artifactAt }: Release) {
  // Keep new preview and download bytes stable across PostgreSQL’s JSON key ordering.
  const editions = artifactAt ? manifest.map(({ id, book_id, number, title, markdown, related }) =>
    ({ id, book_id, number, title, markdown, related })) : manifest;
  return transferXml('current_edition', id, artifactAt ?? created_at.toISOString(), 'TreeSeed public collection',
    editionRecords(editions, { id, title }));
}

export async function collectionPublicProjection(db: Query, entry: Collection, editions: Edition[],
  id: string, at: Date, evidence?: Evidence): Promise<{ snapshot: PublicReleaseSnapshot; warnings: string[] }> {
  const path = publicReleasePath(entry.slug, id);
  const manifest: Edition[] = [];
  const publicEvidence: PublicReleaseSnapshot['publicEvidence'] = {};
  const media = new Map<string, ReleaseMedia>();
  const warnings = new Set<string>();
  for (const edition of editions) {
    const placements = evidencePlacements(edition.markdown);
    const records: Record<string, ReaderEvidence> = {};
    if (placements.length) {
      const access = await evidence?.publicationAccess(db, entry.group_id, edition.markdown);
      if (!access || access.missing.length) throw new PublishingError(409, 'Some evidence in “' + edition.title + '” is unavailable. Review the selected edition.');
      if (access.hidden.length) warnings.add('Some evidence in “' + edition.title + '” stays private. ' + access.hidden.join(', ') + '.');
      const projected = await evidence!.projection(entry.group_id, edition.markdown, { slug: entry.slug, id }, db);
      for (const item of placements) {
        const key = evidenceKey(item);
        const record = projected[key];
        if (!record) throw new PublishingError(409, 'Some evidence is unavailable. Review the selected edition.');
        if (record.type === 'citation') records[key] = record.excerpt
          ? { ...record, excerpt: rewriteEvidenceDestinations(record.excerpt, () => privateEvidenceMarker) } : record;
        else if (record.url) records[key] = record;
        if (record.type === 'file' && record.url && !media.has(item.revision)) {
          const file = await evidence!.releaseFile(item.revision, db);
          media.set(item.revision, { ...releaseArtifact(file.data.filename ?? record.title, record.url, file.data.mime!, file.bytes), revision: item.revision });
        }
      }
      publicEvidence[edition.id] = records;
    }
    const markdown = rewriteEvidenceDestinations(edition.markdown, (url, key) => records[key] ? url : privateEvidenceMarker);
    if (evidencePlacements(markdown).some(item => !records[evidenceKey(item)])) {
      throw new PublishingError(409, 'A private attachment could not be hidden. Reinsert it using the section editor before publishing.');
    }
    manifest.push({ ...edition, markdown });
  }
  const markdown = ['# ' + entry.title, ...manifest.map(edition => '## ' + edition.title + ' · Edition ' + edition.number + '\n\n' +
    rewriteEvidenceDestinations(edition.markdown, (_url, key) => publicEvidence[edition.id]?.[key]?.url ?? privateEvidenceMarker))].join('\n\n') + '\n';
  const artifactAt = at.toISOString();
  const snapshot: PublicReleaseSnapshot = { title: entry.title, manifest, markdown, artifactAt, publicEvidence,
    media: [...media.values()], artifacts: [] };
  const xml = collectionReleaseXml({ ...snapshot, id, created_at: at, withdrawn_at: null });
  snapshot.artifacts = [releaseArtifact(entry.slug + '-' + id + '.md', path + '/download', 'text/markdown', markdown),
    releaseArtifact('treeseed-' + id + '.xml', path + '/download.xml', 'application/xml', xml.xml),
    ...snapshot.media.map(({ revision, ...artifact }) => artifact)];
  return { snapshot, warnings: [...warnings] };
}

export async function verifyReleaseMedia(evidence: Evidence, artifact: ReleaseMedia, db?: Query) {
  const file = await evidence.releaseFile(artifact.revision, db);
  const actual = releaseArtifact(file.data.filename ?? 'File', artifact.path, file.data.mime!, file.bytes);
  if (actual.sha256 !== artifact.sha256 || actual.bytes !== artifact.bytes ||
      actual.mime !== artifact.mime || actual.name !== artifact.name) {
    throw new PublishingError(404, 'The approved file is unavailable.');
  }
  return file;
}
