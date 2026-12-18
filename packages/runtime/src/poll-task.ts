export function pollTask(run: () => Promise<unknown>, onError: () => void, intervalMs = 1000) {
  let active: Promise<unknown> | undefined;
  const interval = setInterval(() => {
    if (!active) active = run().catch(onError).finally(() => { active = undefined; });
  }, intervalMs);
  return async () => { clearInterval(interval); await active; };
}
