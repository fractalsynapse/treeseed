import { useState, type FormEvent, type ReactNode } from 'react';
import type { LibraryItem } from '../../../knowledge/src/publishing-evidence.ts';
import { mediaKind } from '../../../knowledge/src/evidence-links.ts';
import { EvidenceButton, EvidenceIcon, LibraryPaging, privateFile, saveEvidence, useLibrary } from './library-client.tsx';

export function FilePreview({ file }: { file: LibraryItem }) {
  const kind = mediaKind(file.mime ?? '');
  const url = privateFile(file.revision);
  return <>
    {kind === 'image' ? <img src={url} alt={file.description || file.title} />
      : kind === 'video' ? <video src={url} controls preload="metadata" aria-label={file.title} />
        : <a href={url} download className="secondary-action">Download file</a>}
    <p><strong>{file.title}</strong><br /><span className="secondary">{file.filename}</span></p>
    {file.description && <p>{file.description}</p>}
  </>;
}

export function FileBrowser({ group, canEdit, selection }: {
  group: string; canEdit: boolean; selection?: (file: LibraryItem) => ReactNode;
}) {
  const [q, setQuery] = useState('');
  const [folder, setFolder] = useState('');
  const [kind, setKind] = useState('');
  const [sort, setSort] = useState('name');
  const [page, setPage] = useState(1);
  const [version, setVersion] = useState(0);
  const [file, setFile] = useState<LibraryItem>();
  const [edit, setEdit] = useState<'upload' | 'add' | 'rename' | 'move'>();
  const [upload, setUpload] = useState<File>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const { data, waiting, error: requestError } = useLibrary(group, { kind: 'file', q, folder, page: String(page), sort, type: kind }, version);
  const open = data.folders.find(item => item.id === folder);
  const folderLabel = open?.title ?? (folder === 'uploads' ? 'Uploads' : 'All files');
  const changeFolder = (id: string) => { setFolder(id); setPage(1); setFile(undefined); };
  const folders = [{ id: '', title: 'All files' }, ...data.folders, { id: 'uploads', title: 'Uploads' }];

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    setError('');
    setBusy(true);
    try {
      if (edit === 'upload' && upload) {
        const added = await saveEvidence(group, { type: 'file', title: values.get('title'), description: values.get('description'),
          share: values.has('share'), folder: open?.id }, upload);
        setQuery('');
        setKind('');
        setFile(added);
        setPage(1);
      } else if (edit === 'move' && file) {
        const moved = await saveEvidence(group, { action: 'move', type: 'file', id: file.id, revision: file.revision, folder: values.get('folder') });
        setFolder(moved.folder ?? 'uploads');
        setFile(moved);
      } else if (edit === 'add' || edit === 'rename') {
        const saved = await saveEvidence(group, { type: 'folder', title: values.get('title'),
          ...(edit === 'rename' && open && { id: open.id, revision: open.revision }) });
        changeFolder(saved.id);
      }
      setVersion(version => version + 1);
      setEdit(undefined);
      setUpload(undefined);
    } catch (error) { setError(error instanceof Error ? error.message : 'This change could not be saved.'); }
    finally { setBusy(false); }
  }

  return <div className="file-browser">
    <div className="evidence-filters">
      <label>Search files<input type="search" value={q} maxLength={160} onChange={event => { setQuery(event.target.value); setPage(1); }} /></label>
      <label>File type<select value={kind} onChange={event => { setKind(event.target.value); setPage(1); }}>
        <option value="">All file types</option><option value="image">Images</option><option value="video">Videos</option><option value="download">Downloads</option>
      </select></label>
      <label>Sort by<select value={sort} onChange={event => { setSort(event.target.value); setPage(1); }}>
        <option value="name">Name A–Z</option><option value="recent">Recently changed</option>
      </select></label>
    </div>
    {(error || requestError) && <p role="alert">{error || requestError}</p>}
    <div className="file-browser-grid">
      <nav aria-label="Folders" className="file-folders">
        {folders.map(item => <button type="button" className="evidence-row" key={item.id}
          aria-current={item.id === folder ? 'location' : undefined} onClick={() => changeFolder(item.id)}>
          <EvidenceIcon name="folder" />{item.title}</button>)}
      </nav>
      <section className="file-results" aria-label="Files">
        <div className="evidence-heading"><h3>{folderLabel}</h3><div className="evidence-actions">
          {canEdit && <EvidenceButton icon="add" label="New folder" onClick={() => setEdit('add')} />}
          {canEdit && open && <EvidenceButton icon="edit" label="Rename folder" onClick={() => setEdit('rename')} />}
        </div></div>
        {waiting && <p className="secondary">Loading files…</p>}
        {!waiting && !data.items.length && <p>No files found.</p>}
        <ul className="evidence-results">{data.items.map(item => <li key={item.id}>
          <button type="button" className="evidence-row" aria-pressed={file?.id === item.id} onClick={() => setFile(item)}>
            <EvidenceIcon name={mediaKind(item.mime ?? '') === 'download' ? 'file' : mediaKind(item.mime ?? '') === 'video' ? 'video' : 'image'} />
            <span><strong>{item.title}</strong>{item.filename !== item.title && <small>{item.filename}</small>}</span>
          </button>
        </li>)}</ul>
        <LibraryPaging page={page} more={data.more} onPage={setPage} />
      </section>
      <aside className="file-preview" aria-label="Selected file">
        {file ? <><div className="evidence-heading">
          <h3>Preview</h3>{canEdit && <EvidenceButton icon="move" label="Move file to folder" onClick={() => setEdit('move')} />}
        </div><FilePreview file={file} /></> : <p>Choose a file to preview.</p>}
      </aside>
    </div>
    {edit && <form className="evidence-editor" onSubmit={event => void save(event)}>
      <h3>{edit === 'upload' ? 'Upload a file' : edit === 'move' ? 'Move file to folder' : edit === 'rename' ? 'Rename folder' : 'New folder'}</h3>
      {edit === 'upload' ? <>
        <label>File<input type="file" required accept="image/png,image/jpeg,image/gif,image/webp,application/pdf,text/plain,video/mp4,video/webm"
          onChange={event => setUpload(event.currentTarget.files?.[0])} /></label>
        <label>Display name <input name="title" maxLength={160} placeholder="Use the filename" /></label>
        <label>{upload?.type.startsWith('image/') ? 'Image description' : 'Description'}
          <input name="description" maxLength={400} required={upload?.type.startsWith('image/')} /></label>
        <label className="evidence-checkbox"><input type="checkbox" name="share" />Allow this file in public releases</label>
      </> : edit === 'move' ? <label>Folder<select name="folder" aria-label="Destination folder" defaultValue={file?.folder ?? ''}>
        <option value="">Uploads</option>{data.folders.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
      </select></label> : <label>Folder name<input name="title" maxLength={120} required defaultValue={edit === 'rename' ? open?.title : ''} /></label>}
      <div className="evidence-actions"><button type="submit" disabled={busy}>{edit === 'upload' ? 'Upload file' : edit === 'move' ? 'Move file' : 'Save folder'}</button>
        <button className="secondary-action" type="button" onClick={() => setEdit(undefined)}>Cancel</button></div>
    </form>}
    <div className="evidence-footer">
      {canEdit && !edit && <button type="button" className="secondary-action" onClick={() => setEdit('upload')}>Upload a file</button>}
      {!edit && file && selection?.(file)}
    </div>
  </div>;
}
