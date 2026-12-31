import { useEffect, useRef, useState, type DragEvent, type KeyboardEvent, type ReactNode } from 'react';
import type { BookOutline, DraftChapter, DraftSection } from '../../../knowledge/src/book-outline.ts';
import type { BookDraft, DraftAgent } from '../../../knowledge/src/publishing-drafts.ts';
import { renderBookMarkdown } from '../../../knowledge/src/reader.ts';
import { SectionEvidenceEditor } from '../evidence/SectionEvidenceEditor.tsx';
import { MarkdownEditor } from './MarkdownEditor.tsx';

const paths = {
  add: 'M12 5v14M5 12h14',
  edit: 'M4 20l4-.7L20 7l-3-3L5 16l-1 4zm11-14 3 3',
  contents: 'M9 5h11M9 12h11M9 19h11M4 5h.1M4 12h.1M4 19h.1',
  expand: 'M6 3h12m-8 6 2-2 2 2m-4 6 2 2 2-2M6 21h12',
  collapse: 'M6 3h12m-8 4 2 2 2-2m-4 10 2-2 2 2M6 21h12',
  down: 'm6 9 6 6 6-6',
  next: 'm9 6 6 6-6 6',
  full: 'M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5',
  exit: 'M4 9h5V4m6 0v5h5M9 20v-5H4m16 0h-5v5',
  drag: 'M9 5h.1M15 5h.1M9 12h.1M15 12h.1M9 19h.1M15 19h.1',
};
function Icon({ name }: { name: keyof typeof paths }) {
  return <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor"
    strokeWidth={name === 'drag' ? 2.7 : 1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name]} /></svg>;
}
function IconButton({ label, name, onClick, children, ...props }: {
  label: string; name: keyof typeof paths; onClick?: () => void; children?: ReactNode;
} & Pick<React.ButtonHTMLAttributes<HTMLButtonElement>, 'draggable' | 'onDragStart' | 'onDragEnd' | 'onKeyDown' | 'onPointerDown' | 'onPointerUp' | 'onLostPointerCapture' | 'aria-expanded' | 'aria-pressed'>) {
  return <button type="button" className={'shell-icon' + (name === 'drag' ? ' draft-handle' : '')} aria-label={label}
    title={label} onClick={onClick} {...props}><Icon name={name} />{children}</button>;
}

type Picked = { chapter: string; section?: string };
type Item = { kind: 'chapter' | 'section'; id: string; chapter: string };
type Position = { chapter: string; section?: string; after?: boolean };

function reorder(outline: BookOutline, item: Item, target: Position): BookOutline {
  const destination = outline.chapters.find(chapter => chapter.id === target.chapter);
  const source = outline.chapters.find(chapter => chapter.id === item.chapter);
  if (!source || !destination) return outline;
  if (item.kind === 'chapter') {
    if (source === destination) return outline;
    const chapters = outline.chapters.filter(chapter => chapter !== source);
    chapters.splice(chapters.indexOf(destination) + Number(Boolean(target.after)), 0, source);
    return { ...outline, chapters };
  }
  const section = source.sections.find(section => section.id === item.id);
  if (!section || target.section === section.id) return outline;
  const inserted = destination.sections.filter(current => current !== section);
  const index = target.section ? inserted.findIndex(current => current.id === target.section) : inserted.length;
  if (index < 0) return outline;
  inserted.splice(index + Number(Boolean(target.section && target.after)), 0, section);
  return { ...outline, chapters: outline.chapters.map(chapter =>
    chapter === destination ? { ...chapter, sections: inserted } :
      chapter === source ? { ...chapter, sections: chapter.sections.filter(current => current !== section) } : chapter) };
}

export function BookDraftEditor({ initial, agents: startingAgents, evidenceEnabled = false, initialSection }: { initial: BookDraft; agents: DraftAgent[]; evidenceEnabled?: boolean; initialSection?: string }) {
  const [saved, setSaved] = useState(initial);
  const [outline, setOutline] = useState(initial.outline);
  const [agents, setAgents] = useState(startingAgents);
  const linkedChapter = initialSection ? initial.outline.chapters.find(chapter => chapter.sections.some(item => item.id === initialSection)) : undefined;
  const [mode, setMode] = useState<'outline' | 'write'>(linkedChapter ? 'write' : 'outline');
  const [picked, setPicked] = useState<Picked | undefined>(linkedChapter ? { chapter: linkedChapter.id, section: initialSection } : undefined);
  const [allowEvidence, setAllowEvidence] = useState(false);
  const [expanded, setExpanded] = useState(() => new Set<string>());
  const [editingTitle, setEditingTitle] = useState(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ text: string; error?: boolean }>();
  const [focused, setFocused] = useState(false);
  const [overlay, setOverlay] = useState(false);
  const [dragging, setDragging] = useState<Item>();
  const drag = useRef<Item | undefined>(undefined);
  const editor = useRef<HTMLElement>(null);
  const reveal = useRef(false);
  const openingPreview = useRef(false);
  const address = '/work/drafts/' + saved.draft;
  const back = '/work/groups/' + saved.group;
  const chapter = outline.chapters.find(item => item.id === picked?.chapter);
  const section = chapter?.sections.find(item => item.id === picked?.section);
  const allOpen = outline.chapters.length > 0 && outline.chapters.every(item => expanded.has(item.id));
  const dirty = outline !== saved.outline;

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => { if (!openingPreview.current) event.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  useEffect(() => {
    if (!reveal.current || mode !== 'outline' || !picked) return;
    reveal.current = false;
    document.getElementById('draft-plan-' + (picked.section ?? picked.chapter))?.scrollIntoView({ block: 'nearest' });
  }, [mode, picked]);

  useEffect(() => {
    function sync() {
      if (!overlay) setFocused(document.fullscreenElement === editor.current);
    }
    function escape(event: globalThis.KeyboardEvent) {
      if (event.key === 'Escape' && overlay) {
        setOverlay(false);
        setFocused(false);
      }
    }
    document.addEventListener('fullscreenchange', sync);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('fullscreenchange', sync);
      document.removeEventListener('keydown', escape);
    };
  }, [overlay]);

  async function fullscreen() {
    if (overlay) { setOverlay(false); setFocused(false); return; }
    if (document.fullscreenElement === editor.current) { await document.exitFullscreen(); return; }
    if (editor.current?.requestFullscreen && document.fullscreenEnabled) {
      try { await editor.current.requestFullscreen(); return; } catch { /* Use the contained focus view. */ }
    }
    setOverlay(true);
    setFocused(true);
  }

  function openChapter(id: string) {
    setExpanded(items => new Set([...items, id]));
  }

  function openOutline() {
    if (picked) {
      openChapter(picked.chapter);
      reveal.current = true;
    }
    setMode('outline');
  }

  function openWriter() {
    if (!section) {
      const target = chapter?.sections.length ? chapter : outline.chapters.find(item => item.sections.length);
      if (target) setPicked({ chapter: target.id, section: target.sections[0]!.id });
    }
    setMode('write');
  }

  function addChapter() {
    const id = crypto.randomUUID();
    setOutline(current => ({ ...current, chapters: [...current.chapters, { id, title: 'New chapter', sections: [] }] }));
    setPicked({ chapter: id });
  }

  function addSection(chapterId: string) {
    const id = crypto.randomUUID();
    const next = { id, title: 'New section', notes: '', markdown: '' };
    updateChapter(chapterId, current => ({ ...current, sections: [...current.sections, next] }));
    openChapter(chapterId);
    setPicked({ chapter: chapterId, section: id });
  }

  function updateChapter(id: string, update: (chapter: DraftChapter) => DraftChapter) {
    setOutline(current => ({ ...current, chapters: current.chapters.map(item => item.id === id ? update(item) : item) }));
  }

  function updateSection(chapterId: string, sectionId: string, value: Partial<DraftSection>) {
    updateChapter(chapterId, item => ({ ...item, sections: item.sections.map(entry => entry.id === sectionId ? { ...entry, ...value } : entry) }));
  }

  function removeSelected() {
    if (!chapter) return;
    if (section) {
      if (!window.confirm('Remove this section and its draft text?')) return;
      updateChapter(chapter.id, item => ({ ...item, sections: item.sections.filter(entry => entry.id !== section.id) }));
      setPicked({ chapter: chapter.id });
    } else {
      if (chapter.sections.length && !window.confirm('Remove this chapter and its sections?')) return;
      setOutline(current => ({ ...current, chapters: current.chapters.filter(item => item.id !== chapter.id) }));
      setPicked(undefined);
    }
  }

  function move(item: Item, target: Position) {
    setOutline(current => reorder(current, item, target));
    if (item.kind === 'section' && picked?.section === item.id) setPicked({ chapter: target.chapter, section: item.id });
  }

  function keyboard(event: KeyboardEvent<HTMLButtonElement>, item: Item) {
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
    event.preventDefault();
    const after = event.key === 'ArrowDown';
    const siblings = item.kind === 'chapter' ? outline.chapters : outline.chapters.find(itemChapter => itemChapter.id === item.chapter)?.sections ?? [];
    const neighbor = siblings[siblings.findIndex(entry => entry.id === item.id) + (after ? 1 : -1)];
    if (neighbor) move(item, item.kind === 'chapter' ? { chapter: neighbor.id, after } : { chapter: item.chapter, section: neighbor.id, after });
  }

  function handle(item: Item, title: string) {
    return <IconButton name="drag" label={'Reorder ' + title} draggable
      onKeyDown={event => keyboard(event, item)}
      onDragStart={event => {
        drag.current = item;
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('text/plain', title);
        setDragging(item);
      }}
      onDragEnd={() => { drag.current = undefined; setDragging(undefined); }}
      onPointerDown={event => {
        if (event.pointerType === 'mouse' || !event.isPrimary) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = item;
        setDragging(item);
      }}
      onPointerUp={event => {
        if (!drag.current || event.pointerType === 'mouse' || !event.isPrimary) return;
        const target = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('[data-draft-target]');
        if (target?.dataset.draftTarget && (!target.dataset.draftSection || item.kind === 'section')) {
          const bounds = target.getBoundingClientRect();
          move(item, { chapter: target.dataset.draftTarget, section: target.dataset.draftSection,
            after: event.clientY > bounds.top + bounds.height / 2 });
          if (item.kind === 'section') openChapter(target.dataset.draftTarget);
        }
      }}
      onLostPointerCapture={() => { drag.current = undefined; setDragging(undefined); }} />;
  }

  function allowDrop(event: DragEvent, target: Position) {
    if (!drag.current || (target.section && drag.current.kind === 'chapter')) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = 'move';
  }

  function drop(event: DragEvent, target: Position) {
    const item = drag.current;
    if (!item || (target.section && item.kind === 'chapter')) return;
    event.preventDefault();
    event.stopPropagation();
    const row = event.currentTarget.getBoundingClientRect();
    move(item, { ...target, after: event.clientY > row.top + row.height / 2 });
    if (item.kind === 'section') openChapter(target.chapter);
    drag.current = undefined;
    setDragging(undefined);
  }

  async function mutate<T>(payload: Record<string, string>) {
    const response = await fetch(address, { method: 'POST', headers: { Accept: 'application/json' },
      body: new URLSearchParams(payload), redirect: 'manual' });
    if (response.type === 'opaqueredirect') throw new Error('Sign in again to save this draft.');
    if (!response.headers.get('Content-Type')?.startsWith('application/json')) throw new Error('This change could not be saved.');
    const result = await response.json() as T & { message?: string };
    if (!response.ok) throw new Error(result.message ?? 'This change could not be saved.');
    return result;
  }

  async function save(preview: boolean) {
    setBusy(true);
    setFeedback(undefined);
    try {
      const revised = dirty ? await mutate<BookDraft>({ action: 'save', revision: String(saved.revision), outline: JSON.stringify(outline) }) : saved;
      setSaved(revised);
      setOutline(revised.outline);
      if (preview) {
        openingPreview.current = true;
        location.href = address + '/preview?revision=' + revised.revision;
      } else setFeedback({ text: 'Draft saved.' });
    } catch (error) {
      setFeedback({ text: error instanceof Error ? error.message : 'The draft could not be saved.', error: true });
    } finally { setBusy(false); }
  }

  async function share(agent: DraftAgent) {
    setBusy(true);
    setFeedback(undefined);
    try {
      const result = await mutate<DraftAgent>({ action: agent.expiresAt ? 'revoke' : 'grant', agent: agent.subject, evidence: allowEvidence ? 'yes' : 'no' });
      setAgents(current => current.map(item => item.subject === result.subject ? result : item));
      setFeedback({ text: result.expiresAt ? 'Draft access granted.' : 'Draft access revoked.' });
    } catch (error) {
      setFeedback({ text: error instanceof Error ? error.message : 'Draft access could not be changed.', error: true });
    } finally { setBusy(false); }
  }

  return <section ref={editor} className={'book-draft-editor' + (overlay ? ' draft-focus-overlay' : '')} aria-label="Private book draft">
    <div className="book-draft-header">
      <div>
        {editingTitle ? <input className="draft-book-title" aria-label="Book title" value={outline.title} maxLength={160} autoFocus
          onChange={event => setOutline(current => ({ ...current, title: event.target.value }))}
          onBlur={() => setEditingTitle(false)}
          onKeyDown={event => { if (event.key === 'Enter' || event.key === 'Escape') setEditingTitle(false); }} />
          : <h1>{outline.title || 'Untitled book'}</h1>}
        <div className="draft-badges">{saved.baseNumber && <span>Edition {saved.baseNumber}</span>}
          <span className="draft-badge">{saved.saved ? 'Edition saved' : 'Draft'}</span></div>
      </div>
      <div className="draft-icon-row">
        {!saved.saved && <IconButton name="edit" label="Edit book title" onClick={() => setEditingTitle(true)} />}
        <IconButton name={focused ? 'exit' : 'full'} label={focused ? 'Exit full screen' : 'Full screen'} aria-pressed={focused}
          onClick={() => void fullscreen()} />
      </div>
    </div>
    {saved.saved ? <section className="panel"><p>This draft was saved as edition {saved.saved.number}.</p>
      <a href={saved.saved.path}>Open saved edition</a><p><a href={back}>Back to books</a></p>
      {outline.chapters.some(item => item.sections.some(entry => entry.notes.trim())) && <section>
        <h3>Planning notes</h3>
        {outline.chapters.flatMap(item => item.sections.filter(entry => entry.notes.trim()).map(entry => <div key={entry.id}>
          <h4>{item.title} · {entry.title}</h4>
          <div dangerouslySetInnerHTML={{ __html: renderBookMarkdown(entry.notes).html }} />
        </div>))}
      </section>}
    </section> : <>
      <div className="draft-mode-heading"><h2>{mode === 'outline' ? 'Table of contents' : 'Write sections'}</h2>
        <IconButton name={mode === 'outline' ? 'edit' : 'contents'} label={mode === 'outline' ? 'Open book editor' : 'Open outline'}
          onClick={mode === 'outline' ? openWriter : openOutline} /></div>
      <fieldset className="draft-edit-fields" disabled={busy} inert={busy}>
        <div className="draft-layout">
          {mode === 'outline' ? <>
            <section className="panel draft-order" aria-label="Order chapters and sections">
              <div className="draft-icon-row draft-order-tools">
                {outline.chapters.length > 0 && <IconButton name={allOpen ? 'collapse' : 'expand'}
                  label={allOpen ? 'Collapse all chapters' : 'Expand all chapters'}
                  onClick={() => setExpanded(new Set(allOpen ? [] : outline.chapters.map(item => item.id)))} />}
                <IconButton label="Add chapter" name="add" onClick={addChapter} />
              </div>
              {outline.chapters.length ? <ol className="draft-chapters">
                {outline.chapters.map(item => <li key={item.id}>
                  <div id={'draft-plan-' + item.id} className={'draft-order-row' + (picked?.chapter === item.id ? ' selected' : '')}
                    data-draft-target={item.id} data-dragging={dragging?.id === item.id || undefined} onDragOver={event => allowDrop(event, { chapter: item.id })}
                    onDrop={event => drop(event, { chapter: item.id })}>
                    {handle({ kind: 'chapter', id: item.id, chapter: item.id }, item.title)}
                    <IconButton label={(expanded.has(item.id) ? 'Collapse ' : 'Expand ') + item.title}
                      aria-expanded={expanded.has(item.id)} name={expanded.has(item.id) ? 'down' : 'next'}
                      onClick={() => setExpanded(items => {
                        const next = new Set(items);
                        if (next.has(item.id)) next.delete(item.id); else next.add(item.id);
                        return next;
                      })} />
                    <button className="draft-item" type="button" aria-current={picked?.chapter === item.id && !section ? 'location' : undefined}
                      onClick={() => setPicked({ chapter: item.id })}>{item.title}</button>
                    <IconButton label={'Add section to ' + item.title} name="add" onClick={() => addSection(item.id)} />
                  </div>
                  {expanded.has(item.id) && <ol className="draft-sections">
                    {item.sections.map(entry => <li key={entry.id} id={'draft-plan-' + entry.id}
                      className={'draft-order-row' + (section?.id === entry.id ? ' selected' : '')} data-draft-target={item.id} data-draft-section={entry.id}
                      data-dragging={dragging?.id === entry.id || undefined}
                      onDragOver={event => allowDrop(event, { chapter: item.id, section: entry.id })}
                      onDrop={event => drop(event, { chapter: item.id, section: entry.id })}>
                      {handle({ kind: 'section', id: entry.id, chapter: item.id }, entry.title)}
                      <button type="button" className="draft-item" aria-current={section?.id === entry.id ? 'location' : undefined}
                        onClick={() => setPicked({ chapter: item.id, section: entry.id })}>{entry.title}</button>
                    </li>)}
                  </ol>}
                </li>)}
              </ol> : <p>Add a chapter to start your outline.</p>}
            </section>
            {chapter && <section className="panel draft-plan">
              <h3>{section ? 'Section plan' : 'Chapter plan'}</h3>
              {section ? <>
                <label>Section name<input value={section.title} maxLength={160}
                  onChange={event => updateSection(chapter.id, section.id, { title: event.target.value })} /></label>
                <h4 id="draft-planning-notes">Planning notes</h4>
                <MarkdownEditor key={'notes-' + section.id} code initial={section.notes} labelId="draft-planning-notes"
                  sourceLabel="Planning notes Markdown" placeholder="What should this section cover?"
                  onChange={notes => updateSection(chapter.id, section.id, { notes })} />
                {outline.chapters.length > 1 && <label>Chapter<select value={chapter.id}
                  onChange={event => { move({ kind: 'section', id: section.id, chapter: chapter.id }, { chapter: event.target.value }); openChapter(event.target.value); }}>
                  {outline.chapters.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
                </select></label>}
              </> : <label>Chapter name<input value={chapter.title} maxLength={160}
                onChange={event => { const title = event.target.value; updateChapter(chapter.id, item => ({ ...item, title })); }} /></label>}
              <div className="draft-action-row">
                {section ? <button type="button" onClick={() => void save(false)}>Save section</button>
                  : <button type="button" className="secondary-action" onClick={() => addSection(chapter.id)}>Add section</button>}
                <button type="button" className="quiet-action draft-remove" onClick={removeSelected}>{section ? 'Remove section' : 'Remove chapter'}</button>
              </div>
            </section>}
          </> : <>
            <section className="panel draft-write-contents" aria-label="Contents">
              <h3>Contents</h3>
              <label>Chapter<select value={chapter?.id ?? ''} onChange={event => {
                const item = outline.chapters.find(entry => entry.id === event.target.value);
                if (item) setPicked({ chapter: item.id, section: item.sections[0]?.id });
              }}>
                {!chapter && <option value="">Choose chapter</option>}
                {outline.chapters.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
              </select></label>
              <ul className="draft-writing-sections">{chapter?.sections.map(item => <li key={item.id}>
                <button type="button" className="draft-item" aria-current={item.id === section?.id ? 'location' : undefined}
                  onClick={() => setPicked({ chapter: chapter.id, section: item.id })}>{item.title}</button>
              </li>)}</ul>
            </section>
            <section className="panel draft-writing">
              {section && chapter ? <>
                <p className="secondary">{chapter.title}</p><h3>{section.title}</h3>
                {section.notes && <aside className="draft-note-preview"><strong>Planning notes</strong>
                  <div dangerouslySetInnerHTML={{ __html: renderBookMarkdown(section.notes).html }} /></aside>}
                {evidenceEnabled ? <SectionEvidenceEditor key={section.id} group={saved.group} markdown={section.markdown}
                  onChange={markdown => updateSection(chapter.id, section.id, { markdown })} /> : <>
                  <h4 id="draft-section-text">Section text</h4>
                  <MarkdownEditor key={'writing-' + section.id} code initial={section.markdown} labelId="draft-section-text"
                    sourceLabel="Section Markdown" placeholder="Write this section…"
                    onChange={markdown => updateSection(chapter.id, section.id, { markdown })} />
                </>}
              </> : <p>Add or choose a section in the outline to start writing.</p>}
            </section>
          </>}
        </div>
      </fieldset>
      <div className="draft-action-row draft-footer">
        <button type="button" disabled={busy} onClick={() => void save(true)}>Preview draft</button>
        <button type="button" className="secondary-action" disabled={busy || !dirty} onClick={() => void save(false)}>Save draft</button>
        <a href={back}>Back to books</a>
      </div>
    </>}
    {feedback && <p role={feedback.error ? 'alert' : 'status'}>{feedback.text}</p>}
    {agents.some(agent => !saved.saved || agent.expiresAt) && <section className="panel draft-agent-panel"><h3>Agent access</h3>
      {!saved.saved && <p>Grant an agent access to read, edit, and save this draft as an edition.</p>}
      {!saved.saved && evidenceEnabled && <label className="evidence-checkbox">
        <input type="checkbox" checked={allowEvidence} onChange={event => setAllowEvidence(event.target.checked)} />
        Include the working group’s sources and media
      </label>}
      <ul className="record-list">{agents.filter(agent => !saved.saved || agent.expiresAt).map(agent => <li key={agent.subject}>
        <span>{agent.name}{agent.evidence && ' · Sources and media'}</span><button type="button" className="secondary-action" disabled={busy}
          aria-label={agent.expiresAt ? 'Revoke access for ' + agent.name : 'Grant ' + agent.name + ' 24-hour access'}
          onClick={() => void share(agent)}>{agent.expiresAt ? 'Revoke access' : 'Grant 24-hour access'}</button>
      </li>)}</ul>
    </section>}
  </section>;
}
