export function DraftSectionTools({ sections, selected, select, add, move, remove }: {
  sections: { heading: string }[]; selected: number; select(index: number): void;
  add(): void; move(offset: -1 | 1): void; remove(): void;
}) {
  return <div className="section-tools">
    <label>Section to edit<select value={selected} onChange={(event) => select(Number(event.target.value))}>
      {sections.map((section, index) => <option key={index} value={index}>{index + 1}. {section.heading || (index === 0 ? 'Introduction' : 'Untitled section')}</option>)}
    </select></label>
    <details><summary>Section actions</summary><div className="section-menu" onClick={(event) => {
      if (event.target instanceof HTMLButtonElement) event.currentTarget.closest('details')?.removeAttribute('open');
    }}>
      <button type="button" onClick={add}>Add section</button>
      <button type="button" disabled={selected === 0} onClick={() => move(-1)}>Move earlier</button>
      <button type="button" disabled={selected === sections.length - 1} onClick={() => move(1)}>Move later</button>
      <button type="button" disabled={sections.length === 1} onClick={remove}>Remove section</button>
    </div></details>
  </div>;
}
