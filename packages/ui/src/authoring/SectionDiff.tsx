import { diffWords, diffWordsWithSpace } from 'diff';
import type { MouseEvent, ReactNode } from 'react';
import type { compareSections } from '../../../knowledge/src/book-sections.ts';

type Changes = ReturnType<typeof compareSections>;

export function SectionChangeCount({ changes, omitZero }: { changes: Changes; omitZero?: boolean }) {
  const counts = new Map<string, number>();
  for (const { kind } of changes) counts.set(kind, (counts.get(kind) ?? 0) + 1);
  const kinds = ['Changed', 'Added', 'Removed', 'Moved'].filter((kind) => !omitZero || counts.has(kind));
  const total = `${changes.length} ${changes.length === 1 ? 'section' : 'sections'} affected`;
  const breakdown = kinds.map((kind) => `${counts.get(kind) ?? 0} ${kind.toLowerCase()}`).join(' · ');
  return <p className="section-change-summary">{changes.length
    ? <><strong>{total}</strong>{` · ${breakdown}`}</>
    : 'No changes to the document text.'}</p>;
}

function wordChanges(before: string, after: string, groupWords?: boolean) {
  const options = { maxEditLength: 12000 };
  if (groupWords) {
    // Use phrase-sized marks when both sides still reproduce the exact saved wording.
    const phrases = diffWords(before, after, options);
    if (phrases && phrases.filter(({ added }) => !added).map(({ value }) => value).join('') === before
      && phrases.filter(({ removed }) => !removed).map(({ value }) => value).join('') === after) return phrases;
  }
  return diffWordsWithSpace(before, after, options);
}

function focusDraftSection(event: MouseEvent<HTMLAnchorElement>, index: number) {
  const section = event.currentTarget.closest('.draft-diff')?.querySelector<HTMLElement>(`#change-${index + 1}`);
  if (!section) return;
  event.preventDefault();
  event.currentTarget.closest('details')?.removeAttribute('open');
  section.focus({ preventScroll: true });
  section.scrollIntoView({ block: 'start' });
}

export function SectionDiff({ changes, baseNumber, candidateLabel = 'Draft', historical, proposal, previousCandidate, draft, sectionAnnotation }: {
  changes: Changes; baseNumber?: number; candidateLabel?: string; historical?: boolean; proposal?: boolean; previousCandidate?: boolean;
  draft?: boolean;
  sectionAnnotation?: (index: number) => ReactNode;
}) {
  if (!changes.length) return null;
  const editorial = historical || proposal || draft;
  const later = candidateLabel.replace(/^(Candidate|Later|Proposed) · /, '');
  const earlier = baseNumber ? `v${baseNumber}` : 'base';
  const links = changes.map((change, index) => <a key={index} href={`#change-${index + 1}`}
    onClick={draft ? (event) => focusDraftSection(event, index) : undefined}><span className="section-name">{change.label}</span>
    {!draft && <span className={`section-kind ${change.kind.toLowerCase()}`}>{change.kind}</span>}</a>);
  const outline = proposal ? <ul>{links.map((link) => <li key={link.key}>{link}</li>)}</ul> : links;
  return <div className={`edition-diff${editorial ? ' editorial-diff' : ''}${proposal ? ' proposed-diff' : ''}${draft ? ' draft-diff' : ''}`}>
    {draft || proposal ? <>
      <nav className={`section-outline ${proposal ? 'proposal-outline-wide' : 'outline-wide'}`} aria-label="Changed sections"><h3>Sections</h3>{outline}</nav>
      <details className={proposal ? 'proposal-outline-compact' : 'outline-compact'} data-proposal-outline={proposal ? '' : undefined}>
        <summary>Jump to a section</summary><nav aria-label="Changed sections">{outline}</nav>
      </details>
    </> : <details open data-history-outline={historical ? '' : undefined}>
      <summary>{editorial && <span className="outline-wide">Sections</span>}
        <span className={editorial ? 'outline-compact' : undefined}>Jump to a section</span></summary><nav aria-label="Changed sections">{links}</nav>
    </details>}
    <div>{proposal && <p className="change-guidance">Jump to an affected section to review the exact wording.</p>}
    {changes.map((change, index) => {
      const parts = wordChanges(change.before, change.after, editorial);
      const earlierPosition = change.beforeNumber ? `Section ${change.beforeNumber} in ${earlier}` : '';
      const laterPosition = change.afterNumber ? `Section ${change.afterNumber} in ${draft || candidateLabel === 'Draft' ? 'the draft' : later}` : '';
      const showBoth = change.beforeNumber && change.afterNumber && (!editorial || change.kind === 'Moved');
      const position = showBoth ? `${earlierPosition} → ${editorial ? laterPosition.toLowerCase() : laterPosition}` : laterPosition || earlierPosition;
      const removed = editorial && change.kind === 'Removed';
      const added = editorial && change.kind === 'Added';
      const baseLabel = `${historical || previousCandidate ? 'Earlier' : proposal || draft ? 'Current' : 'Base'}${baseNumber ? ` · ${earlier}` : ''}`;
      const removedLabel = draft ? 'Removed from the draft · Current wording'
        : proposal && !previousCandidate ? `Removed from ${later} · Current wording` : `Removed in ${later} · Wording in ${earlier}`;
      const addedLabel = draft ? 'Added in the draft' : `Added in ${later}${proposal && !previousCandidate ? ' · Proposed wording' : ''}`;
      return <section className="edition-change" data-kind={change.kind.toLowerCase()} id={`change-${index + 1}`} key={index} tabIndex={-1}>
        <header><h3>{change.label}</h3><span className={`section-kind ${change.kind.toLowerCase()}`}>{change.kind}</span></header>
        {position && <p className="edition-position">{position}</p>}
        {change.kind === 'Moved' ? <div className="edition-excerpt"><span>{editorial ? `Same wording in ${earlier} and ${draft ? 'the draft' : later}` : 'Same wording in both editions'}</span><p>{change.after}</p></div>
          : <div className={`edition-columns ${change.kind === 'Changed' ? 'paired' : ''}`}>
            {change.kind !== 'Added' && <div className="edition-excerpt"><span>{removed ? removedLabel : baseLabel}</span>
              <p>{removed ? change.before : parts ? parts.filter(({ added }) => !added).map((part, partIndex) => part.removed ? <del key={partIndex}>{part.value}</del>
                : <span key={partIndex}>{part.value}</span>) : <del>{change.before}</del>}</p>
            </div>}
            {change.kind !== 'Removed' && <div className="edition-excerpt"><span>{added ? addedLabel : candidateLabel}</span>
              <p>{added ? change.after : parts ? parts.filter(({ removed }) => !removed).map((part, partIndex) => part.added ? <ins key={partIndex}>{part.value}</ins>
                : <span key={partIndex}>{part.value}</span>) : <ins>{change.after}</ins>}</p>
            </div>}
          </div>}
        {sectionAnnotation?.(index)}
      </section>;
    })}</div>
  </div>;
}
