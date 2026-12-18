import { useState, type FormEvent } from 'react';
import type { NoticePreferences as Preferences } from '../../../workspace/src/notice-preferences.ts';
import { useBrowserOperation } from './useBrowserOperation.ts';

export function NoticePreferences({ endpoint, csrf, initial, options, refreshEvent }: { endpoint: string; csrf: string; initial: Preferences; options: [string,string][]; refreshEvent?: string }) {
  const [enabled, setEnabled] = useState(initial.enabledTopics);
  const [saved, setSaved] = useState(false);
  const { submit, busy, error } = useBrowserOperation(csrf);

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaved(false);
    void submit<Preferences>(endpoint, { enabledTopics: enabled }, (result) => {
      setEnabled(result.enabledTopics);
      setSaved(true);
      if (refreshEvent) window.dispatchEvent(new Event(refreshEvent));
    }, 'PUT');
  }

  return <form className="notice-preference-form" onSubmit={save}>
    <fieldset disabled={busy}><legend className="notice-topic-legend">Notice topics</legend>
      {options.map(([topic, label]) => <label className="check-option" key={topic}>
        <input type="checkbox" checked={enabled.includes(topic)} onChange={(event) => {
          setEnabled(event.target.checked ? [...enabled, topic] : enabled.filter((value) => value !== topic));
          setSaved(false);
        }} />{label}
      </label>)}
    </fieldset>
    <div className="command-actions">
      <button type="submit" className="secondary-action editorial-button" disabled={busy}>Save preferences</button>
      {saved && <span role="status">Preferences saved.</span>}
    </div>
    {error && <p role="alert">{error}</p>}
  </form>;
}
