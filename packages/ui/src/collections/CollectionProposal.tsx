import { useEffect, useRef, useState, type DragEvent, type PointerEvent } from 'react';
import { editorialStatus } from '../../../knowledge/src/editorial-contract.ts';
import { collectionPath, proposalDataPath, sameProposalBase, type ProposalAgent, type ProposalDiscovery,
  type ProposalEdition, type ProposalSaveResult, type ProposalState, type ProposalValidation, type SelectedEdition }
  from '../../../publication/src/collection-proposal-contract.ts';
import { EvidenceButton, LibraryPaging } from '../evidence/library-client.tsx';

type Setup = ProposalDiscovery & { validation: ProposalValidation | null; agents: ProposalAgent[] };
type PickerTarget = { book?: string; title?: string };

async function request<T>(url: string, options?: RequestInit): Promise<T> {
  const response = await fetch(url, options);
  const body = await response.json().catch(() => null);
  if (!response.ok || !body) throw new Error(body?.message ?? 'The collection proposal could not be opened.');
  return body as T;
}

function post<T>(endpoint: string, body: object) {
  return request<T>(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
}

function EditionPicker({ endpoint, target, selected, close, pick }: {
  endpoint: string; target: PickerTarget; selected: SelectedEdition[]; close: () => void; pick: (item: ProposalEdition) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [q, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<ProposalDiscovery>();
  const [loading, wait] = useState(true);
  const [problem, setProblem] = useState('');
  useEffect(() => { dialog.current?.showModal(); }, []);
  useEffect(() => {
    const controller = new AbortController();
    wait(true);
    setProblem('');
    const timer = window.setTimeout(async () => {
      const query = new URLSearchParams({ q, page: String(page), ...(target.book && { book: target.book }) });
      try {
        const value = await request<ProposalDiscovery>(endpoint + '?' + query, { signal: controller.signal });
        if (!controller.signal.aborted) setData(value);
      } catch (error) {
        if (!controller.signal.aborted) setProblem((error as Error).message);
      } finally {
        if (!controller.signal.aborted) wait(false);
      }
    }, 120);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [endpoint, page, q, target.book]);

  return <dialog ref={dialog} className="proposal-picker" aria-labelledby="proposal-picker-title" onClose={close}>
    <div className="proposal-picker-heading">
      <h2 id="proposal-picker-title">{target.title ? 'Choose an edition of ' + target.title : 'Add a book'}</h2>
      <EvidenceButton icon="close" label="Close edition picker" onClick={close} />
    </div>
    {!target.book && <label htmlFor="proposal-book-search">Search books</label>}
    {!target.book && <input id="proposal-book-search" type="search" value={q} maxLength={160}
      onChange={event => { setQuery(event.target.value); setPage(1); }} />}
    {problem && <p role="alert">{problem}</p>}
    {loading ? <p role="status">Finding editions…</p> : !problem && (data?.items.length ? <ul className="proposal-choices">
      {data.items.map(item => {
        const same = selected.some(entry => entry.id === item.id);
        const replace = selected.some(entry => entry.item?.book === item.book);
        const edition = item.title + ' · Edition ' + item.number;
        return <li key={item.id}>
          <div><a href={item.path}>{item.title}</a><p className="secondary">Edition {item.number}
            {item.editorial && ' · ' + editorialStatus(item.editorial)}</p></div>
          {same ? <span className="secondary">Included</span> : <button type="button" className="secondary-action"
            aria-label={(replace ? 'Use ' : 'Add ') + edition} onClick={() => pick(item)}>{replace ? 'Use edition' : 'Add'}</button>}
        </li>;
      })}
    </ul> : <p>No matching editions.</p>)}
    {!loading && <LibraryPaging page={page} more={data?.more ?? false} onPage={setPage} />}
  </dialog>;
}

export function CollectionProposal({ collection, canPublish }: { collection: string; canPublish: boolean }) {
  const path = collectionPath(collection);
  const endpoint = proposalDataPath(collection);
  const [proposal, setProposal] = useState<ProposalState>();
  const [validation, setValidation] = useState<ProposalValidation | null>(null);
  const [agents, setAgents] = useState<ProposalAgent[]>([]);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [status, setStatus] = useState('');
  const [picker, setPicker] = useState<PickerTarget>();
  const moving = useRef<string | undefined>(undefined);
  const [dragging, setDragging] = useState<string>();

  async function setup(signal?: AbortSignal) {
    setBusy(true);
    setProblem('');
    try {
      const data = await request<Setup>(endpoint + '?setup=1', { signal });
      if (signal?.aborted) return;
      setProposal(data.proposal);
      setValidation(data.validation);
      setAgents(data.agents);
      setDirty(false);
      setStatus('');
    } catch (error) {
      if (!signal?.aborted) setProblem((error as Error).message);
    } finally { if (!signal?.aborted) setBusy(false); }
  }

  useEffect(() => {
    const controller = new AbortController();
    void setup(controller.signal);
    return () => controller.abort();
  }, [endpoint]);

  if (!proposal) return problem ? <p role="alert">{problem}</p> : <p role="status">Opening the collection proposal…</p>;
  const stale = !sameProposalBase(proposal.base, proposal.latest);
  const hasConflict = validation?.issues.some(issue => issue.code === 'stale_revision');
  const displayedIssues = validation?.issues.filter(issue => !stale || issue.code !== 'stale_base') ?? [];

  function update(changes: Partial<ProposalState>) {
    setProposal(current => current && { ...current, ...changes });
    setDirty(true);
    setStatus('');
    setProblem('');
    setValidation(null);
  }

  function move(id: string, target: string, after: boolean) {
    if (!proposal || id === target) return;
    const item = proposal.editions.find(edition => edition.id === id);
    if (!item) return;
    const remaining = proposal.editions.filter(edition => edition.id !== id);
    const position = remaining.findIndex(edition => edition.id === target);
    if (position < 0) return;
    remaining.splice(position + Number(after), 0, item);
    update({ editions: remaining });
  }

  function clearDrag() { moving.current = undefined; setDragging(undefined); }

  function dropOn(event: DragEvent<HTMLElement>, target: string) {
    if (!moving.current) return;
    event.preventDefault();
    const bounds = event.currentTarget.getBoundingClientRect();
    move(moving.current, target, event.clientY > bounds.top + bounds.height / 2);
    clearDrag();
  }

  function touchDrop(event: PointerEvent<HTMLButtonElement>) {
    if (!moving.current || event.pointerType === 'mouse' || !event.isPrimary) return;
    const row = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('[data-proposal-row]');
    if (row?.dataset.proposalRow) {
      const bounds = row.getBoundingClientRect();
      move(moving.current, row.dataset.proposalRow, event.clientY > bounds.top + bounds.height / 2);
    }
    clearDrag();
  }

  async function submit(action: 'validate' | 'save') {
    if (!proposal) return;
    setBusy(true);
    setProblem('');
    setStatus('');
    const input = { revision: proposal.revision, base: proposal.base, editions: proposal.editions.map(edition => edition.id), note: proposal.note };
    async function check() {
      const result = await post<ProposalValidation>(endpoint, { action: 'validate', proposal: input });
      setValidation(result);
      if (result.issues.some(issue => issue.severity === 'blocking')) setProblem('');
      if (result.issues.some(issue => issue.code === 'stale_base')) {
        const { proposal: latest } = await request<ProposalDiscovery>(endpoint);
        setProposal(current => current && { ...current, latest: latest.latest, latestNumber: latest.latestNumber });
      }
    }
    try {
      if (action === 'validate') await check();
      else {
        const result = await post<ProposalSaveResult>(endpoint, { action, proposal: input });
        setValidation(result.validation);
        if (result.saved) { setProposal(result.saved); setDirty(false); setStatus('Private proposal saved.'); }
      }
    } catch (error) {
      setProblem((error as Error).message);
      if (action === 'save') {
        try {
          await check();
        } catch { /* Keep the save error and preserve the unsaved selection. */ }
      }
    } finally { setBusy(false); }
  }

  async function changeAgent(agent: ProposalAgent) {
    setBusy(true);
    setProblem('');
    try {
      const action = agent.granted ? 'revoke' : 'grant';
      setAgents(await post<ProposalAgent[]>(endpoint, { action, agent: agent.subject }));
      setStatus(agent.granted ? 'Proposal access revoked.' : 'Proposal access granted for 24 hours.');
    } catch (error) { setProblem((error as Error).message); }
    finally { setBusy(false); }
  }

  return <div className="collection-proposal">
    <section className="panel proposal-builder" aria-label="Private release proposal">
      <header className="proposal-toolbar">
        <div><h2>Books in this release</h2>
          <p className="secondary">{proposal.baseNumber ? 'Based on release ' + proposal.baseNumber + (proposal.base?.withdrawn ? ' · Withdrawn' : '')
            : 'First release'} · Private proposal</p></div>
        <EvidenceButton icon="add" label="Add a book" disabled={busy || proposal.editions.length >= 100} onClick={() => setPicker({})} />
      </header>
      {proposal.editions.length ? <ol aria-label="Release order" className="proposal-rows">
        {proposal.editions.map(({ id, item }, index) => {
          const title = item?.title ?? 'Unavailable edition';
          return <li key={id} data-proposal-row={id} data-proposal-dragging={dragging === id || undefined}
            onDragOver={event => { if (moving.current) event.preventDefault(); }} onDrop={event => dropOn(event, id)}>
            <EvidenceButton icon="drag" label={'Reorder ' + title} aria-description="Use the up and down arrow keys to move this book."
              disabled={busy} draggable
              onKeyDown={event => {
                if (!['ArrowUp', 'ArrowDown'].includes(event.key)) return;
                event.preventDefault();
                const down = event.key === 'ArrowDown';
                const next = proposal.editions[index + (down ? 1 : -1)];
                if (next) move(id, next.id, down);
              }}
              onDragStart={event => {
                moving.current = id;
                setDragging(id);
                event.dataTransfer.effectAllowed = 'move';
                event.dataTransfer.setData('text/plain', title);
              }} onDragEnd={clearDrag}
              onPointerDown={event => {
                if (event.pointerType !== 'mouse' && event.isPrimary) {
                  event.currentTarget.setPointerCapture(event.pointerId);
                  moving.current = id;
                  setDragging(id);
                }
              }} onPointerUp={touchDrop} onLostPointerCapture={clearDrag} />
            <div>{item ? <a href={item.path}>{title}</a> : title}
              {item && <p className="secondary">Edition {item.number}{item.editorial && ' · ' + editorialStatus(item.editorial)}</p>}</div>
            <div className="proposal-row-actions">
              {item && <EvidenceButton icon="edit" label={'Change edition of ' + title} disabled={busy}
                onClick={() => setPicker({ book: item.book, title })} />}
              <EvidenceButton icon="remove" label={'Remove ' + title} disabled={busy}
                onClick={() => update({ editions: proposal.editions.filter(entry => entry.id !== id) })} />
            </div>
          </li>;
        })}
      </ol> : <p className="secondary">Add a book to start the release.</p>}
      <label htmlFor="proposal-note">Private note (optional)</label>
      <textarea id="proposal-note" rows={2} maxLength={4000} value={proposal.note} disabled={busy}
        onChange={event => update({ note: event.target.value })} />
      {stale && <div className="proposal-validation" role="status">
        <p>{proposal.latestNumber ? 'The latest release is now release ' + proposal.latestNumber + (proposal.latest?.withdrawn ? ' (withdrawn).' : '.')
          : 'The collection’s release changed.'} Your selected editions will stay in order.</p>
        <button type="button" className="secondary-action" disabled={busy}
          onClick={() => update({ base: proposal.latest, baseNumber: proposal.latestNumber })}>Use latest release as base</button>
      </div>}
      {displayedIssues.length ? <div className="proposal-validation" aria-label="Proposal checks">
        <h3>Proposal checks</h3><ul>{displayedIssues.map((issue, index) =>
          <li key={issue.code + index}><strong>{issue.severity === 'blocking' ? 'Fix' : 'Heads up'}</strong> · {issue.message}</li>)}</ul>
      </div> : validation?.ready && !status && <p role="status">Ready for release preview.</p>}
      {problem && <p role="alert">{problem}</p>}
      {status && <p role="status">{status}</p>}
      <div className="proposal-actions">
        <button type="button" onClick={() => void submit('save')} disabled={busy || stale || hasConflict || !proposal.editions.length}>Save proposal</button>
        <button type="button" className="quiet-action" onClick={() => void submit('validate')} disabled={busy}>Check selection</button>
        {hasConflict && <button type="button" className="secondary-action" disabled={busy} onClick={() => void setup()}>Open saved proposal</button>}
        {canPublish && <form method="post" action={path + '/preview'}>
          <input type="hidden" name="proposalRevision" value={proposal.revision} />
          <button type="submit" className="secondary-action" disabled={busy || dirty || stale || !proposal.revision || validation?.ready === false}>Preview release</button>
        </form>}
      </div>
    </section>
    {agents.length > 0 && <section className="panel" aria-label="Agent proposal access">
      <h2>Agent proposal access</h2>
      <p className="secondary">Give an agent 24 hours to find editions and update this private proposal.</p>
      <ul className="record-list">{agents.map(agent => <li key={agent.subject}><span>{agent.name}</span>
        <button type="button" className="quiet-action" disabled={busy} aria-label={(agent.granted ? 'Revoke proposal access for ' : 'Grant proposal access to ') + agent.name}
          onClick={() => void changeAgent(agent)}>{agent.granted ? 'Revoke access' : 'Grant access'}</button></li>)}</ul>
    </section>}
    {picker && <EditionPicker endpoint={endpoint} target={picker} selected={proposal.editions} close={() => setPicker(undefined)} pick={item => {
      const position = proposal.editions.findIndex(edition => edition.item?.book === item.book);
      const editions = [...proposal.editions];
      const value = { id: item.id, item };
      if (position >= 0) editions[position] = value;
      else editions.push(value);
      update({ editions });
      setPicker(undefined);
    }} />}
  </div>;
}
