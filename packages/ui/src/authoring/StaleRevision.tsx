import { useId } from 'react';
import { bookSections, type BookSection } from '../../../knowledge/src/book-sections.ts';

type ReviewedEdition = { id: string; path: string; number: number; bodyMarkdown: string };
export function StaleRevision({ base, governing, saved, active, continueDraft, strategy }: {
  base?: ReviewedEdition; governing: ReviewedEdition | null; saved?: ReviewedEdition; active: BookSection; continueDraft: () => void; strategy: boolean;
}) {
  const headingId = useId();
  const currentWording = governing && bookSections(governing.bodyMarkdown).find(({ heading }) => heading === active.heading)?.body;
  const savedWording = saved && bookSections(saved.bodyMarkdown).find(({ heading }) => heading === active.heading)?.body;
  const addedByGoverning = currentWording && base && !bookSections(base.bodyMarkdown).some(({ heading }) => heading === active.heading);
  const comparePath = base && governing && `${governing.path}?${new URLSearchParams({ tab: 'changes', baseVersionId: base.id })}`;
  return <div className="stale-revision">
    <div className="draft-stage attention">
      <div><h2>{governing ? `Version ${governing.number} took effect while you were editing` : 'The governing base changed'}</h2>
        <p>{saved && governing ? `Your v${saved.number} draft is saved. Start from v${governing.number} and bring forward the changes you still want to propose.` :
          `${saved ? `Your v${saved.number} draft is saved.` : 'Your draft wording is preserved in this editor.'} Review the current edition and bring forward the changes you still want to propose.`}</p></div>
      <button className="primary-action editorial-button" type="button" onClick={continueDraft}>
        {governing ? `Start a draft from v${governing.number}` : 'Continue with the new base'} <span aria-hidden="true">→</span>
      </button>
    </div>
    <section className="draft-review stale-comparison" aria-labelledby={headingId}>
      <h2 id={headingId}>Compare before you continue</h2>
      <dl className="record-facts stale-versions">
        {base && <div><dt>Original base</dt><dd><a href={base.path}>v{base.number} · Earlier edition</a></dd></div>}
        {governing && <div><dt>Edition in force</dt><dd><a href={governing.path}>v{governing.number} · Current {strategy ? 'strategy' : 'edition'}</a></dd></div>}
        {saved && <div><dt>Your saved work</dt><dd>v{saved.number} draft{base && ` · Based on v${base.number}`}</dd></div>}
      </dl>
      <div className="stale-wording">
        <div><h3>{governing ? `What v${governing.number} ${addedByGoverning ? 'adds' : 'changes'}` : 'Current version wording'}</h3><p>{currentWording || 'This section is absent from the current edition.'}</p></div>
        <div><h3>{saved && savedWording === active.body ? `Your saved v${saved.number} wording` : 'Your draft wording'}</h3><p>{active.body}</p></div>
      </div>
      {(saved || comparePath) && <div className="draft-stage-actions stale-links">
        {saved && <a href={saved.path}>Read the saved draft</a>}
        {base && governing && comparePath && <a href={comparePath}>Compare official v{base.number} and v{governing.number}</a>}
      </div>}
    </section>
  </div>;
}
