import { useRef, useState, type MouseEvent } from 'react';

import type { SignInChoice } from '../../../access/src/sign-in-presentation.ts';

export function SignInChoices({ signInPath, resume, intent, endpoint, csrf, choices, compact }: {
  signInPath: string; resume?: string; intent?: { routeId: string; params: Record<string, string> }; endpoint: string;
  csrf: string; choices: SignInChoice[]; compact?: boolean;
}) {
  const key = useRef<string | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function continueTo(event: MouseEvent<HTMLAnchorElement>, provider: string) {
    if (!intent || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      key.current ??= crypto.randomUUID();
      const response = await fetch(endpoint, {
        method: 'POST', body: JSON.stringify(intent),
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf, 'Idempotency-Key': key.current },
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.message ?? 'The sign-in destination could not be saved.');
      window.location.assign(`${signInPath}?${new URLSearchParams({ provider, intent: result.id, ...(resume ? { continue: resume } : {}) })}`);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Try again to save the sign-in destination.');
      setBusy(false);
    }
  }

  return <>
    <div className={compact ? 'auth-options auth-options-compact' : 'auth-options'}>{choices.map(({ provider: id, label, helpText }, index) => <div className="auth-option" key={id}>
      <a className={`editorial-button ${index === 0 ? 'primary-action' : 'secondary-action'}`} href={`${signInPath}?${new URLSearchParams({ provider: id, ...(resume ? { continue: resume } : {}) })}`}
        onClick={(event) => void continueTo(event, id)} aria-disabled={busy} aria-describedby={!compact && helpText ? `sign-in-option-${id}` : undefined}>
        {label}<span aria-hidden="true">→</span>
      </a>
      {!compact && helpText && <p id={`sign-in-option-${id}`}>{helpText}</p>}
    </div>)}</div>
    {error && <p role="alert">{error}</p>}
  </>;
}
