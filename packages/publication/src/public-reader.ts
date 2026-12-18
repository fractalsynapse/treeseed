import { readReleaseTimeline } from './releases.ts';

type EditionAddress = { slug: string; versionId: string | null; bodyMarkdown?: string };
type Entry = { id: string; publishedAt: string; withdrawn: boolean; edition: EditionAddress };
type Timeline = Parameters<typeof readReleaseTimeline>[0];

export async function loadPublicationSnapshot<Payload, Snapshot>(
  db: Timeline, workspace: string, buildSnapshot: (entries: (Payload & Omit<Entry, 'edition'>)[]) => Snapshot,
  bodySlug?: string,
) {
  const rows = await readReleaseTimeline<Payload>(db, workspace, bodySlug);
  return buildSnapshot(rows.map(row => ({
    ...row.payload, id: row.id, publishedAt: row.created_at.toISOString(), withdrawn: row.withdrawn_at !== null,
  })));
}

// The latest entry can be a withdrawal. It still holds the series address.
export function indexPublicEditions<Publication extends Entry>(entries: readonly Publication[]) {
  const current = new Map<string, Publication>();
  const eligible = entries.filter(entry => !entry.withdrawn);
  for (const entry of entries) {
    if (!current.has(entry.edition.slug)) current.set(entry.edition.slug, entry);
  }
  return { current, eligible };
}

export function resolvePublicEdition<Publication extends Entry>(
  snapshot: ReturnType<typeof indexPublicEditions<Publication>>, slug: string, exactAddress?: string,
) {
  const entry = exactAddress
    ? snapshot.eligible.find(item => item.edition.slug === slug && item.edition.versionId === exactAddress)
    : snapshot.current.get(slug);
  if (!entry || entry.withdrawn) return undefined;
  const bodyMarkdown = entry.edition.bodyMarkdown;
  if (bodyMarkdown === undefined) throw new Error('Published edition text is missing.');
  return { entry, bodyMarkdown, earlier: exactAddress ? undefined : snapshot.eligible.find(item =>
    item.id !== entry.id && item.edition.slug === slug && item.edition.versionId) };
}

export function projectPublicEdition<Publication extends Entry, View extends object>(
  snapshot: ReturnType<typeof indexPublicEditions<Publication>>, slug: string, versionId: string | undefined,
  project: (entry: Publication, exact: boolean, earlier?: Publication) => View, unavailable: () => Error,
) {
  const resolved = resolvePublicEdition(snapshot, slug, versionId);
  if (!resolved) throw unavailable();
  const { entry, bodyMarkdown, earlier } = resolved;
  return { ...project(entry, Boolean(versionId), earlier), bodyMarkdown, publishedAt: entry.publishedAt };
}

export const livePublicEditions = <Publication extends Entry>(snapshot: ReturnType<typeof indexPublicEditions<Publication>>) =>
  [...snapshot.current.values()].filter(entry => !entry.withdrawn);

export function publicReaderDestination(profile: { publicReaderMode?: string; publicRecordOrigin?: string | URL } | undefined,
  path: string, query?: URLSearchParams) {
  if (profile?.publicReaderMode !== 'external' || !profile.publicRecordOrigin) return;
  const destination = new URL(path, profile.publicRecordOrigin);
  if (query) destination.search = query.toString();
  return destination.href;
}
