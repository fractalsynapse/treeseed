import { useEffect, useRef, useState, type ReactNode } from 'react';

export function PasswordChangeFields({ accountNames, mismatch }: { accountNames: string[]; mismatch: boolean }) {
  const [visible, setVisible] = useState(false);
  const [score, setScore] = useState<number>();
  const [entered, setEntered] = useState(false);
  const sequence = useRef(0);
  const timer = useRef<number>(undefined);
  useEffect(() => () => { sequence.current++; window.clearTimeout(timer.current); }, []);

  function measure(password: string) {
    const request = ++sequence.current;
    window.clearTimeout(timer.current);
    setEntered(Boolean(password));
    if (!password) { setScore(undefined); return; }
    timer.current = window.setTimeout(async () => {
      const estimator = await import('./password-strength.ts').catch(() => null);
      if (request === sequence.current) setScore(estimator?.passwordStrength(password, accountNames));
    }, 100);
  }

  const estimate = score === undefined ? undefined : score <= 1 ? 'Weak' : score === 2 ? 'Fair' : 'Strong';
  const segments = score === undefined ? 0 : score <= 1 ? 1 : score;
  return <>
    <div className="profile-password-row">
      <label>New password<input required maxLength={256} type={visible ? 'text' : 'password'} name="newPassword"
        autoComplete="new-password" aria-describedby="password-strength" onChange={event => measure(event.currentTarget.value)} /></label>
      <button className="method-help profile-link" type="button" aria-pressed={visible} onClick={() => setVisible(!visible)}>
        {visible ? 'Hide password' : 'Show password'}</button>
    </div>
    <div id="password-strength" className="profile-strength">
      <p><strong>Password strength</strong><span aria-live="polite">{estimate ?? (entered ? 'Checking strength' : 'Enter a password')}</span></p>
      <div className={`profile-meter ${estimate?.toLowerCase() ?? ''}`} aria-hidden="true">
        {[1, 2, 3, 4].map(index => <span key={index} className={index <= segments ? 'filled' : undefined} />)}
      </div>
      {!entered && <p className="profile-strength-hint">A long, unique password or passphrase is harder to guess.</p>}
    </div>
    <label>Confirm new password<input required maxLength={256} type="password" name="passwordConfirmation" autoComplete="new-password"
      aria-invalid={mismatch || undefined} aria-describedby={mismatch ? 'password-mismatch' : undefined} /></label>
    {mismatch && <p className="profile-alert profile-field-error" id="password-mismatch" role="alert">The passwords don’t match.</p>}
  </>;
}

export function ProfileEditAction({ children, onClick, disabled }: { children: ReactNode; onClick: () => void; disabled?: boolean }) {
  return <button type="button" className="method-help profile-link" onClick={onClick} disabled={disabled}>{children}</button>;
}
