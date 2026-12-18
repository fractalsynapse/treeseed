import { useState, type FormEvent } from 'react';
type PublicReaderMode = 'built_in' | 'external';
export type WorkspaceSettingsData = {
  profile: { name: string; appOrigin: string; publicReaderMode: PublicReaderMode; publicRecordOrigin: string };
  revision: number;
  externalReaderOrigin: string | null;
};
type Settings = WorkspaceSettingsData;
import { useBrowserOperation } from '../account/useBrowserOperation.ts';

export function WorkspaceSettings({ initial, endpoint, csrf, libraryPath, productName, profileLabel, nameLabel, profileId = 'workspace-profile' }: {
  initial: Settings; endpoint: string; csrf: string; libraryPath: string; productName: string; profileLabel: string; nameLabel: string; profileId?: string;
}) {
  const [saved, setSaved] = useState(initial);
  const [name, setName] = useState(initial.profile.name);
  const [mode, setMode] = useState(initial.profile.publicReaderMode);
  const [confirmed, setConfirmed] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [reviewUnavailable, setReviewUnavailable] = useState(false);
  const write = useBrowserOperation(csrf);
  const busy = reviewing || write.busy;
  const conflict = write.failureStatus === 409;
  const library = (origin: string) => new URL(libraryPath, origin).href;
  const current = library(saved.profile.publicRecordOrigin);

  function edit() {
    setConfirmed(false);
    if (!conflict) write.clearFailure();
  }

  async function review() {
    setReviewing(true);
    setReviewUnavailable(false);
    try {
      const response = await fetch(endpoint);
      if (!response.ok) { setReviewUnavailable(true); return; }
      const next: Settings = await response.json();
      setSaved(next);
      if (!next.externalReaderOrigin && mode === 'external') setMode('built_in');
      write.clearFailure();
    } catch {
      setReviewUnavailable(true);
    } finally {
      setReviewing(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (conflict || busy) return;
    setConfirmed(false);
    void write.submit<Settings>(endpoint, { name, publicReaderMode: mode, expectedRevision: saved.revision }, (next) => {
      setSaved(next);
      setName(next.profile.name);
      setMode(next.profile.publicReaderMode);
      setConfirmed(true);
    }, 'PUT');
  }

  const options: { value: PublicReaderMode; title: string; address: string | null }[] = [
    { value: 'built_in', title: `Use ${productName}`, address: saved.profile.appOrigin },
    { value: 'external', title: 'Use your website', address: saved.externalReaderOrigin },
  ];
  return <div className="organization-settings">
    {confirmed && <div className="organization-banner" role="status"><strong>Organization settings saved</strong>
      <p>{saved.profile.publicReaderMode === 'external' ? 'Public records now open on your website.' : `Public records now open in ${productName}.`}</p></div>}
    {conflict && <div className="organization-banner attention" role="alert"><strong>Organization settings changed</strong>
      <p>{reviewUnavailable ? 'Current settings could not be loaded. Try again to review them.'
        : 'Your edits are still here. Review the settings another operator saved before trying again.'}</p>
      <button type="button" className="organization-review" disabled={busy} onClick={() => void review()}>Review current settings</button></div>}
    {write.error && !conflict && write.failureStatus !== 422 && <div className="organization-banner attention" role="alert"><strong>Save is temporarily unavailable</strong>
      <p>Your edits are still here. Try saving again.</p></div>}
    {write.failureStatus === 422 && <div className="organization-banner attention" role="alert"><strong>Review the {profileLabel.toLowerCase()}</strong>
      <p>Enter a name and choose an available public reader.</p></div>}
    <div className="organization-panels">
      <section className="organization-panel" aria-labelledby={profileId}><h2 id={profileId}>{profileLabel}</h2>
        <form onSubmit={submit}>
          <label className="organization-field">{nameLabel}<input name="name" required maxLength={240} value={name} disabled={busy}
            onChange={({ target }) => { edit(); setName(target.value); }} /></label>
          <fieldset><legend>Public reader</legend><div className="organization-options">{options.map(({ value, title, address }) =>
            <label key={value} className="organization-option">
              <input type="radio" name="reader" value={value} checked={mode === value} disabled={busy || !address}
                onChange={() => { edit(); setMode(value); }} />
              <span><strong>{title}</strong><small>{address ? library(address) : 'Available when this installation has an external reader address.'}</small></span>
            </label>)}</div></fieldset>
          <div><button type="submit" className="primary-action editorial-button" disabled={busy || conflict}>Save settings</button></div>
        </form>
      </section>
      <section className="organization-panel" aria-labelledby="public-addresses"><h2 id="public-addresses">Public addresses</h2>
        <dl className="organization-addresses"><div><dt>{productName}</dt><dd>{saved.profile.appOrigin}</dd></div>
          <div><dt>Current reader</dt><dd>{current}</dd></div></dl>
        <a href={current} aria-label="Open public library">Open public library →</a>
      </section>
    </div>
  </div>;
}
