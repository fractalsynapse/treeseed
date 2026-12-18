import { useRef, useState, type FormEvent } from 'react';
type LibraryPage = { items: { id: string; title: string }[]; nextCursor: string | null };

export function ExportForm({ action, listPath, csrf, initial, selectedId, xmlPreviewPath, scopeEdit }: {
  action: string; listPath: string; csrf: string; initial: LibraryPage; selectedId?: string; xmlPreviewPath?: string; scopeEdit?: { documentIds: string[]; cancelPath: string };
}) {
  const [scope, setScope] = useState(selectedId || scopeEdit ? 'selected' : 'all');
  const [selected, setSelected] = useState<string[]>(scopeEdit?.documentIds ?? (selectedId ? [selectedId] : []));
  const [items, setItems] = useState(initial.items);
  const [cursor, setCursor] = useState(initial.nextCursor);
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const keys = useRef(new Map<string, string>());
  const titles = new Map<string, number>();
  for (const { title } of items) titles.set(title, (titles.get(title) ?? 0) + 1);

  async function loadDocuments(keyword: string, after?: string) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const params = new URLSearchParams({ limit: '30', ...(keyword ? { q: keyword } : {}), ...(after ? { cursor: after } : {}) });
      const response = await fetch(`${listPath}?${params}`);
      if (!response.ok) throw new Error('Documents could not be loaded. Try again.');
      const next: LibraryPage = await response.json();
      setItems((current) => after ? [...new Map([...current, ...next.items].map((item) => [item.id, item])).values()] : next.items);
      setCursor(next.nextCursor);
      setQuery(keyword);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Documents could not be loaded.');
    } finally { setBusy(false); }
  }

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const body = JSON.stringify(scope === 'all' ? {} : { documentIds: [...selected].sort() });
      const key = keys.current.get(body) ?? crypto.randomUUID();
      keys.current.set(body, key);
      const response = await fetch(action, {
        method: 'POST', body, headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf, 'Idempotency-Key': key },
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.message ?? 'The knowledge pack is unavailable.');
      const next = new URL(xmlPreviewPath ?? result.previewPath, window.location.origin);
      if (xmlPreviewPath) next.searchParams.set('series', result.seriesId);
      else if (scope === 'selected' && selected.length > 1) next.searchParams.set('view', 'selection');
      window.location.assign(next.pathname + next.search);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'The knowledge pack could not be created.');
    } finally { setBusy(false); }
  }

  return <form className="export-form" onSubmit={create}>
    <h2 id="prepare-title">{scopeEdit ? 'Select documents' : scope === 'selected' && !selectedId ? 'Choose documents' : xmlPreviewPath ? 'Choose export scope' : 'Download snapshot'}</h2>
    {scope === 'selected' && !scopeEdit && <p>Each selected document is exported in full at the verified cutoff.</p>}
    {!scopeEdit && <fieldset className="export-scope" disabled={busy}>
      <legend>Scope</legend>
      <label className="export-choice"><input type="radio" name="export-scope" checked={scope === 'all'}
        onChange={() => setScope('all')} />All approved documents</label>
      <label className="export-choice"><input type="radio" name="export-scope" checked={scope === 'selected'}
        onChange={() => setScope('selected')} />Selected documents</label>
    </fieldset>}
    {scope === 'selected' && <fieldset className={scopeEdit ? "xml-document-options" : undefined} disabled={busy}>
      <legend className="visually-hidden">Include these documents</legend>
      <label htmlFor="export-search">{scopeEdit ? 'Find a document' : 'Find approved documents'}</label>
      <div className={scopeEdit ? "export-search xml-scope-search" : "export-search"}><input id="export-search" type="search" placeholder="Search by title" maxLength={200}
        value={search} onChange={(event) => setSearch(event.target.value)} onKeyDown={(event) => {
          if (event.key !== 'Enter') return;
          event.preventDefault();
          void loadDocuments(search.trim());
        }} />
        <button type="button" className={scopeEdit ? "xml-scope-submit" : "secondary-action"} onClick={() => loadDocuments(search.trim())}>Search</button>
      </div>
      {!scopeEdit && <><p aria-live="polite">{selected.length} selected</p><strong>Documents to include</strong></>}
      <div className="export-documents">
        {items.map((item) => <label className="export-choice" key={item.id}>
          <input type="checkbox" checked={selected.includes(item.id)} onChange={(event) => {
            setSelected((current) => event.target.checked ? [...current, item.id] : current.filter((id) => id !== item.id));
          }} /><span>{item.title}
            {(titles.get(item.title) ?? 0) > 1 && <small>{item.id}</small>}
          </span>
        </label>)}
      </div>
      {!items.length && <p>No approved documents match this search.</p>}
      {cursor && <button type="button" className="secondary-action" onClick={() => loadDocuments(query, cursor)}>More documents</button>}
      {scopeEdit && <p className="scope-selection-count" aria-live="polite">{selected.length} {selected.length === 1 ? 'document' : 'documents'} selected</p>}
    </fieldset>}
    {error && <p role="alert">{error}</p>}
    <div className="export-actions">
      <button type="submit" className="primary-action" disabled={busy || (scope === 'selected' && selected.length === 0)}>{busy ? 'Working…'
        : xmlPreviewPath ? 'Create XML link' : scope === 'selected' ? `Preview ${selected.length} ${selected.length === 1 ? 'document' : 'documents'}` : 'Prepare export'}</button>
      {scopeEdit ? <a className="secondary-action" href={scopeEdit.cancelPath}>Cancel</a>
        : scope === 'selected' && <button className="export-back" type="button" onClick={() => setScope('all')}>Back to export</button>}
    </div>
  </form>;
}
