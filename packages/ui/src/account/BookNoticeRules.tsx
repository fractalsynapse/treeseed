import { useEffect, useState } from 'react';
import type { NotificationRuleInput } from '../../../workspace/src/publishing-email-notices.ts';
import { useBrowserOperation } from './useBrowserOperation.ts';

const events = { 'action-required': 'Action required', 'book-updated': 'Book updates' };
const frequencies = { 'real-time': 'Real-time', daily: 'Daily digest', weekly: 'Weekly digest' };
const defaults: NotificationRuleInput = { event: 'book-updated', frequency: 'real-time', bookIds: null };
type Rule = NotificationRuleInput & { id: string };
type Preferences = { books: { id: string; title: string }[]; rules: Rule[] };

export function BookNoticeRules({ endpoint, primaryEmail }: { endpoint: string; primaryEmail?: string }) {
  const [preferences, setPreferences] = useState<Preferences>();
  const [unavailable, setUnavailable] = useState(false);
  const [editing, setEditing] = useState<(NotificationRuleInput & { id?: string })>();
  const [message, setMessage] = useState('');
  const { submit, busy, error, clearFailure } = useBrowserOperation('');
  useEffect(() => {
    const request = new AbortController();
    void fetch(endpoint, { signal: request.signal, cache: 'no-store' }).then(async response => {
      if (!response.ok) throw new Error('Rules unavailable');
      setPreferences(await response.json() as Preferences);
    }).catch(() => { if (!request.signal.aborted) setUnavailable(true); });
    return () => request.abort();
  }, [endpoint]);
  const open = (rule: NotificationRuleInput & { id?: string }) => {
    clearFailure();
    setMessage('');
    setEditing(rule);
  };
  return <section className="panel notice-rule-panel">
    <h2>Email notification rules</h2>
    {primaryEmail && <p className="secondary">Notifications go to {primaryEmail}.</p>}
    {unavailable && <p role="alert">Notification rules are unavailable. Refresh to try again.</p>}
    {!preferences && !unavailable && <p role="status">Loading rules…</p>}
    {error && <p role="alert">{error}</p>}
    {message && <p role="status">{message}</p>}
    {preferences && (editing ? <form className="form" onSubmit={event => {
      event.preventDefault();
      const { id, ...input } = editing;
      void submit<Preferences>(id ? `${endpoint}/${encodeURIComponent(id)}` : endpoint, input, value => {
        setPreferences(value);
        setEditing(undefined);
        setMessage('Notification rule saved.');
      }, id ? 'PUT' : 'POST');
    }}>
      <fieldset disabled={busy}>
        <legend>{editing.id ? 'Edit rule' : 'Add rule'}</legend>
        <label>Notify me about<select value={editing.event} onChange={event =>
          setEditing({ ...editing, event: event.currentTarget.value as NotificationRuleInput['event'] })}>
          {Object.entries(events).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></label>
        {editing.event === 'action-required' && <p className="secondary">This rule will deliver messages when editorial review requests are available.</p>}
        <label>Books<select value={editing.bookIds === null ? 'all' : 'selected'} onChange={event =>
          setEditing({ ...editing, bookIds: event.currentTarget.value === 'all' ? null : [] })}>
          <option value="all">All accessible books</option><option value="selected">Selected books</option>
        </select></label>
        {editing.bookIds && <fieldset>
          <legend>Choose books</legend>
          {preferences.books.map(book => <label className="notice-book" key={book.id}>
            <input type="checkbox" checked={editing.bookIds!.includes(book.id)} onChange={event => setEditing({
              ...editing, bookIds: event.currentTarget.checked ? [...editing.bookIds!, book.id] : editing.bookIds!.filter(id => id !== book.id),
            })} />{book.title}
          </label>)}
          {!preferences.books.length && <p className="secondary">Books will appear here as you get access to them.</p>}
        </fieldset>}
        <label>How often<select value={editing.frequency} onChange={event =>
          setEditing({ ...editing, frequency: event.currentTarget.value as NotificationRuleInput['frequency'] })}>
          {Object.entries(frequencies).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></label>
        <div className="profile-actions"><button type="submit">Save rule</button>
          <button type="button" className="quiet-action" onClick={() => { clearFailure(); setEditing(undefined); }}>Cancel</button></div>
      </fieldset>
    </form> : <>
      {preferences.rules.length ? <ul className="record-list">{preferences.rules.map(rule => <li className="notice-rule-row" key={rule.id}>
        <div><strong>{events[rule.event]}</strong><div className="secondary">{frequencies[rule.frequency]} · {rule.bookIds === null
          ? 'All accessible books' : preferences.books.filter(book => rule.bookIds?.includes(book.id)).map(book => book.title).join(', ') || 'No accessible selected books'}</div></div>
        <div className="profile-actions">
          <button type="button" className="quiet-action" disabled={busy} onClick={() => open(rule)}>Edit</button>
          <button type="button" className="quiet-action" disabled={busy} onClick={() => void submit<Preferences>(`${endpoint}/${encodeURIComponent(rule.id)}`, undefined, value => {
            setPreferences(value);
            setMessage('Notification rule removed.');
          }, 'DELETE')}>Remove</button>
        </div>
      </li>)}</ul> : <p className="secondary">You have no email rules yet.</p>}
      <button type="button" className="secondary-action" onClick={() => open(defaults)}>Add notification rule</button>
    </>)}
  </section>;
}
