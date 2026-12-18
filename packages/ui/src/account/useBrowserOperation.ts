import { useRef, useState } from 'react';

export function useBrowserOperation(csrf: string) {
  const keys = useRef(new Map<string, string>());
  const inFlight = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [failureStatus, setFailureStatus] = useState<number>();
  const [failureDetails, setFailureDetails] = useState<Record<string, unknown>>();
  const [retryAfter, setRetryAfter] = useState(0);

  function clearFailure() {
    setError('');
    setFailureStatus(undefined);
    setFailureDetails(undefined);
    setRetryAfter(0);
  }

  async function submit<Result>(endpoint: string, values: object | undefined, consume: (value: Result) => void, method = 'POST', requestKey?: string, requestHeaders?: Record<string, string>) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    clearFailure();
    try {
      const file = values instanceof File ? values : undefined;
      const body = file ?? (values ? JSON.stringify(values) : undefined);
      const fingerprint = file && !requestKey ? Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()))).join(',') : body;
      const intent = requestKey ? undefined : JSON.stringify([method, endpoint, fingerprint ?? null]);
      const key = requestKey ?? (intent && keys.current.get(intent)) ?? crypto.randomUUID();
      if (intent) keys.current.set(intent, key);
      const response = await fetch(endpoint, {
        method, body, headers: { 'Content-Type': file ? 'image/png' : 'application/json', 'Idempotency-Key': key, 'X-CSRF-Token': csrf, ...requestHeaders },
      });
      const result = await response.json();
      if (!response.ok) {
        setFailureStatus(response.status);
        setFailureDetails(result.details);
        const retrySeconds = response.headers.get('Retry-After');
        if (retrySeconds && /^\d+$/.test(retrySeconds)) setRetryAfter(Number(retrySeconds));
        throw new Error(result.message ?? 'The change could not be saved.');
      }
      consume(result as Result);
      if (intent) keys.current.delete(intent);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'The change could not be saved. Try again.');
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return { submit, busy, error, failureStatus, failureDetails, retryAfter, clearFailure };
}
