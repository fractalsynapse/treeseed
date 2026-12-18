import { useEffect } from 'react';
import { useBrowserOperation } from '../account/useBrowserOperation.ts';

export function BackupActions({ endpoint, csrf, root, pending, prominent = false, retry = false, label }: {
  endpoint: string; csrf: string; root: string; pending: boolean; prominent?: boolean; retry?: boolean; label: string;
}) {
  const { submit, error, busy } = useBrowserOperation(csrf);
  useEffect(() => {
    if (!pending) return;
    const timer = window.setTimeout(() => window.location.reload(), 1800);
    return () => window.clearTimeout(timer);
  }, [pending]);
  return <div>
    {error && <p role="alert">{error}</p>}
    <button type="button" className={prominent && !pending ? "primary-action editorial-button" : "secondary-action editorial-button"} disabled={busy || pending}
      onClick={() => submit<{ backupId: string }>(endpoint, {}, ({ backupId }) =>
        window.location.assign(root + '?' + new URLSearchParams({ backup: backupId, ...(retry && { retry: '1' }) })))}>
      {label}
    </button>
  </div>;
}
