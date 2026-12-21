import { definePlugin } from '../../../sdk/src/sdk.ts';
import { publishingOrigin } from '../../../runtime/src/config.ts';
import { PublishingError } from '../../../runtime/src/record-input.ts';
import { readProductContracts } from '../../../runtime/src/profile.ts';
import { standaloneWorkspaceId as workspaceId } from '../../../workspace/src/working-groups.ts';
import { publishingDocumentSnapshot } from '../default-document-policy.ts';
import type { DocumentActor } from '../document-operation-policy.ts';
import { editionRecords } from './edition-records.ts';
import type { Edition } from '../publishing-editions.ts';
import { publishingXmlFormat } from './transfer-format.ts';
import type { KnowledgeXmlPolicy } from './knowledge-operations.ts';

type Actor = DocumentActor & { administrator: boolean; capabilities: string[] };
type ExportOptions = { title: string; documentIds?: unknown };
const format = publishingXmlFormat;
const unavailable = () => new PublishingError(404, 'The requested XML record is unavailable.');
const conflict = (message: string) => new PublishingError(409, message);
const mayExport = (actor: Actor) => actor.capabilities.includes('knowledge:export');

export default definePlugin({
  catalogScoped: true,
  defaultProvider: true,
  provides: ['knowledgeXmlPolicy'],
  inject: ['publishingDocumentVersions', 'publishingDataAccess', 'workspacePublicRecords'],
  apply(ctx) {
    const { publishingDocumentVersions: versions, publishingDataAccess: data, workspacePublicRecords: publication } = ctx;
    const origin = publishingOrigin();
    const { catalogs, catalogFragments } = ctx.treeseedProfile;
    const methods = catalogs ? readProductContracts(catalogs, catalogFragments).operations : undefined;
    const api = (id: string, fallback: string) => {
      const path = methods?.get(id)?.path ?? fallback;
      return path.startsWith('/api/') ? path : '/api' + path;
    };
    const base = api('downloadKnowledgeXmlSeries', '/knowledge/xml/series/{seriesId}/file').split('/series/')[0]!;
    const publicBase = api('downloadPublicKnowledgeXmlTemplate', '/public/knowledge/xml/templates/{templateId}/file').split('/templates/')[0]! + '/';
    const publicOrigin = process.env.TREESEED_PUBLIC_READER_ORIGIN ?? origin.origin;
    const context = async (db: Parameters<typeof publication.load>[0]) => ({
      name: (await data.workspaces.readWorkspace(db, workspaceId))?.name ?? 'TreeSeed', publicRecordOrigin: publicOrigin,
    });
    async function privateGraph(db: Parameters<typeof publication.load>[0], actor: Actor, at: Date, ids?: string[], title?: string) {
      if (!mayExport(actor)) throw unavailable();
      const index = await publishingDocumentSnapshot(versions, db, actor, at);
      const records = []; const pins = [];
      const books = ids ? [...new Set(ids)].map(id => index.book(id)) : index.books.values();
      for (const book of books) {
        const edition = index.effective(book.id) ?? index.history(book.id)[0];
        if (!edition) continue;
        const { title, bodyMarkdown, related } = edition.content;
        records.push({ id: edition.id, book_id: book.id, number: edition.number, title, markdown: bodyMarkdown, related: related ?? null });
        pins.push({ documentId: book.id, versionId: edition.id });
      }
      if (!pins.length) throw new PublishingError(422, 'Select at least one readable book edition.');
      return { source: title ?? (await context(db)).name, records: editionRecords(records), pins };
    }
    type Index = Awaited<ReturnType<typeof publication.load>>;
    type Entry = Index['eligible'][number];
    async function publicRecords(db: Parameters<typeof publication.load>[0], index: Index, entries: Entry[]) {
      const items = await Promise.all(entries.map(async entry => {
        const view = index.project(entry, false);
        if (view.kind === 'collection') {
          const exact = index.project((await publication.load(db, view.slug)).eligible.find(record => record.id === entry.id) ?? entry, true);
          const manifest = (exact as typeof exact & { manifest?: Edition[] }).manifest;
          if (!manifest?.length) throw unavailable();
          return editionRecords(manifest, { id: entry.id, title: view.title });
        }
        const record = entry as Entry & { source?: { documentId: string }; edition: { editionNumber: number } };
        if (!record.source || !entry.edition.versionId) throw unavailable();
        const markdown = await publication.reader.readPublishedMarkdown(db, workspaceId, entry.id);
        return editionRecords([{ id: entry.edition.versionId, book_id: record.source.documentId,
          number: record.edition.editionNumber, title: view.title, markdown, related: null }]);
      }));
      return [...new Map(items.flat().map(record => [record.key, record])).values()];
    }
    const policy: KnowledgeXmlPolicy<Actor> = {
      workspaceId, origin, base, version: format.version, product: 'treeseed', unavailable, format,
      mayListCurrent: mayExport, mayListTemplates: actor => actor.administrator,
      mayListHistorical: (actor, channel) => channel === 'api' && actor.administrator,
      authorizeHistoricalChannel(channel) { if (channel !== 'api') throw unavailable(); },
      authorizePrivateRead(actor, profile, channel) {
        if (profile === 'historical_knowledge' && channel !== 'api' || !actor.administrator) throw unavailable();
      },
      current: {
        address: actor => actor, now: () => new Date(), unavailable, isUnavailable: error => error instanceof PublishingError && error.status === 404,
        owner: async () => null,
        async authorizePins(db, actor, pins, at) {
          if (!mayExport(actor)) throw unavailable();
          const index = await publishingDocumentSnapshot(versions, db, actor, at);
          if (pins.some(pin => !index.exact(pin.documentId, pin.versionId))) throw unavailable();
        },
        async validateSelection(db, actor, selected) { await privateGraph(db, actor, new Date(), selected); },
        idempotencyConflict: conflict,
        graph: (db, actor, series, at) => privateGraph(db, actor, at, series.scope.documentIds),
      },
      templates: {
        format, origin, issuerOrigin: ctx.get('installedIdentityPolicy')?.issuer.origin ?? origin.origin, apiBase: base, publicBase,
        referenceTime: () => new Date(), unavailable, idempotencyConflict: conflict,
        problem: (status, _code, message) => new PublishingError(status === 409 ? 409 : 422, message),
        authorize(actor) { if (!actor.administrator) throw unavailable(); },
        async graph(db, _actor, input: ExportOptions) {
          if (typeof input.title !== 'string' || !input.title.trim()) throw new PublishingError(422, 'Enter a template title.');
          const index = await publication.load(db);
          if (!Array.isArray(input.documentIds) || !input.documentIds.length || input.documentIds.some(id => typeof id !== 'string')) {
            throw new PublishingError(422, 'Select published books for the template.');
          }
          const selected = new Set<string>(input.documentIds);
          const entries = [...index.current.values()].filter(entry => !entry.withdrawn &&
            (selected.has(entry.id) || Boolean(entry.edition.versionId && selected.has(entry.edition.versionId))));
          if (entries.length !== selected.size) throw unavailable();
          const records = await publicRecords(db, index, entries);
          return { source: input.title.trim(), records, pins: entries.map(entry => ({ documentId: entry.id, versionId: entry.id, publicationId: entry.id })) };
        },
        publicOrigin: async () => publicOrigin,
        internalLink: text => /(?:\]\(|["'])\/work(?:\/|[?#])/.test(text),
      },
      publicXml: {
        shelves: ['collections', 'books'], context,
        async graph(db, shelves, profile) {
          const index = await publication.load(db);
          const entries = [...index.current.values()].filter(entry => !entry.withdrawn &&
            shelves.includes(index.project(entry, false).kind === 'collection' ? 'collections' : 'books'));
          const records = await publicRecords(db, index, entries);
          return { at: new Date(), graph: { source: profile.name, records,
            pins: entries.map(entry => ({ documentId: entry.id, versionId: entry.edition.versionId ?? entry.id, publicationId: entry.id })) } };
        },
        async visiblePublications(db) { return new Set((await publication.load(db)).eligible.map(entry => entry.id)); },
        links(linkOrigin, shelves, id) {
          const stable = new URL(api('downloadPublicKnowledgeXml', '/public/knowledge/xml/file'), linkOrigin);
          for (const shelf of shelves) stable.searchParams.append('shelves', shelf);
          const exact = api('downloadPublicKnowledgeXmlSnapshot', '/public/knowledge/xml/snapshots/{snapshotId}/file').replace('{snapshotId}', encodeURIComponent(id));
          return { stable: stable.href, exact: new URL(exact, linkOrigin).href };
        },
      },
    };
    ctx.provide('knowledgeXmlPolicy', policy as unknown as typeof ctx.knowledgeXmlPolicy);
  },
});
