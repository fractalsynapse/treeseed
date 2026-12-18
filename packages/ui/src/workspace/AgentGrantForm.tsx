import { useEffect, useState, type FormEvent } from 'react';
import { useBrowserOperation } from '../account/useBrowserOperation.ts';
import { NamedPicker, type NamedOption } from './NamedPicker.tsx';
import { formatArchiveTime } from '../exports/archive-time.ts';

function localTimeZone() {
  const format = new Intl.DateTimeFormat('en-US', { timeZoneName: 'longGeneric' });
  return { name: format.formatToParts(new Date()).find(({ type }) => type === 'timeZoneName')?.value ?? '',
    eastern: format.resolvedOptions().timeZone === 'America/New_York' };
}

export function AgentGrantForm({ endpoint, documentsEndpoint, path, csrf, capabilities, teams, target, unavailableTarget, sponsor,
  permissionOptions, defaultPermission, quickPermissions, handoffPermissions, handoffNote }: {
  permissionOptions: { id: string; label: string }[]; defaultPermission: string; quickPermissions: string[]; handoffPermissions: string[]; handoffNote: string;
  endpoint: string; path: string; csrf: string; capabilities: string[];
  documentsEndpoint?: string; teams: { id: string; name: string }[]; target?: NamedOption; unavailableTarget: boolean; sponsor: string;
}) {
  const { submit, busy, error } = useBrowserOperation(csrf);
  const [agentId, setAgentId] = useState('');
  const [scope, setScope] = useState<'records' | 'team'>('records');
  const [targets, setTargets] = useState<NamedOption[]>(target ? [target] : []);
  const [team, setTeam] = useState('');
  const [permissions, setPermissions] = useState([defaultPermission]);
  const [expires, setExpires] = useState('');
  const [expiryError, setExpiryError] = useState('');
  const [zone, setZone] = useState({ name: '', eastern: false });
  useEffect(() => { setZone(localTimeZone()); }, []);
  const handoff = Boolean(target || unavailableTarget);
  const options = permissionOptions.filter(({ id }) => capabilities.includes(id));
  const primaryScopes = handoff ? handoffPermissions : quickPermissions;
  const permissionOption = ({ id, label }: (typeof options)[number]) => <label className="check-option" key={id}>
    <input type="checkbox" checked={permissions.includes(id)} onChange={(event) => setPermissions(event.target.checked
      ? [...permissions, id] : permissions.filter((item) => item !== id))} />{label}
  </label>;
  const recordIds = targets.map(({ id }) => id);
  const teamName = teams.find(({ id }) => id === team)?.name;
  const expiry = new Date(expires);
  const expiryLabel = Number.isFinite(expiry.getTime())
    ? zone.eastern ? formatArchiveTime(expiry.toISOString())
      : new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'short' }).format(expiry)
    : 'Choose an expiry';
  const access = scope === 'team' ? teamName ?? 'Choose a working group' : targets.map(({ label }) => label).join(' · ') || 'Choose documents';
  const selectedPermissions = options.filter(({ id }) => permissions.includes(id)).map(({ label }) => label).join(' · ');
  const hasScope = scope === 'team' ? Boolean(teamName) : recordIds.length > 0;
  const readOnly = permissions.length === 1 && permissions[0] === defaultPermission;
  const expiryPreview = zone.eastern ? expiryLabel.replace(/, \d{4}(?= at)/, '') : expiryLabel;
  const reviewText = readOnly && hasScope && Number.isFinite(expiry.getTime())
    ? `This grant lets the agent read ${scope === 'team' ? `documents you can delegate within ${teamName}` : access} until ${expiryPreview}.`
    : `${selectedPermissions || 'Choose permissions'} · ${access} · ${expiryLabel}`;
  const validAgent = /^[A-Za-z0-9_-]{1,128}$/.test(agentId.trim());

  function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!validAgent) return;
    if (!Number.isFinite(expiry.getTime()) || expiry <= new Date()) return setExpiryError('Choose a future grant expiry.');
    setExpiryError('');
    void submit<{ id: string }>(endpoint, { agentId: agentId.trim(), scopes: permissions, expiresAt: expiry.toISOString(),
      ...(scope === 'records' ? { targetIds: recordIds } : { teamId: team }) }, (grant) => {
      const next = new URLSearchParams({ grant: grant.id });
      if (handoff) next.set('view', 'handoff');
      window.location.assign(`${path}?${next}`);
    });
  }

  return <form className={`record-command agent-grant-form ${handoff ? 'grant-handoff-form' : 'grant-quick-form'}`} onSubmit={send}>
    <div className="grant-fields">
      <header><h2 id="new-agent-grant">New grant</h2>
        {!handoff && <p className="grant-intro">Give the agent access to the work you want it to do.</p>}</header>
      <div className="grant-identity">
        <label>Agent ID<input required maxLength={128} spellCheck={false} autoCapitalize="none" value={agentId}
          onChange={(event) => setAgentId(event.target.value)} /></label>
        <label>Expires<input type="datetime-local" aria-label="Expires in your local time" required value={expires}
          onChange={(event) => setExpires(event.target.value)} />{zone.name && <span className="grant-time-zone">{zone.name}</span>}</label>
      </div>
      {!handoff && <fieldset><legend>Scope</legend>
        <div className="grant-option-row">
          <label className="check-option"><input type="radio" name="scope" checked={scope === 'records'} onChange={() => setScope('records')} />Specific records</label>
          {teams.length > 0 && <label className="check-option"><input type="radio" name="scope" checked={scope === 'team'} onChange={() => setScope('team')} />Working group</label>}
        </div>
      </fieldset>}
      {scope === 'records' ? <div>
        {unavailableTarget && !targets.length && <p>The requested document is unavailable.</p>}
        {documentsEndpoint && targets.length < 100 && <NamedPicker name="record" label="Record" endpoint={documentsEndpoint} placeholder="Choose a document"
          resetOnSelect onSelect={(option) => {
            if (option) setTargets((current) => current.some(({ id }) => id === option.id) ? current : [...current, option]);
          }} />}
        {targets.length > 0 && <ul className="grant-records" aria-label="Selected documents">{targets.map(({ id, label, path: recordPath }) => <li key={id}>
          {recordPath ? <a href={recordPath} target="_blank" rel="noreferrer">{label}</a> : label}
          <button type="button" aria-label={`Remove ${label}`} onClick={() => setTargets((current) => current.filter((record) => record.id !== id))}>Remove</button>
        </li>)}</ul>}
      </div> : <label>Working group<select required value={team} onChange={(event) => setTeam(event.target.value)}>
        <option value="">Choose a working group</option>{teams.map((option) => <option value={option.id} key={option.id}>{option.name}</option>)}</select></label>}
      <fieldset className="grant-scope-permissions"><legend>{handoff ? 'Permissions for this record' : 'Permissions'}</legend>
        <div className={handoff ? 'grant-option-list' : 'grant-option-row'}>{options.filter(({ id }) => primaryScopes.includes(id)).map(permissionOption)}</div>
        {options.some(({ id }) => !primaryScopes.includes(id)) && <details><summary>More permissions</summary>
          {options.filter(({ id }) => !primaryScopes.includes(id)).map(permissionOption)}
        </details>}
      </fieldset>
      {handoff ? <p className="grant-intro">You’re sponsoring this grant as {sponsor}.</p>
        : <section className="grant-summary" aria-label="Review access"><p>{reviewText}</p></section>}
      {agentId && !validAgent && <p role="status">An agent ID can contain letters, numbers, underscores or hyphens.</p>}
      {(error || expiryError) && <p role="alert">{error || expiryError}</p>}
      <div className="grant-actions">
        <button className="primary-action editorial-button" type="submit" disabled={busy || !validAgent || !permissions.length || (scope === 'records' ? !recordIds.length : !team)}>Create grant</button>
        <a className="grant-cancel" href={path}>Cancel</a>
      </div>
    </div>
    {handoff && <section className="grant-review" aria-label="Review access"><h2>Review access</h2><dl className="record-facts">
      <div><dt>Agent</dt><dd>{agentId.trim() || 'Enter the agent ID'}</dd></div><div><dt>Sponsor</dt><dd>{sponsor}</dd></div>
      <div><dt>Access</dt><dd>{targets.length === 1 && targets[0].path ? <a href={targets[0].path}>{access}</a> : access}</dd></div>
      <div><dt>Expires</dt><dd>{expires ? <time dateTime={expires}>{expiryLabel}</time> : expiryLabel}</dd></div>
    </dl><p className="grant-handoff">{handoffNote}</p></section>}
  </form>;
}
