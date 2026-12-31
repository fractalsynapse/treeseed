import { useEffect, useState, type FormEvent } from 'react';
import type { EvidenceUsage, LibraryItem } from '../../../knowledge/src/publishing-evidence.ts';
import { writeEvidenceLink } from '../../../knowledge/src/evidence-links.ts';
import { renderBookMarkdown } from '../../../knowledge/src/reader.ts';
import { MarkdownEditor } from '../authoring/MarkdownEditor.tsx';
import { EvidenceButton, fetchEvidence, LibraryPaging, privateFile, saveEvidence, useLibrary } from './library-client.tsx';
import { FileBrowser } from './FileBrowser.tsx';

const sourceType = { website: 'Website', upload: 'Uploaded file', book: 'TreeSeed book' };

export function EvidenceLibrary({ group, mode, source, canEdit }: {
  group: string; mode: 'sources' | 'media' | 'details'; source?: string; canEdit: boolean;
}) {
  if (mode === 'media') return <div className="panel evidence-page"><FileBrowser group={group} canEdit={canEdit} /></div>;
  if (mode === 'details' && source) return <SourceDetails group={group} source={source} canEdit={canEdit} />;
  return <SourceList group={group} canEdit={canEdit} />;
}

const sourceHome = (group: string) => '/work/groups/' + group + '/sources';

function SourceList({ group, canEdit }: { group: string; canEdit: boolean }) {
  const [q, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [adding, setAdding] = useState(false);
  const { data, error, waiting } = useLibrary(group, { kind: 'source', q, page: String(page) });
  return <div className="evidence-page">
    <div className="evidence-heading source-library-search">
      <label>Search sources<input type="search" value={q} maxLength={160} onChange={event => { setQuery(event.target.value); setPage(1); }} /></label>
      {canEdit && <EvidenceButton icon="add" label="Add source" onClick={() => setAdding(true)} />}
    </div>
    {adding && <SourceForm group={group} onCancel={() => setAdding(false)} onSave={source => { location.href = sourceHome(group) + '/' + source.id; }} />}
    {error && <p role="alert">{error}</p>}
    {waiting && <p className="secondary">Loading sources…</p>}
    {!waiting && !data.items.length && <section className="panel"><p>{q ? 'No matching sources.' : 'Add a source to get started.'}</p></section>}
    {data.items.length > 0 && <ul className="record-list panel evidence-source-list">{data.items.map(source => <li key={source.id}>
      <div><a href={sourceHome(group) + '/' + source.id}>{source.title}</a>
        <span className="secondary">{source.sourceKind && sourceType[source.sourceKind]}{source.attribution ? ' · ' + source.attribution : ''}</span></div>
    </li>)}</ul>}
    <LibraryPaging page={page} more={data.more} onPage={setPage} />
  </div>;
}

function SourceForm({ group, source, onSave, onCancel }: {
  group: string; source?: LibraryItem; onSave: (source: LibraryItem) => void; onCancel: () => void;
}) {
  const [kind, setKind] = useState(source?.sourceKind ?? 'website');
  const [chosen, setChosen] = useState<LibraryItem>();
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const editions = useLibrary(group, { kind: 'edition', q: query });
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.currentTarget));
    setBusy(true);
    try {
      const result = await saveEvidence(group, { ...values, type: 'source', sourceKind: kind,
        ...(source && { id: source.id, revision: source.revision }),
        ...(kind === 'upload' && { file: chosen?.revision ?? source?.file }),
        ...(kind === 'book' && { edition: values.edition || source?.edition }) });
      onSave(result);
    } catch (error) { setError(error instanceof Error ? error.message : 'This source could not be saved.'); }
    finally { setBusy(false); }
  }

  return <div className="panel evidence-editor"><form id="evidence-source-form" onSubmit={event => void save(event)}>
    <h3>{source ? 'Edit source' : 'Add source'}</h3>
    {error && <p role="alert">{error}</p>}
    <div className="evidence-fields">
      <label>Source type<select value={kind} onChange={event => setKind(event.target.value as typeof kind)}>
        <option value="website">Website</option><option value="upload">Uploaded file</option><option value="book">TreeSeed book</option>
      </select></label>
      <label>Source title<input name="title" maxLength={160} required defaultValue={source?.title} /></label>
      <label>Author or organization<input name="attribution" maxLength={400} defaultValue={source?.attribution} /></label>
      {kind === 'website' && <label>Website address<input name="original" type="url" maxLength={2000} required defaultValue={source?.sourceKind === 'website' ? source.original : ''} /></label>}
      {kind === 'book' && <>
        <label>Find a book<input type="search" value={query} onChange={event => setQuery(event.target.value)} /></label>
        <label>Exact edition<select name="edition" required defaultValue={source?.edition ?? ''}>
          <option value={source?.edition ?? ''}>{source?.edition ? 'Keep selected edition' : 'Choose an edition'}</option>
          {editions.data.items.map(book => <option key={book.id} value={book.id}>{book.title}</option>)}
        </select></label>
      </>}
    </div>
    </form>
    {kind === 'upload' && <FileBrowser group={group} canEdit selection={file =>
      <button type="button" onClick={() => setChosen(file)}>{file.revision === chosen?.revision ? 'File selected' : 'Use this file'}</button>} />}
    {chosen && kind === 'upload' && <p role="status">Selected file · {chosen.title}</p>}
    <div className="evidence-actions"><button type="submit" form="evidence-source-form" disabled={busy || (kind === 'upload' && !chosen && !source?.file)}>Save source</button>
      <button type="button" className="secondary-action" onClick={onCancel}>Cancel</button></div>
  </div>;
}

type Details = { source: LibraryItem; passages: LibraryItem[]; more: boolean; cited: EvidenceUsage[] };

function SourceDetails({ group, source, canEdit }: { group: string; source: string; canEdit: boolean }) {
  const [data, setData] = useState<Details>();
  const [page, setPage] = useState(1);
  const [epoch, setEpoch] = useState(0);
  const [editSource, setEditSource] = useState(false);
  const [editPassage, setEditPassage] = useState<LibraryItem | 'new'>();
  const [remove, setRemove] = useState<LibraryItem>();
  const [passageKey, setPassageKey] = useState(0);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    setError('');
    void fetchEvidence<Details>(group, { kind: 'details', id: source, page: String(page) }, controller.signal)
      .then(result => { if (!controller.signal.aborted) setData(result); })
      .catch(error => { if (!controller.signal.aborted) setError(String(error.message)); });
    return () => controller.abort();
  }, [group, source, page, epoch]);
  if (!data) return error ? <p role="alert">{error}</p> : <p>Loading source…</p>;
  const info = data.source;
  const address = info.file ? privateFile(info.file) : info.original;

  async function removeRecord() {
    if (!remove) return;
    try {
      await saveEvidence(group, { action: 'remove', type: remove.type, id: remove.id, revision: remove.revision });
      if (remove.type === 'source') { location.href = sourceHome(group); return; }
      setRemove(undefined);
      setEpoch(value => value + 1);
      setStatus('Passage removed.');
    } catch (error) { setError(error instanceof Error ? error.message : 'This item could not be removed.'); }
  }
  async function copy(passage: LibraryItem) {
    try {
      await navigator.clipboard.writeText(writeEvidenceLink({ id: crypto.randomUUID(), revision: passage.revision,
        sourceRevision: info.revision, label: (info.title + ' · ' + passage.title).slice(0, 160) }));
      setStatus('Citation copied.');
    } catch { setError('The citation could not be copied.'); }
  }

  return <div className="evidence-page">
    <p><a href={sourceHome(group)}>Source library</a></p>
    {error && <p role="alert">{error}</p>}{status && <p role="status">{status}</p>}
    {editSource ? <SourceForm group={group} source={info} onCancel={() => setEditSource(false)}
      onSave={() => { setEditSource(false); setEpoch(value => value + 1); setStatus('Source saved.'); }} /> :
      <section className="panel evidence-heading">
        <div><h2>{info.title}</h2><span className="secondary">{info.sourceKind && sourceType[info.sourceKind]}{info.attribution ? ' · ' + info.attribution : ''}</span></div>
        <div className="evidence-actions">
          {canEdit && <><EvidenceButton icon="edit" label="Edit source" onClick={() => setEditSource(true)} />
            <EvidenceButton icon="remove" label="Remove source" onClick={() => setRemove(info)} /></>}
          {address && <a className="shell-icon evidence-open-original" href={address}
            title={info.file ? 'Download original' : 'Open original'} aria-label={info.file ? 'Download original' : 'Open original'}>
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true"><path d="M11 5H5v14h14v-6m-8-1 8-8m-5 0h5v5" /></svg>
          </a>}
        </div>
      </section>}
    {remove && <section className="panel evidence-editor" aria-label="Confirm removal">
      <h3>{remove.type === 'source' ? 'Remove this source?' : 'Remove this passage?'}</h3>
      <p>{remove.type === 'source' ? 'This source and its passages will disappear from the library.' : 'This passage will disappear from the library.'} Existing citations will still work.</p>
      <div className="evidence-actions"><button type="button" onClick={() => void removeRecord()}>Confirm removal</button>
        <button type="button" className="secondary-action" onClick={() => setRemove(undefined)}>Cancel</button></div>
    </section>}
    <section className="panel">
      <div className="evidence-heading"><h2>Passages</h2>
        {canEdit && <EvidenceButton icon="add" label="Add passage" onClick={() => { setEditPassage('new'); setPassageKey(value => value + 1); }} />}
      </div>
      {editPassage && <PassageForm key={passageKey} group={group} source={info}
        passage={editPassage === 'new' ? undefined : editPassage} onCancel={() => setEditPassage(undefined)}
        onSave={another => {
          setEditPassage(another ? 'new' : undefined); setPassageKey(value => value + 1);
          setPage(1); setEpoch(value => value + 1); setStatus('Passage saved.');
        }} />}
      {data.passages.length ? <ul className="evidence-passage-list">{data.passages.map(passage => <li key={passage.id}>
        <strong>{passage.location}</strong>
        {passage.excerpt && <div className="evidence-excerpt" dangerouslySetInnerHTML={{ __html: renderBookMarkdown(passage.excerpt).html }} />}
        {passage.excerpt && !passage.publicExcerpt && <small className="secondary">Private excerpt</small>}
        <div className="evidence-actions">
          <EvidenceButton icon="copy" label={'Copy citation for ' + passage.title} onClick={() => void copy(passage)} />
          {canEdit && <><EvidenceButton icon="edit" label={'Edit passage ' + passage.title} onClick={() => {
            setEditPassage(passage); setPassageKey(value => value + 1);
          }} /><EvidenceButton icon="remove" label={'Remove passage ' + passage.title} onClick={() => setRemove(passage)} /></>}
        </div>
      </li>)}</ul> : <p>No saved passages yet.</p>}
      <LibraryPaging page={page} more={data.more} onPage={setPage} />
    </section>
    <section className="panel"><h2>Cited in</h2>
      {data.cited.length ? <ul className="evidence-passage-list">{data.cited.map(use => <li key={use.book + ':' + (use.edition ?? 'draft')}>
        <strong>{use.title}</strong><span className="secondary evidence-source-meta">{use.draft ? 'Draft' : 'Edition ' + use.edition}</span>
        <ul>{use.links.map(link => <li key={link.url}><a href={link.url}>{link.title}</a></li>)}</ul>
      </li>)}</ul> : <p>No citations in your visible books or drafts.</p>}
    </section>
  </div>;
}

function PassageForm({ group, source, passage, onSave, onCancel }: {
  group: string; source: LibraryItem; passage?: LibraryItem; onSave: (another: boolean) => void; onCancel: () => void;
}) {
  const [excerpt, setExcerpt] = useState(passage?.excerpt ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const another = (event.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'another';
    setBusy(true);
    try {
      await saveEvidence(group, { type: 'passage', source: source.id, location: values.get('location'), link: values.get('link'),
        excerpt, publicExcerpt: values.has('publicExcerpt'), ...(passage && { id: passage.id, revision: passage.revision }) });
      onSave(another);
    } catch (error) { setError(error instanceof Error ? error.message : 'This passage could not be saved.'); }
    finally { setBusy(false); }
  }
  return <form className="evidence-editor" onSubmit={event => void save(event)}>
    <h3>{passage ? 'Edit passage' : 'Add passage'}</h3>
    {error && <p role="alert">{error}</p>}
    <label>Page, section, or timestamp<input name="location" maxLength={160} required defaultValue={passage?.location} /></label>
    {source.sourceKind === 'website' && <label>Link to this passage<input type="url" name="link" maxLength={2000} defaultValue={passage?.link}
      placeholder="Uses the source address if left blank" /></label>}
    <h4 id="source-excerpt">Excerpt</h4>
    <MarkdownEditor labelId="source-excerpt" sourceLabel="Excerpt Markdown" code initial={excerpt} onChange={setExcerpt} />
    {source.sourceKind === 'website' && <label className="evidence-checkbox">
      <input name="publicExcerpt" type="checkbox" defaultChecked={passage?.publicExcerpt} />Show this excerpt to readers of public releases</label>}
    <div className="evidence-actions"><button type="submit" disabled={busy}>Save passage</button>
      {!passage && <button type="submit" value="another" className="secondary-action" disabled={busy}>Save and add another</button>}
      <button type="button" className="secondary-action" onClick={onCancel}>Cancel</button></div>
  </form>;
}
