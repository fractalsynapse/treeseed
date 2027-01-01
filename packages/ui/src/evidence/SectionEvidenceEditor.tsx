import { useEffect, useRef, useState, type MouseEvent } from 'react';
import type { MDXEditorMethods } from '@mdxeditor/editor';
import { evidencePlacements, readEvidenceLink, replaceEvidenceMarker, writeEvidenceLink, mediaKind, type EvidencePlacement }
  from '../../../knowledge/src/evidence-links.ts';
import type { LibraryItem } from '../../../knowledge/src/publishing-evidence.ts';
import { MarkdownEditor } from '../authoring/MarkdownEditor.tsx';
import { FileBrowser } from './FileBrowser.tsx';
import { EvidenceButton, LibraryPaging, useLibrary } from './library-client.tsx';

type Mode = { kind: 'file' | 'citation'; placement?: EvidencePlacement; choose?: boolean };
type Confirm = (item: EvidencePlacement) => void;

function CitationBrowser({ group, onSelect, replacement }: { group: string; onSelect: Confirm; replacement?: EvidencePlacement }) {
  const [q, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [active, setActive] = useState<LibraryItem>();
  const [feedback, setFeedback] = useState('');
  const { data, error, waiting } = useLibrary(group, { kind: 'passage', q, page: String(page) });
  const placement = (passage: LibraryItem): EvidencePlacement => ({
    id: replacement?.id ?? crypto.randomUUID(), revision: passage.revision, sourceRevision: passage.sourceRevision,
    label: ((passage.sourceTitle ?? 'Source') + ' · ' + passage.title).slice(0, 160),
  });
  async function copy(passage: LibraryItem) {
    try {
      await navigator.clipboard.writeText(writeEvidenceLink(placement(passage)));
      setFeedback('Citation copied.');
    } catch { setFeedback('The citation could not be copied.'); }
  }
  return <>
    <label>Search source passages<input type="search" value={q} maxLength={160} onChange={event => { setQuery(event.target.value); setPage(1); }} /></label>
    {error && <p role="alert">{error}</p>}
    {waiting && <p>Searching passages…</p>}
    {!waiting && !data.items.length && <p>No matching passages. <a href={'/work/groups/' + group + '/sources'} target="_blank" rel="noreferrer">Open source library</a></p>}
    <ul className="evidence-passage-list">{data.items.map(passage => <li key={passage.id} className="evidence-citation-choice">
      <button type="button" className="evidence-row" aria-pressed={active?.id === passage.id} onClick={() => setActive(passage)}>
        <span><strong>{passage.sourceTitle}</strong><small>{passage.location}</small></span></button>
      <div className="evidence-actions">
        <EvidenceButton icon="copy" label={'Copy citation for ' + passage.title} onClick={() => void copy(passage)} />
        <EvidenceButton icon="insert" label={(replacement ? 'Replace citation with ' : 'Insert citation for ') + passage.title}
          onClick={() => onSelect(placement(passage))} />
      </div>
      {active?.id === passage.id && passage.excerpt && <p className="evidence-citation-excerpt">{passage.excerpt}</p>}
    </li>)}</ul>
    <LibraryPaging page={page} more={data.more} onPage={setPage} />
    {feedback && <p role="status">{feedback}</p>}
  </>;
}

export function SectionEvidenceEditor({ group, markdown, onChange }: {
  group: string; markdown: string; onChange: (text: string) => void;
}) {
  const editor = useRef<MDXEditorMethods>(null);
  const root = useRef<HTMLDivElement>(null);
  const modal = useRef<HTMLDialogElement>(null);
  const selected = useRef<Range | null>(null);
  const [mode, setMode] = useState<Mode>();
  const [undo, setUndo] = useState<{ before: string; after: string }>();
  const [message, setMessage] = useState('');
  const current = evidencePlacements(markdown);

  useEffect(() => {
    const selection = () => {
      const active = window.getSelection();
      const node = active?.anchorNode;
      const content = root.current?.querySelector('.mdxeditor-contenteditable-wrapper');
      if (node && active?.rangeCount && content?.contains(node)) selected.current = active.getRangeAt(0).cloneRange();
    };
    document.addEventListener('selectionchange', selection);
    return () => document.removeEventListener('selectionchange', selection);
  }, []);

  function open(next: Mode) {
    setMode(next);
    modal.current?.showModal();
  }

  function writing() {
    return editor.current?.getMarkdown() ?? markdown;
  }

  function update(text: string) {
    editor.current?.setMarkdown(text);
    onChange(text);
  }

  function insert(before: string, item: EvidencePlacement, link: string) {
    const position = selected.current;
    selected.current = null;
    const node = position?.endContainer;
    const text = node?.nodeType === Node.TEXT_NODE && !node.parentElement?.closest('a, code') ? node.textContent : '';
    const index = text ? before.indexOf(text) : -1;
    if (text && position && index >= 0 && before.indexOf(text, index + 1) < 0) {
      const end = index + position.endOffset;
      const next = before.slice(0, end) + ' ' + link + before.slice(end);
      const previous = evidencePlacements(before);
      const resulting = new Set(evidencePlacements(next).map(entry => entry.id));
      if (resulting.size === previous.length + 1 && resulting.has(item.id) && previous.every(entry => resulting.has(entry.id))) return next;
    }
    return [before.trimEnd(), link].filter(Boolean).join('\n\n');
  }

  function commit(item: EvidencePlacement) {
    const active = mode?.placement;
    const before = writing();
    const link = writeEvidenceLink(item);
    modal.current?.close();
    if (active) {
      const updated = replaceEvidenceMarker(before, active.id, link);
      if (updated !== undefined) update(updated);
      setMessage('Section item saved.');
    } else {
      update(insert(before, item, link));
      setMessage('Added to this section.');
    }
    setMode(undefined);
    setUndo(undefined);
  }

  function remove(item: EvidencePlacement) {
    const before = writing();
    const after = replaceEvidenceMarker(before, item.id, '');
    if (after === undefined) return;
    update(after);
    setUndo({ before, after });
    setMessage('Removed from this section.');
    modal.current?.close();
    setMode(undefined);
  }

  function clickLink(event: MouseEvent) {
    const element = event.target instanceof Element ? event.target.closest('a[href]') : null;
    const located = readEvidenceLink(element?.getAttribute('href') ?? '');
    if (!located) return;
    const placement = current.find(placement => placement.id === located.id);
    if (!placement) return;
    event.preventDefault();
    event.stopPropagation();
    open({ kind: placement.sourceRevision ? 'citation' : 'file', placement });
  }

  const active = mode?.placement;
  const selecting = !active || mode?.choose;
  const title = mode?.kind === 'citation' ? selecting ? active ? 'Replace citation' : 'Cite a source' : 'Edit citation'
    : selecting ? active ? 'Replace file' : 'Add media or file' : 'Edit file';
  return <div className="section-evidence-editor">
    <div className="evidence-heading"><h4 id="draft-section-text">Section text</h4>
      <div className="evidence-actions">
        <EvidenceButton icon="image" label="Add media or file" onMouseDown={event => event.preventDefault()} onClick={() => open({ kind: 'file' })} />
        <EvidenceButton icon="cite" label="Cite a source" onMouseDown={event => event.preventDefault()} onClick={() => open({ kind: 'citation' })} />
      </div>
    </div>
    <div ref={root} onClickCapture={clickLink}>
      <MarkdownEditor code editorRef={editor} initial={markdown} labelId="draft-section-text" sourceLabel="Section Markdown"
        placeholder="Write this section…" onChange={onChange} />
    </div>
    {current.length > 0 && <ul className="evidence-placements" aria-label="Items in this section">{current.map(item =>
      <li key={item.id}><button type="button" className="evidence-row" onClick={() => open({ kind: item.sourceRevision ? 'citation' : 'file', placement: item })}>
        {item.label}</button></li>)}</ul>}
    {message && <p role="status">{message} {undo && markdown === undo.after && <button type="button" className="secondary-action"
      onClick={() => { update(undo.before); setUndo(undefined); setMessage('Item restored.'); }}>Undo removal</button>}</p>}
    <dialog ref={modal} className="evidence-dialog" aria-labelledby="section-evidence-title" onClose={() => setMode(undefined)}>
      {mode && <>
        <div className="evidence-heading"><h3 id="section-evidence-title">{title}</h3>
          <EvidenceButton icon="close" label="Close" onClick={() => modal.current?.close()} />
        </div>
        {selecting && mode.kind === 'file' && <FileBrowser group={group} canEdit selection={file => {
          const image = mediaKind(file.mime ?? '') === 'image';
          return <button type="button" onClick={() => commit({
            id: active?.id ?? crypto.randomUUID(), revision: file.revision, label: file.title,
            ...(image && { alt: file.description }), ...(active?.caption && { caption: active.caption }),
          })}>{active ? 'Replace with this file' : 'Insert in section'}</button>;
        }} />}
        {selecting && mode.kind === 'citation' && <CitationBrowser group={group} onSelect={commit} replacement={active} />}
        {!selecting && active && <form className="evidence-editor" onSubmit={event => {
          event.preventDefault();
          const values = new FormData(event.currentTarget);
          commit({ ...active, label: String(values.get('label')).trim(), alt: String(values.get('alt') ?? '').trim(),
            caption: String(values.get('caption') ?? '').trim() });
        }}>
          <label>Display name<input name="label" defaultValue={active.label} maxLength={160} required /></label>
          {!active.sourceRevision && <>
            {active.alt !== undefined && <label>Image description<input name="alt" defaultValue={active.alt} maxLength={400} /></label>}
            <label>Caption<input name="caption" defaultValue={active.caption} maxLength={400} /></label>
          </>}
          <div className="evidence-actions"><button type="submit">Save details</button>
            <button type="button" className="secondary-action" onClick={() => setMode({ ...mode, choose: true })}>{active.sourceRevision ? 'Replace citation' : 'Replace file'}</button>
            <button type="button" className="secondary-action" onClick={() => remove(active)}>Remove from section</button>
          </div>
        </form>}
      </>}
    </dialog>
  </div>;
}
