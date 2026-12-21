import { compareSections } from '../../../../packages/knowledge/src/book-sections.ts';
import type { EditableEdition } from '../../../../packages/ui/src/authoring/DocumentEditor.tsx';
import type { SharedPageContext } from './context.ts';
import type { DocumentEdition, EditionHistory } from './document-types.ts';
import { hasCapability, type SharedPageClient } from './default-page-client.ts';

type Pages = Pick<SharedPageContext, 'documentReading' | 'documentAuthoring' | 'library'>;
type Edition = DocumentEdition & EditableEdition & { bodyMarkdown: string };
type Book = { id: string; title: string; type: string; path: string; teamId?: string };
type Read = { document: Book; selectedVersion: Edition | null };
export type DocumentPresentation = { book: Book; edition: Edition; library: string; exact: boolean;
  displayName?: string; capabilities?: string[]; editPath?: string };

export function defaultDocumentPages(client: SharedPageClient): Pages {
  const { path, endpoint, actor, scopes, read, request } = client;
  const root = path('knowledge', '/work/knowledge');
  const documentPath = (id: string) => path('document', root + '/[documentId]').replace('[documentId]', encodeURIComponent(id));
  const draftPath = (id: string) => path('document-revision', documentPath(id) + '/draft').replace('[documentId]', encodeURIComponent(id));
  const createPath = path('document-new', root + '/new');
  const signIn = (input: Request) => {
    const url = new URL(input.url);
    return path('sign-in', '/auth/sign-in') + '?' + new URLSearchParams({ continue: url.pathname + url.search });
  };
  const cursorParam = (cursor: string | null) => cursor ? new URLSearchParams({ cursor }) : undefined;
  const document = (input: Request, documentId: string, edition?: string) => read<Read>(input, 'getDocument', { documentId },
    edition ? new URLSearchParams({ versionId: edition }) : undefined);
  const editions: [string, string][] = [['effective', 'Current editions'], ['draft', 'Drafts'], ['historical', 'Earlier editions'], ['any', 'All editions']];
  return {
    documentReading: {
      documentParameter: 'documentId', editionParameter: 'versionId', library: root, documentPath,
      date: value => new Date(value).toLocaleDateString('en', { dateStyle: 'medium', timeZone: 'UTC' }),
      async read(input, documentId, versionId) {
        if (!await actor(input)) return { signIn: signIn(input) };
        const row = await document(input, documentId, versionId);
        return { edition: row?.selectedVersion ?? undefined, documentType: row?.document.type, data: row };
      },
      history: (input, documentId, _result, cursor) => read<EditionHistory>(input, 'listDocumentVersions', { documentId }, cursorParam(cursor)),
      async compare(input, documentId, edition, _type, baseId, cursor) {
        const [result, history] = await Promise.all([
          read<{ baseVersion: Edition | null; candidateVersion: Edition }>(input, 'compareDocumentVersions', { documentId, versionId: edition.id },
            baseId ? new URLSearchParams({ baseVersionId: baseId }) : undefined),
          read<EditionHistory>(input, 'listDocumentVersions', { documentId }, cursorParam(cursor)),
        ]);
        if (!result) return;
        return { base: result.baseVersion, candidate: result.candidateVersion, history,
          data: { changes: compareSections(result.baseVersion?.bodyMarkdown ?? '', result.candidateVersion.bodyMarkdown),
            baseNumber: result.baseVersion?.number, candidateLabel: `Version ${result.candidateVersion.number}` } };
      },
      async present(input, _url, result, exact, account) {
        const row = result.data as Read;
        const current = await actor(input);
        const canEdit = current?.administrator || (await scopes(input)).some(group => group.id === row.document.teamId && group.role !== 'reader');
        if (!row.selectedVersion) return;
        return { book: row.document, edition: row.selectedVersion, library: root, exact, ...account,
          editPath: canEdit && endpoint('createDocumentVersion') ? draftPath(row.document.id) : undefined } satisfies DocumentPresentation;
      },
    },
    documentAuthoring: {
      documentParameter: 'documentId',
      async read(input, url, id) {
        const account = await actor(input);
        if (!account) return { redirect: signIn(input) };
        if (!hasCapability('knowledge:draft')(account)) return {};
        const current = id ? await document(input, id) : undefined;
        if (id && !current?.selectedVersion) return {};
        const eligible = (await scopes(input)).filter(group => group.role !== 'reader');
        const requested = url.searchParams.get('teamId');
        const teamId = current?.document.teamId ?? (requested ? eligible.find(group => group.id === requested)?.id : eligible[0]?.id);
        if (requested && !teamId || !account.administrator && !eligible.some(group => group.id === teamId)) return {};
        const create = endpoint('createDocument');
        const version = endpoint('createDocumentVersion');
        const detail = endpoint('getDocument');
        if (!create || !version || !detail) return {};
        const back = current ? { path: documentPath(current.document.id), label: current.document.title ?? 'Document' } : { path: root, label: 'Knowledge' };
        return { frame: { title: current ? 'New edition' : 'New book', account, back, library: root, canSave: true,
          showLibraryFallback: false, isFirstEdition: !current, focused: false, highlighted: false, formId: 'document-draft' },
          editor: { csrf: account.csrfToken, createPath: create, versionPath: version, documentPath: detail,
            current: current?.selectedVersion ?? undefined, record: { type: 'book', teamId, visibility: teamId ? 'team' : 'organization' } } };
      },
    },
    library: {
      path: root, storageKey: 'treeseed:documents', createPath, defaultEdition: 'effective', types: [['book', 'Books']], editions,
      canDraft: account => hasCapability('knowledge:draft')(account) && Boolean(endpoint('createDocument')), canListScopes: hasCapability('knowledge:read'), scopes,
      async export(input, id) {
        const account = await actor(input);
        if (!account) return { signIn: signIn(input) };
        if (id === 'new') {
          const action = endpoint('createKnowledgeExport');
          const listPath = endpoint('listDocuments');
          if (!action || !listPath || !hasCapability('knowledge:export')(account)) return { unavailable: true };
          const initial = await read<{ items: { id: string; title: string }[]; nextCursor: string | null }>(input, 'listDocuments');
          if (!initial) return { unavailable: true };
          return { presentation: { form: { action, listPath, initial, csrf: account.csrfToken,
            selectedId: new URL(input.url).searchParams.get('documentId') ?? undefined } } };
        }
        type Receipt = { exportId: string; asOf: string; documentCount: number; filename: string; sha256: string; downloadPath: string };
        const saved = await read<{ receipt: Receipt; editions: { documentId: string; versionId: string; title: string; citationUri: string }[];
          markdown: string }>(input, 'getKnowledgeExport', { exportId: id });
        if (!saved) return { unavailableSnapshot: true };
        const downloadPath = endpoint('downloadKnowledgeExport', { exportId: id }) ?? saved.receipt.downloadPath;
        const editions = saved.editions.map(edition => {
          const address = new URL(edition.citationUri, input.url);
          return { documentId: edition.documentId, title: edition.title, path: address.pathname + address.search };
        });
        return { presentation: { snapshot: { receipt: { ...saved.receipt, downloadPath }, cutoff: saved.receipt.asOf,
          selection: 'Saved documents', markdown: saved.markdown, editions, manifestGroups: [{ label: 'Books', editions }] } } };
      },
      async read(input) {
        if (!await actor(input)) return { signIn: signIn(input) };
        const filters = new URLSearchParams();
        const query = new URL(input.url).searchParams;
        for (const key of ['edition', 'types', 'q', 'teamId', 'cursor']) for (const value of query.getAll(key)) filters.append(key, value);
        const result = await request(input, 'listDocuments', undefined, filters);
        if (!result.ok) return result.status === 400 ? { filters, error: 'Check your filters or start a new search.' } : { unavailable: true };
        const { items, nextCursor, total } = await result.json() as { items: (Edition & { teamId: string })[]; nextCursor: string | null; total: number };
        return { filters, nextCursor, groups: [{ label: 'Books', link: null, page: { nextCursor, total,
          items: items.map(book => ({ title: book.title, path: book.path, label: 'Book', scopeId: book.teamId, editionLabel: `Edition ${book.number}` })) } }] };
      },
    },
  };
}
