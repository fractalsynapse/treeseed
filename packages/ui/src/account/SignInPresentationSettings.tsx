import { useState, type FormEvent } from 'react';
import type { SignInChoice, SignInSettings } from '../../../access/src/sign-in-presentation.ts';
import { useBrowserOperation } from './useBrowserOperation.ts';

type ProviderChoice = SignInChoice & {
  available: boolean; name: string; state?: string; editPath?: string; testPath?: string; disablePath?: string; verifyPath?: string;
};

export function SignInPresentationSettings({ initial, defaults, endpoint, csrf }: {
  initial: SignInSettings; defaults: ProviderChoice[]; endpoint: string; csrf: string;
}) {
  const [revision, setRevision] = useState(initial.revision);
  const [heading, setHeading] = useState(initial.heading ?? '');
  const [choices, setChoices] = useState([
    ...initial.choices.filter(({ provider }) => defaults.some(choice => choice.provider === provider)),
    ...defaults.filter(({ provider }) => !initial.choices.some(choice => choice.provider === provider))
      .map(({ provider, label, helpText }) => ({ provider, label, ...(helpText && { helpText }) })),
  ]);
  const [notice, setNotice] = useState('');
  const write = useBrowserOperation(csrf);
  const available = choices.filter(choice => defaults.some(({ provider, available }) => provider === choice.provider && available));

  function move(index: number, direction: number) {
    const next = [...choices];
    [next[index], next[index + direction]] = [next[index + direction], next[index]];
    setChoices(next);
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setNotice('');
    void write.submit<SignInSettings>(endpoint, { expectedRevision: revision, ...(heading.trim() && { heading }),
      choices: choices.map(({ provider, label, helpText }) => ({ provider, label, ...(helpText?.trim() && { helpText }) })),
    }, saved => {
      setRevision(saved.revision);
      setNotice('Sign-in options saved.');
    }, 'PUT');
  }

  async function review() {
    const response = await fetch(endpoint).catch(() => undefined);
    if (!response?.ok) { setNotice('The current sign-in settings could not be loaded.'); return; }
    const current: SignInSettings = await response.json();
    setRevision(current.revision);
    setNotice('Current revision loaded. Your edits are still here.');
    write.clearFailure();
  }

  return <div className="organization-panels sign-in-settings">
    <form className="sign-in-settings-form" onSubmit={save}>
      <section className="organization-panel">
        <label className="organization-field">Sign-in heading
          <input value={heading} onChange={({ target }) => setHeading(target.value)} maxLength={80} placeholder="Sign in" />
        </label>
      </section>
      {choices.map(({ provider, label, helpText }, index) => {
        const option = defaults.find(choice => choice.provider === provider);
        return <section className="organization-panel" key={provider}>
        <div className="sign-in-option-header"><h2>{option?.name ?? provider}</h2>
          <span className="sign-in-option-state">{option?.state ?? 'Available'}</span></div>
        <label className="organization-field">Button label
          <input required value={label} maxLength={80} onChange={({ target }) =>
            setChoices(choices.map(option => option.provider === provider ? { ...option, label: target.value } : option))} />
        </label>
        <label className="organization-field">Help text
          <input value={helpText ?? ''} maxLength={240} onChange={({ target }) =>
            setChoices(choices.map(option => option.provider === provider ? { ...option, helpText: target.value } : option))} />
        </label>
        {option?.editPath && <div className="brand-actions sign-in-connection-actions">
          <a className="secondary-action editorial-button" href={option.editPath}>Edit connection</a>
          {option.testPath && <a className="secondary-action editorial-button" href={option.testPath}>Test sign-in</a>}
          {option.verifyPath && <a href={option.verifyPath}>Enable verified connection</a>}
          {option.disablePath && <a href={option.disablePath}>Disable</a>}
        </div>}
        <div className="brand-actions">
          {index > 0 && <button type="button" className="secondary-action" onClick={() => move(index, -1)}>Move up</button>}
          {index < choices.length - 1 && <button type="button" className="secondary-action" onClick={() => move(index, 1)}>Move down</button>}
        </div>
      </section>; })}
      {notice && <p role="status">{notice}</p>}
      {write.error && <p role="alert">{write.error}</p>}
      {write.failureStatus === 409 && <button type="button" className="secondary-action" onClick={() => void review()}>Review current settings</button>}
      <div><button type="submit" className="primary-action editorial-button" disabled={write.busy || write.failureStatus === 409}>Save sign-in options</button></div>
    </form>
    <aside className="organization-panel"><h2>Sign-in preview</h2><strong>{heading.trim() || 'Sign in'}</strong>
      {available.map(({ provider, label, helpText }, index) => <div className="presentation-preview" key={provider}>
        <span className={`editorial-button ${index ? 'secondary-action' : 'primary-action'}`}>{label} <span aria-hidden="true">→</span></span>
        {helpText && <p>{helpText}</p>}
      </div>)}
    </aside>
  </div>;
}
