import { Fragment, useState, type FormEvent } from 'react';
import { useBrowserOperation } from '../account/useBrowserOperation.ts';
import { NamedPicker, type NamedOption } from './NamedPicker.tsx';
import { CopyText } from '../public/CopyCitation.tsx';
import { formatArchiveTime } from '../exports/archive-time.ts';

type Choice = { value: string; label: string; path?: string };
type Field = { name: string; label: string; kind?: 'text' | 'email' | 'textarea' | 'select' | 'checkboxes' | 'lookup';
  endpoint?: string; placeholder?: string; rows?: number; maxLength?: number; appearance?: 'select';
  choices?: Choice[]; choiceLinkLabel?: string; scopedChoices?: { field: string; byValue: Record<string, Choice[]> };
  required?: boolean; initial?: string };
type Action = { label: string; accessibleLabel?: string; input?: Record<string, string | number | boolean> };
type CommandResult = { id?: string; nextPath?: string; path?: string; expiresAt?: string; recipientDisplayName?: string;
  organizationName?: string | null; class?: string; state?: string };

export function RecordCommand({ endpoint, csrf, input, next, nextRecordParam, nextStateParam, followResultPath, linkReceipt, fields = [], actions, method, cancel, editorial }: {
  endpoint: string; csrf: string; input?: Record<string, string | number | boolean>; next?: string;
  followResultPath?: boolean; nextRecordParam?: string; nextStateParam?: string;
  linkReceipt?: { title: string; linkLabel: string; copyLabel: string; copied: string; doneLabel: string; message?: string; recipientField?: string;
    defaultRecipient: string; classification?: { label: string; names: Record<string, string> }; pendingLabel?: string };
  fields?: Field[]; actions: Action[]; method?: string; cancel?: { label: string; path: string }; editorial?: boolean;
}) {
  const { submit, busy, error } = useBrowserOperation(csrf);
  const [receipt, setReceipt] = useState<(CommandResult & { path: string; recipient?: string })>();
  const [selectedOptions, setSelectedOptions] = useState<Record<string, NamedOption | undefined>>({});
  const [selectValues, setSelectValues] = useState<Record<string, string>>({});
  const scopeValue = (field: Field) => field.scopedChoices ? (selectValues[field.scopedChoices.field] ?? '') : '';
  const choicesFor = (field: Field) => field.scopedChoices ? field.scopedChoices.byValue[scopeValue(field)] ?? [] : field.choices ?? [];
  function selectedChoicePath(field: Field) {
    const value = selectValues[field.name] ?? field.initial ?? field.choices?.[0]?.value;
    return field.choices?.find(choice => choice.value === value)?.path;
  }
  const missingSelection = fields.some((field) => field.kind === 'lookup' && (field.required ?? true) && !selectedOptions[field.name]);
  function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (missingSelection) return;
    const form = new FormData(event.currentTarget);
    const selected = (event.nativeEvent as SubmitEvent).submitter;
    const action = actions[Number(selected?.getAttribute('value') ?? 0)];
    const values = Object.fromEntries(fields.flatMap<[string, string | string[]]>((field) => {
      if (field.kind === 'checkboxes') return [[field.name, form.getAll(field.name).filter((value) => typeof value === 'string')]];
      const value = form.get(field.name);
      return typeof value === 'string' && value.trim() ? [[field.name, value]] : [];
    }));
    void submit<CommandResult>(endpoint, { ...input, ...values, ...action.input }, (result) => {
      if (linkReceipt && result.path) {
        const recipient = linkReceipt.recipientField && values[linkReceipt.recipientField];
        setReceipt({ ...result, path: new URL(result.path, window.location.origin).href,
          recipient: typeof recipient === 'string' ? recipient.trim().toLowerCase() : undefined });
        return;
      }
      const destination = next ?? result.nextPath ?? (followResultPath ? result.path : undefined) ?? window.location.href;
      if (!nextRecordParam && !nextStateParam) return window.location.assign(destination);
      const location = new URL(destination, window.location.origin);
      if (nextRecordParam && result.id) location.searchParams.set(nextRecordParam, result.id);
      if (nextStateParam && result.state) location.searchParams.set(nextStateParam, result.state);
      window.location.assign(location);
    }, method);
  }

  if (linkReceipt && receipt) return <section className="record-command command-receipt">
    <div className="command-receipt-banner">
      <div><h2 role="status">{linkReceipt.title}</h2>{linkReceipt.message &&
        <p>{`Share the invitation link with ${receipt.recipientDisplayName ?? 'the recipient'}. ${linkReceipt.message}`}</p>}</div>
      {next && <a href={next} className="secondary-action editorial-button">{linkReceipt.doneLabel} <span aria-hidden="true">→</span></a>}
    </div>
    <div className="command-receipt-details">
      <header><h2>{receipt.recipientDisplayName ?? receipt.organizationName ?? linkReceipt.defaultRecipient}</h2>
        {receipt.state === 'pending' && <span className="invitation-state pending">{linkReceipt.pendingLabel ?? 'Pending acceptance'}</span>}
      </header>
      <dl className="record-facts">
        {receipt.recipient && <div><dt>Recipient</dt><dd>{receipt.recipient}</dd></div>}
        {receipt.class && linkReceipt.classification && <div><dt>{linkReceipt.classification.label}</dt><dd>{linkReceipt.classification.names[receipt.class]} · {receipt.organizationName ? 'Organization' : 'Individual'}</dd></div>}
        {receipt.expiresAt && <div><dt>Expires</dt><dd><time dateTime={receipt.expiresAt}>{formatArchiveTime(receipt.expiresAt)}</time></dd></div>}
      </dl>
      <div className="command-actions">
        <CopyText text={receipt.path} label={linkReceipt.copyLabel} confirmation={linkReceipt.copied} buttonClass="primary-action editorial-button" />
        <a href={receipt.path}>{linkReceipt.linkLabel}</a>
      </div>
    </div>
  </section>;

  return <form className="record-command" onSubmit={send} data-csrf={csrf}>
    {fields.map((field) => field.kind === 'lookup' && field.endpoint ? <NamedPicker key={field.name}
      name={field.name} label={field.label} endpoint={field.endpoint} placeholder={field.placeholder ?? 'Choose a person'}
      allowClear={field.required === false} appearance={field.appearance}
      onSelect={(selected) => setSelectedOptions((current) => ({ ...current, [field.name]: selected }))} /> : field.kind === 'checkboxes' ? <fieldset key={`${field.name}:${scopeValue(field)}`}><legend>{field.label}</legend>
      {choicesFor(field).map((choice) => <label className="check-option" key={choice.value}><input type="checkbox" name={field.name} value={choice.value} />{choice.label}</label>)}
      {field.scopedChoices && choicesFor(field).length === 0 && <p>No permissions are available in this scope.</p>}</fieldset>
      : <Fragment key={field.name}><label>{field.label}{field.kind === 'textarea'
      ? <textarea name={field.name} required={field.required ?? true} rows={field.rows ?? 3} maxLength={field.maxLength ?? 2000} />
      : field.kind === 'select' ? <select name={field.name} required={field.required ?? true}
        defaultValue={field.initial}
        onChange={(event) => setSelectValues({ ...selectValues, [field.name]: event.currentTarget.value })}>
        {field.choices?.map((choice) => <option value={choice.value} key={choice.value}>{choice.label}</option>)}</select>
      : <input name={field.name} type={field.kind ?? 'text'} defaultValue={field.initial} maxLength={field.maxLength ?? 254} required={field.required ?? true} />}</label>
      {field.choiceLinkLabel && selectedChoicePath(field) &&
        <a href={selectedChoicePath(field)} target="_blank" rel="noopener">{field.choiceLinkLabel}</a>}</Fragment>)}
    {error && <p role="alert">{error}</p>}
    <div className="command-actions">{actions.map(({ label, accessibleLabel }, index) => <button className={`${index === 0 ? 'primary-action' : 'secondary-action'}${editorial ? ' editorial-button' : ''}`}
      value={index} type="submit" key={label} aria-label={accessibleLabel} disabled={busy || missingSelection}>{label}</button>)}
      {cancel && <a className="command-cancel" href={cancel.path}>{cancel.label}</a>}
    </div>
  </form>;
}
