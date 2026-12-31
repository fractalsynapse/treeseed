import { useEffect, useState, type ButtonHTMLAttributes } from 'react';
import type { LibraryItem } from '../../../knowledge/src/publishing-evidence.ts';

export type LibraryPage = { items: LibraryItem[]; folders: LibraryItem[]; more: boolean };

export const evidenceAddress = (group: string) => '/work/groups/' + group + '/evidence';
export const privateFile = (revision: string) => '/work/media/' + revision;

export async function fetchEvidence<T>(group: string, filter: Record<string, string>, signal?: AbortSignal): Promise<T> {
  const response = await fetch(evidenceAddress(group) + '?' + new URLSearchParams(filter), { signal });
  if (!response.ok) throw new Error('The library could not be opened.');
  return response.json() as Promise<T>;
}

export async function saveEvidence(group: string, payload: object, file?: File): Promise<LibraryItem> {
  const form = new FormData();
  form.set('payload', JSON.stringify(payload));
  if (file) form.set('file', file);
  const response = await fetch(evidenceAddress(group), { method: 'POST', body: form });
  if (!response.ok) {
    const problem = await response.json().catch(() => ({})) as { message?: string };
    throw new Error(problem.message ?? 'This change could not be saved.');
  }
  return response.json() as Promise<LibraryItem>;
}

export function useLibrary(group: string, filter: Record<string, string>, version = 0) {
  const query = new URLSearchParams(filter).toString();
  const [data, setData] = useState<LibraryPage>({ items: [], folders: [], more: false });
  const [waiting, setWaiting] = useState(true);
  const [error, setError] = useState('');
  useEffect(() => {
    const request = new AbortController();
    setWaiting(true);
    setError('');
    const timer = window.setTimeout(() => {
      void fetchEvidence<LibraryPage>(group, Object.fromEntries(new URLSearchParams(query)), request.signal)
        .then(result => { if (!request.signal.aborted) setData(result); })
        .catch(error => { if (!request.signal.aborted) setError(String(error.message)); })
        .finally(() => { if (!request.signal.aborted) setWaiting(false); });
    }, 120);
    return () => { request.abort(); window.clearTimeout(timer); };
  }, [group, query, version]);
  return { data, waiting, error };
}

const paths = {
  add: 'M12 5v14M5 12h14',
  drag: 'M9 5h.01M15 5h.01M9 12h.01M15 12h.01M9 19h.01M15 19h.01',
  folder: 'M3 6h7l2 2h9v12H3z',
  edit: 'M4 20l4-.7L20 7l-3-3L5 16l-1 4zm11-14 3 3',
  move: 'M3 6h7l2 2h9v12H3zM8 14h8m-3-3 3 3-3 3',
  image: 'M3 4h18v16H3zM4 17l5-6 4 4 3-3 5 5M14 8h.1',
  video: 'M3 5h12v14H3zM15 9l6-3v12l-6-3',
  file: 'M5 3h9l5 5v13H5zM14 3v6h5M8 13h8M8 16h8',
  upload: 'M12 16V4m-4 4 4-4 4 4M4 16v5h16v-5',
  insert: 'M11 5H5v14h14v-6m-8-1 8-8m-5 0h5v5',
  cite: 'M4 6h6v6H6c0 3-1 4-2 5m10-11h6v6h-4c0 3-1 4-2 5',
  remove: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 10v6m4-6v6',
  copy: 'M8 8h12v13H8zM16 8V3H4v13h4',
  close: 'm6 6 12 12M6 18 18 6',
};

export function EvidenceIcon({ name }: { name: keyof typeof paths }) {
  return <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name]} /></svg>;
}

export function EvidenceButton({ icon, label, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & {
  icon: keyof typeof paths; label: string;
}) {
  return <button type="button" className="shell-icon evidence-icon" aria-label={label} title={label} {...props}><EvidenceIcon name={icon} /></button>;
}

export function LibraryPaging({ page, more, onPage }: { page: number; more: boolean; onPage: (page: number) => void }) {
  return page > 1 || more ? <nav className="evidence-paging" aria-label="Library pages">
    {page > 1 && <button type="button" className="secondary-action" onClick={() => onPage(page - 1)}>Previous page</button>}
    {more && <button type="button" className="secondary-action" onClick={() => onPage(page + 1)}>Next page</button>}
  </nav> : null;
}
