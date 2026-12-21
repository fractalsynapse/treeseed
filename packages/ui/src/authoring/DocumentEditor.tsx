import { useRef, useState, type FormEvent } from 'react';
import { expandPath } from '../../../../apps/web/src/paths.ts';
import { bookSections, joinBookSections, type BookSection } from '../../../knowledge/src/book-sections.ts';
import { DraftSectionTools } from './DraftSectionTools.tsx';
import { DraftProblem, draftWriter, saveDocumentDraft } from './draft-writes.ts';

export type EditableEdition = { id: string; documentId: string; title: string; summary: string; bodyMarkdown: string };
type EditorPaths = { csrf: string; createPath: string; versionPath: string; documentPath: string };
type Rebase<Edition> = { governing: Edition | null; original?: Edition };

export function useDocumentEditor<Edition extends EditableEdition>(paths: EditorPaths, initial: {
  starting?: Edition;
  current?: Edition;
  rebase?: { governing: Edition | null };
  selectInitial?(sections: BookSection[]): number;
  sectionSelected?(): void;
  rebasing?(): void;
}) {
  const { starting, current } = initial;
  const [title, setTitle] = useState(starting?.title ?? '');
  const [summary, setSummary] = useState(starting?.summary ?? '');
  const [sections, setSections] = useState(() => bookSections(starting?.bodyMarkdown ?? ''));
  const [selected, setSelected] = useState(() => initial.selectInitial?.(sections) ?? 0);
  const [recordId, setRecordId] = useState(starting?.documentId);
  const [rebase, setRebase] = useState<Rebase<Edition> | undefined>(initial.rebase && { ...initial.rebase, original: current });
  const [confirmBase, setConfirmBase] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const retries = useRef(new Map<string, string>());
  const active = sections[selected];
  const savedWording = joinBookSections(sections);
  const comparisonBase = rebase ? rebase.governing : current;
  const needsRebase = Boolean(rebase && !confirmBase);

  function updateSection(values: Partial<BookSection>) {
    setSections(items => items.map((section, index) => index === selected ? { ...section, ...values } : section));
  }
  function selectSection(index: number) {
    setSelected(index);
    initial.sectionSelected?.();
  }
  function addSection() {
    selectSection(sections.length);
    setSections(items => [...items, { heading: '', level: 2, body: '' }]);
  }
  function moveSection(offset: number) {
    const destination = selected + offset;
    if (destination < 0 || destination >= sections.length) return;
    const next = [...sections];
    [next[selected], next[destination]] = [next[destination], next[selected]];
    setSections(next);
    selectSection(destination);
  }
  function removeSection() {
    if (sections.length < 2) return;
    setSections(sections.filter((_, index) => index !== selected));
    selectSection(Math.max(0, selected - 1));
  }
  function continueDraft() {
    setConfirmBase(true);
    setError('');
    initial.sectionSelected?.();
  }

  const write = draftWriter(paths.csrf, retries.current);
  function saveEdition<Result = Edition>(record: object, fields: object = {}) {
    return saveDocumentDraft<Result>(write, {
      recordId, createPath: paths.createPath, versionPath: paths.versionPath, record, recordCreated: setRecordId,
      edition: { title, summary, baseVersionId: comparisonBase?.id ?? null, bodyMarkdown: savedWording, ...fields },
    });
  }

  async function submit(event: FormEvent<HTMLFormElement>, apply: (action: string | null) => Promise<void>) {
    event.preventDefault();
    if (saving) return;
    setError('');
    setSaving(true);
    try {
      if (!savedWording.trim()) throw new Error('Enter the text of the book.');
      await apply((event.nativeEvent as SubmitEvent).submitter?.getAttribute('value') ?? null);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'The draft could not be saved.');
      if (starting && recordId && failure instanceof DraftProblem && failure.code === 'version_conflict') {
        const latest = await fetch(expandPath(paths.documentPath, { documentId: recordId })).catch(() => null);
        if (latest?.ok) {
          const detail: { effectiveVersion: Edition | null } | null = await latest.json().catch(() => null);
          if (detail && detail.effectiveVersion?.id !== comparisonBase?.id) {
            setRebase({ governing: detail.effectiveVersion, original: comparisonBase ?? undefined });
            setConfirmBase(false);
            initial.rebasing?.();
          }
        }
      }
    } finally { setSaving(false); }
  }
  return { title, setTitle, summary, setSummary, sections, setSections, selected, active, savedWording, recordId,
    comparisonBase, rebase, needsRebase, error, setError, saving, write, submit, saveEdition, continueDraft,
    updateSection, selectSection, addSection, moveSection, removeSection };
}

type Fields = Pick<ReturnType<typeof useDocumentEditor>, 'title' | 'setTitle' | 'summary' | 'setSummary' |
  'sections' | 'selected' | 'active' | 'updateSection' | 'selectSection' | 'addSection' | 'moveSection' | 'removeSection'>;

export function DocumentTitle({ editor }: { editor: Fields }) {
  return <label>Title<input required maxLength={240} value={editor.title} onChange={event => editor.setTitle(event.target.value)} /></label>;
}
export function DocumentSummary({ editor, first }: { editor: Fields; first: boolean }) {
  return <label>{first ? 'Summary' : 'Revision summary'}<textarea required rows={first ? 2 : 3} maxLength={8000} value={editor.summary}
    onChange={event => editor.setSummary(event.target.value)} /></label>;
}
export function DocumentSectionHeading({ editor, first }: { editor: Fields; first: boolean }) {
  return <label className="draft-section-heading">Section heading<input value={editor.active.heading}
    placeholder={first && editor.sections.length === 1 ? 'Name the first section' : undefined}
    onChange={event => editor.updateSection({ heading: event.target.value })} /></label>;
}
export function DocumentSectionText({ editor, first }: { editor: Fields; first: boolean }) {
  return <label>Section text<textarea rows={first ? 4 : 7} value={editor.active.body}
    onChange={event => editor.updateSection({ body: event.target.value })} /></label>;
}
export function DocumentSectionTools({ editor, first }: { editor: Fields; first: boolean }) {
  return (!first || editor.sections.length > 1) &&
    <DraftSectionTools sections={editor.sections} selected={editor.selected} select={editor.selectSection}
      add={editor.addSection} move={editor.moveSection} remove={editor.removeSection} />;
}

/** A complete editor for applications exposing the document write contract. */
export function DocumentEditor({ current, formId, record, ...paths }: EditorPaths & {
  current?: EditableEdition & { path: string }; formId?: string;
  record?: { type: string; teamId?: string; visibility?: 'organization' | 'team' };
}) {
  const editor = useDocumentEditor(paths, { starting: current, current });
  return <form id={formId} className="draft-editor" onSubmit={event => editor.submit(event, async () => {
    if (editor.needsRebase) throw new Error('Confirm the new base before saving.');
    const { edition } = await editor.saveEdition<EditableEdition & { path: string }>({ ...record, title: editor.title });
    window.location.assign(edition.path);
  })}>
    <fieldset className="draft-fields" disabled={editor.saving}>
      <DocumentTitle editor={editor} />
      <DocumentSummary editor={editor} first={!current} />
      <DocumentSectionTools editor={editor} first={false} />
      <DocumentSectionHeading editor={editor} first={!current} />
      <DocumentSectionText editor={editor} first={!current} />
      {editor.error && <p role="alert">{editor.error}</p>}
      {editor.needsRebase
        ? <button type="button" onClick={editor.continueDraft}>Continue with the current edition</button>
        : <button type="submit">{editor.saving ? 'Saving…' : 'Save draft'}</button>}
    </fieldset>
  </form>;
}
