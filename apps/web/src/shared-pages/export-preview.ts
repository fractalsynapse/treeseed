type Snapshot = { editions: { documentId: string; versionId: string }[]; receipt: { asOf: string } };
type DocumentSummary = { id: string; type: string; listedEdition?: { versionId: string; number: number } | null };
type Edition = { id: string; effectiveAt?: string | null };
type Detail<Item, Version> = { document: Item; effectiveVersion?: Edition | null; selectedVersion?: Version | null };
type ExportPageSource = {
  list(query: URLSearchParams): Promise<Response>;
  snapshot(id: string): Promise<Response>;
  document(id: string, versionId?: string): Promise<Response>;
  csrf(): string | undefined | null;
  signIn: string;
  action: string;
  listPath: string;
  xmlPreviewPath?: string;
};

async function loadManifestMetadata(list: (query: URLSearchParams) => Promise<Response>, editions: Snapshot['editions']) {
  const remaining = new Map(editions.map((edition) => [edition.documentId, edition.versionId]));
  const metadata: Record<string, { type: string; number?: number }> = {};
  const query = new URLSearchParams({ edition: 'any', limit: '100' });
  while (remaining.size) {
    const response = await list(query).catch(() => undefined);
    if (!response?.ok) break;
    const { items, nextCursor } = await response.json() as { items: DocumentSummary[]; nextCursor?: string | null };
    for (const item of items) {
      const includedEdition = remaining.get(item.id);
      if (!includedEdition) continue;
      metadata[item.id] = { type: item.type, ...(item.listedEdition?.versionId === includedEdition ? { number: item.listedEdition.number } : {}) };
      remaining.delete(item.id);
    }
    if (!nextCursor) break;
    query.set('cursor', nextCursor);
  }
  return metadata;
}

export async function loadExportPage<Export extends Snapshot, Item extends DocumentSummary, Options extends { items: Item[] }, Version extends Edition>(
  request: Request, id: string, xml: boolean, source: ExportPageSource,
) {
  const create = id === 'new';
  const select = new URLSearchParams({ limit: '30' });
  const response = create
    ? await source.list(select)
    : await source.snapshot(id);

  if (response.status === 401) {
    const url = new URL(request.url);
    return { signIn: `${source.signIn}?${new URLSearchParams({ continue: url.pathname + url.search })}` };
  }
  if (!create && (response.status === 403 || response.status === 404)) return { unavailableSnapshot: true };
  if (!response.ok) return { unavailable: true };
  if (!create) {
    const snapshot = await response.json() as Export;
    const first = snapshot.editions[0];
    const [exact, manifestMetadata] = await Promise.all([
      first && source.document(first.documentId, first.versionId),
      snapshot.editions.length > 1 ? loadManifestMetadata(source.list, snapshot.editions) : undefined,
    ]);
    const detail = exact?.ok ? await exact.json() as Detail<Item, Version> : undefined;
    const effective = detail?.effectiveVersion;
    return { snapshot, manifestMetadata, excerpt: detail?.selectedVersion && { type: detail.document.type, edition: detail.selectedVersion },
      superseded: Boolean(snapshot.editions.length === 1 && effective && effective.id !== first?.versionId &&
        effective.effectiveAt && Date.parse(effective.effectiveAt) > Date.parse(snapshot.receipt.asOf)) };
  }

  const csrf = source.csrf();
  if (!csrf) return { unavailable: true };
  const options = await response.json() as Options;
  const selectedId = new URL(request.url).searchParams.get('documentId') ?? undefined;
  if (selectedId && !options.items.some((item) => item.id === selectedId)) {
    const selected = await source.document(selectedId);
    if (!selected.ok) return { unavailable: true };
    options.items.unshift((await selected.json() as Detail<Item, Version>).document);
  }
  return { form: { initial: options, selectedId, csrf, action: source.action, listPath: source.listPath,
    ...(xml ? { xmlPreviewPath: source.xmlPreviewPath } : {}) } };
}
