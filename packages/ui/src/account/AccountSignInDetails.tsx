import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { expandPath } from '../../../../apps/web/src/paths.ts';
import type { CredentialKind, SignInDetails } from '../../../access/src/account-provider.ts';
import { useBrowserOperation } from './useBrowserOperation.ts';
import { PasswordChangeFields, ProfileEditAction } from './PasswordChangeFields.tsx';
import './account-sign-in-details.css';

type Challenge = { id: string; kind: 'email'; expiresAt: string; resendAfter: string };
type Receipt = { kind: CredentialKind; savedAt: string };
type Props = {
  initial: SignInDetails | null; initialEditor?: CredentialKind; verificationFailed: boolean; csrf: string; viewEndpoint: string;
  verifyEndpoint: string; beginEndpoint: string; confirmEndpoint: string;
  product?: string; accountName?: string; overviewPath?: string; recoveryPath: string; passwordRecoveryPath: string;
};
const savedLabels = { username: 'Username updated.', email: 'Email updated.', password: 'Password updated.' };
const savedInstructions = { username: 'Use your new username the next time you sign in.',
  email: 'Use your verified address the next time you sign in.', password: 'Use your new password the next time you sign in.' };
const editHeadings = { username: 'Change username', email: 'Change email', password: 'Change password' };

export function AccountSignInDetails({ initial, initialEditor, verificationFailed, csrf, viewEndpoint, verifyEndpoint, beginEndpoint, confirmEndpoint,
  product = 'TreeSeed', accountName = 'publishing account', overviewPath, recoveryPath, passwordRecoveryPath }: Props) {
  const [details, setDetails] = useState(initial);
  const [kind, setKind] = useState(initialEditor);
  const [proposed, setProposed] = useState(initialEditor === 'username' ? initial?.username ?? '' : '');
  const [challenge, setChallenge] = useState<Challenge>();
  const [saved, setSaved] = useState<Receipt>();
  const [mismatch, setMismatch] = useState(false);
  const [passwordForm, resetPasswordForm] = useState(0);
  const [failedProof, setFailedProof] = useState(verificationFailed);
  const [loading, setLoading] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const writeKey = useRef<string>(undefined);
  const beginIntent = useRef<{ value: string; key: string }>(undefined);
  const attemptedWrite = useRef(false);
  const { submit, busy, error, failureDetails, retryAfter, failureStatus, clearFailure } = useBrowserOperation(csrf);
  const failure = failureDetails?.accountSignInChangeReason;
  const [needsFreshSignIn, requireFreshSignIn] = useState(false);
  const uncertain = failure === 'outcome_unconfirmed' || (attemptedWrite.current && Boolean(error) && !failureStatus);
  const expired = failure === 'code_expired';
  const inactive = busy || loading;
  const needsVerification = Boolean(kind && kind !== 'username' &&
    ((!challenge && details?.reauthenticationRequired) || needsFreshSignIn || failure === 'reauthentication_required'));
  const title = !details ? 'Sign-in details unavailable' : uncertain && kind ? `Couldn’t confirm the ${kind} change`
    : needsVerification ? 'Verify your sign-in' : challenge ? 'Verify your new email' : kind ? editHeadings[kind] : 'Sign-in details';

  useEffect(() => { heading.current?.focus(); }, [title]);
  useEffect(() => { if (failure === 'reauthentication_required') requireFreshSignIn(true); }, [failure]);

  async function refresh() {
    setLoading(true);
    try {
      const response = await fetch(viewEndpoint, { cache: 'no-store' });
      setDetails(response.ok ? await response.json() as SignInDetails : null);
    } catch { setDetails(null); }
    finally { setLoading(false); }
  }

  function open(next?: CredentialKind) {
    clearFailure();
    setMismatch(false);
    setKind(next);
    setProposed(next === 'username' ? details?.username ?? '' : '');
    setChallenge(undefined);
    setSaved(undefined);
    setFailedProof(false);
    requireFreshSignIn(false);
    writeKey.current = undefined;
    beginIntent.current = undefined;
    attemptedWrite.current = false;
    const url = new URL(window.location.href);
    url.searchParams.delete('edit');
    url.searchParams.delete('verification');
    window.history.replaceState(null, '', url.pathname + url.search);
  }

  function done(value: Receipt) { open(); setSaved(value); void refresh(); }

  function requestCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    attemptedWrite.current = false;
    const email = proposed.trim().toLowerCase();
    if (beginIntent.current?.value !== email || failureStatus) beginIntent.current = { value: email, key: crypto.randomUUID() };
    void submit<Challenge>(beginEndpoint, { kind: 'email', email }, value => {
      setProposed(email);
      setChallenge(value);
      beginIntent.current = undefined;
      writeKey.current = undefined;
    }, 'POST', beginIntent.current.key);
  }

  function confirmEmail(event: FormEvent<HTMLFormElement>, current: Challenge) {
    event.preventDefault();
    attemptedWrite.current = true;
    writeKey.current ??= crypto.randomUUID();
    void submit<Receipt>(expandPath(confirmEndpoint, { changeId: current.id }), { kind: 'email', code: new FormData(event.currentTarget).get('code') },
      done, 'POST', writeKey.current);
  }

  function saveDirect(event: FormEvent<HTMLFormElement>, target: 'username' | 'password') {
    event.preventDefault();
    setMismatch(false);
    const fields = new FormData(event.currentTarget);
    const password = fields.get('newPassword');
    if (target === 'password' && password !== fields.get('passwordConfirmation')) { setMismatch(true); return; }
    attemptedWrite.current = true;
    writeKey.current ??= crypto.randomUUID();
    const input = target === 'username' ? { kind: target, username: proposed.trim().toLowerCase() } : { kind: target, newPassword: password };
    if (target === 'password') resetPasswordForm(version => version + 1);
    void submit<Receipt>(viewEndpoint, input, done, 'PATCH', writeKey.current);
  }

  function beginVerification() {
    if (!kind || kind === 'username') return;
    setFailedProof(false);
    attemptedWrite.current = false;
    void submit<{ nextPath: string }>(verifyEndpoint, { kind }, value => window.location.assign(value.nextPath));
  }

  const action = (label: string, secondary = 'Cancel', onSecondary = () => open()) => <div className="profile-actions">
    <button className="editorial-button primary-action" type="submit" disabled={inactive}>{label}</button>
    <ProfileEditAction disabled={inactive} onClick={onSecondary}>{secondary}</ProfileEditAction>
  </div>;
  const alert = (message: string) => message && <p className="profile-alert warning" role="alert">{message}
    {retryAfter > 0 && ` Try again in ${retryAfter} seconds.`}</p>;
  const accessHelp = <a className="method-help" href={recoveryPath}>Get help with account access</a>;
  let content: ReactNode;
  if (!details) {
    content = <><p>{product} couldn’t reach your sign-in provider. Try again in a moment.</p><div className="profile-actions">
      <button className="editorial-button primary-action" disabled={inactive} onClick={() => void refresh()}>Try again</button>{accessHelp}</div></>;
  } else if (uncertain && kind) {
    content = kind === 'password' ? <><p>Your request may have reached the sign-in provider. You can keep using this {product} session. If you need to sign in again and your new password doesn’t work, use password recovery.</p>
      <a className="method-help" href={passwordRecoveryPath}>Recover access</a></> : <><p>Your request may have reached the sign-in provider. Reopen sign-in details to check the current value.</p>
      <ProfileEditAction onClick={() => { open(); void refresh(); }}>Check sign-in details</ProfileEditAction></>;
  } else if (needsVerification) {
    content = <><p>Sign in again to continue changing your {kind}. We’ll bring you back to this form.</p>
      {alert(failedProof ? `We couldn’t verify this sign-in. Try again with your ${accountName}.` : failure !== 'reauthentication_required' ? error : '')}
      <form onSubmit={event => { event.preventDefault(); beginVerification(); }}>{action('Verify sign-in')}</form></>;
  } else if (!kind) {
    content = <><p>Manage how you sign in with your {accountName}.</p><dl className="profile-values">
      <div><dt>Username</dt><dd className="profile-value">{details.username}</dd><ProfileEditAction onClick={() => open('username')}>Change username</ProfileEditAction></div>
      <div><dt>Email address</dt><dd className="profile-value">{details.email ?? 'No email address'}{details.emailVerified && <> <span className="method-state">Verified</span></>}</dd>
        <ProfileEditAction onClick={() => open('email')}>Change email</ProfileEditAction></div>
      <div><dt>Password</dt><dd>Use a new password the next time you sign in.</dd><ProfileEditAction onClick={() => open('password')}>Change password</ProfileEditAction></div>
    </dl></>;
  } else if (challenge) {
    const editAddress = () => { clearFailure(); setChallenge(undefined); beginIntent.current = undefined; writeKey.current = undefined; };
    content = <><p>Enter the eight-digit code sent to <strong>{proposed}</strong>.</p>{alert(error)}
      {failure === 'provider_profile_changed' ? <button className="editorial-button primary-action" onClick={() => { open(); void refresh(); }}>Reopen sign-in details</button>
        : <form key={`${challenge.id}:${expired}`} onSubmit={event => expired ? requestCode(event) : confirmEmail(event, challenge)}>
          <label>Verification code<input required disabled={expired || inactive} name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{8}" maxLength={8} /></label>
          {action(expired ? 'Send new code' : 'Verify and save', 'Edit address', editAddress)}
        </form>}
      {!expired && failure !== 'provider_profile_changed' && <><p className="profile-note">The code expires in 10 minutes.</p>
        <form onSubmit={requestCode}><button className="method-help profile-link" type="submit" disabled={inactive}>Resend code</button></form></>}
    </>;
  } else if (kind === 'password') {
    content = <>{alert(error)}<form key={passwordForm} onChange={() => { if (mismatch) setMismatch(false); }} onSubmit={event => saveDirect(event, 'password')}>
      <PasswordChangeFields accountNames={[details.username, details.email ?? '']} mismatch={mismatch} />{action('Save password')}
    </form></>;
  } else {
    content = <><p>{kind === 'username' ? 'Use this username the next time you sign in.' : 'Enter your new address. We’ll send a verification code there.'}</p>
      {alert(error)}<form onSubmit={event => kind === 'email' ? requestCode(event) : saveDirect(event, 'username')}>
        <label>{kind === 'username' ? 'New username' : 'New email address'}<input required maxLength={255}
          minLength={kind === 'username' ? 3 : undefined} type={kind === 'email' ? 'email' : 'text'} autoComplete={kind === 'email' ? 'email' : 'username'}
          value={proposed} onChange={event => { setProposed(event.currentTarget.value); writeKey.current = undefined; }} /></label>
        {action(kind === 'username' ? 'Save username' : 'Send verification code')}
      </form></>;
  }

  return <>
    {overviewPath && <a className="method-help profile-back" href={overviewPath}>← Account overview</a>}
    <section className="account-panel profile-main" aria-labelledby="profile-heading" aria-busy={inactive || undefined}>
      <h2 id="profile-heading" tabIndex={-1} ref={heading}>{title}</h2>
      {saved && <div className="profile-success" role="status"><strong>{savedLabels[saved.kind]}</strong> {savedInstructions[saved.kind]}</div>}
      {content}
    </section>
  </>;
}
