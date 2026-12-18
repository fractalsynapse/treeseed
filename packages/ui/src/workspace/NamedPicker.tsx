import { useEffect, useId, useRef, useState } from 'react';

export type NamedOption = { id: string; label: string; versionId?: string; editionNumber?: number; path?: string };
type OptionResponse = {
  items: ({ id: string; title: string; effectiveVersionId?: string | null; listedEdition?: { versionId: string; number: number }; path?: string }
    | { id: string; displayName: string } | { id: string; name: string })[];
  nextCursor: string | null;
};

export function NamedPicker({ name, label, endpoint, selected, placeholder, allowClear = false, submitFilter = false, resetOnSelect = false, appearance, onSelect }: {
  name: string; label: string; endpoint: string; selected?: NamedOption; placeholder: string;
  allowClear?: boolean; submitFilter?: boolean; resetOnSelect?: boolean; appearance?: 'select'; onSelect?: (selected: NamedOption | undefined) => void;
}) {
  const panelId = useId();
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState(selected);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [items, setItems] = useState<NamedOption[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [cursor, setCursor] = useState<string>();
  const [retry, setRetry] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const displayLabel = value?.label ?? placeholder;
  const labelCounts = new Map<string, number>();
  for (const { label: itemLabel } of items) labelCounts.set(itemLabel, (labelCounts.get(itemLabel) ?? 0) + 1);

  useEffect(() => {
    if (!open) return;
    const abort = new AbortController();
    setLoading(true);
    setError(false);
    const timer = setTimeout(async () => {
      const url = new URL(endpoint, window.location.origin);
      if (query.trim()) url.searchParams.set('q', query.trim());
      if (cursor) url.searchParams.set('cursor', cursor);
      try {
        const response = await fetch(url, { signal: abort.signal });
        if (!response.ok) throw new Error('Names unavailable');
        const page: OptionResponse = await response.json();
        if (abort.signal.aborted) return;
        const options = page.items.map((item) => 'title' in item
          ? { id: item.id, label: item.title, versionId: item.effectiveVersionId ?? undefined, path: item.path,
            ...(item.listedEdition && item.listedEdition.versionId === item.effectiveVersionId ? { editionNumber: item.listedEdition.number } : {}) }
          : { id: item.id, label: 'displayName' in item ? item.displayName : item.name });
        setItems((current) => cursor ? [...current, ...options] : options);
        setNext(page.nextCursor);
      } catch {
        if (!abort.signal.aborted) setError(true);
      } finally {
        if (!abort.signal.aborted) setLoading(false);
      }
    }, query && !cursor ? 180 : 0);
    return () => { clearTimeout(timer); abort.abort(); };
  }, [cursor, endpoint, open, query, retry]);

  useEffect(() => {
    if (!open) return;
    search.current?.focus();
    const closeOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener('pointerdown', closeOutside);
    return () => document.removeEventListener('pointerdown', closeOutside);
  }, [open]);

  function choose(option?: NamedOption) {
    setValue(resetOnSelect ? undefined : option);
    setOpen(false);
    trigger.current?.focus();
    onSelect?.(option);
    const form = field.current?.form;
    if (!submitFilter || !form) return;
    const parameters = new URLSearchParams();
    for (const [key, value] of new FormData(form)) {
      if (key !== name && key !== 'cursor' && typeof value === 'string' && value) parameters.set(key, value);
    }
    if (option) parameters.set(name, option.id);
    const url = new URL(form.action);
    url.search = parameters.toString();
    window.location.assign(url);
  }

  function toggle() {
    if (!open) {
      setItems([]);
      setNext(null);
      setQuery('');
      setCursor(undefined);
      setError(false);
      setLoading(true);
    }
    setOpen(!open);
  }

  return <div className="named-picker" ref={root} onKeyDown={(event) => {
    if (open && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      const options = Array.from(root.current?.querySelectorAll<HTMLButtonElement>('.named-picker-panel li button') ?? []);
      const current = options.findIndex((option) => option === document.activeElement);
      if (options.length) {
        event.preventDefault();
        const index = event.key === 'ArrowDown' ? Math.min(current + 1, options.length - 1) : current - 1;
        if (index < 0) search.current?.focus();
        else options[index]?.focus();
      }
    }
    if (event.key === 'Escape' && open) {
      event.stopPropagation();
      setOpen(false);
      trigger.current?.focus();
    }
  }}>
    <span className="named-picker-label">{label}</span>
    <input ref={field} type="hidden" name={name} value={value?.id ?? ''} />
    <button ref={trigger} type="button" className="named-picker-trigger" data-appearance={appearance} aria-expanded={open} aria-controls={panelId}
      aria-label={`${label}: ${displayLabel}`} onClick={toggle}>
      {appearance === 'select' ? <>
        <span className="named-picker-value">{displayLabel}</span>
        <svg className="named-picker-indicator" aria-hidden="true" width="10" height="7" viewBox="0 0 10 7">
          <path d="M1 1l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="2" />
        </svg>
      </> : displayLabel}
    </button>
    {open && <div className="named-picker-panel" id={panelId}>
      <input ref={search} aria-label={`Search ${label.toLowerCase()} options`} type="search" maxLength={200} placeholder="Search by name"
        value={query} onKeyDown={(event) => { if (event.key === 'Enter') event.preventDefault(); }}
        onChange={(event) => {
          setItems([]);
          setNext(null);
          setLoading(true);
          setCursor(undefined);
          setQuery(event.currentTarget.value);
        }} />
      <ul aria-label={`${label} options`}>
        {allowClear && <li><button type="button" onClick={() => choose()}>{placeholder}</button></li>}
        {items.map((option) => <li key={option.id}><button type="button" onClick={() => choose(option)}>{option.label}
          {(labelCounts.get(option.label) ?? 0) > 1 && <small>{option.id}</small>}
        </button></li>)}
      </ul>
      {error ? <p role="alert">Names are unavailable. <button type="button" onClick={() => setRetry(retry + 1)}>Retry</button></p> :
        loading ? <p role="status">Loading options…</p> : items.length === 0 ? <p role="status">No matching options.</p> : null}
      {next && !error && <button type="button" disabled={loading} onClick={() => setCursor(next)}>More options</button>}
    </div>}
  </div>;
}
