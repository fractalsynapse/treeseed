import { useState } from 'react';
import { useBrowserOperation } from './useBrowserOperation.ts';

type Options = { issuer: string; clientId: string; credentialRef: string; credentialLabel: string }[];

export function IdentityConnectionSettings({ options, current, expectedRevision, endpoint, csrf, cancel }: {
  options: Options; current: { issuer: string; clientId: string }; expectedRevision: number; endpoint: string; csrf: string; cancel: string;
}) {
  const exact = options.findIndex((item) => item.issuer === current.issuer && item.clientId === current.clientId);
  const [selected, setSelected] = useState(Math.max(0, exact));
  const { submit, busy, error } = useBrowserOperation(csrf);
  const option = options[selected];
  if (!option) return <><p>No editable HTTPS broker configuration is provisioned for this deployment.</p>
    <a href={cancel}>Back to identity connections</a></>;
  const issuers = [...new Set(options.map(({ issuer }) => issuer))];
  return <form className="record-command" onSubmit={(event) => {
    event.preventDefault();
    const { issuer, clientId, credentialRef } = option;
    const destination = new URL(cancel, window.location.origin);
    destination.searchParams.set('saved', '1');
    void submit(endpoint, { issuer, clientId, credentialRef, expectedRevision }, () => window.location.assign(destination), 'PUT');
  }}>
    <label>Approved issuer <select name="issuer" value={option.issuer} onChange={(event) => {
      const issuer = event.target.value;
      setSelected(options.findIndex((item) => item.issuer === issuer));
    }}>
      {issuers.map((issuer) => <option key={issuer} value={issuer}>{issuer}</option>)}
    </select></label>
    <label>Client ID <input readOnly value={option.clientId} /></label>
    <label>Provisioned credential <select value={selected} onChange={(event) => setSelected(Number(event.target.value))}>
      {options.map((item, index) => item.issuer === option.issuer && <option key={index} value={index}>
        {item.credentialLabel}
      </option>)}
    </select></label>
    {error && <p role="alert">{error}</p>}
    <div className="command-actions">
      <button className="primary-action editorial-button" type="submit" disabled={busy}>Save configuration</button>
      <a className="command-cancel" href={cancel}>Cancel</a>
    </div>
  </form>;
}
