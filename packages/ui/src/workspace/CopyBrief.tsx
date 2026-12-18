import { useId, useState } from 'react';

export function CopyBrief({ brief }: { brief: string }) {
  const field = useId();
  const [status, setStatus] = useState('');
  async function copy() {
    try {
      await navigator.clipboard.writeText(brief);
      setStatus('Brief copied.');
    } catch {
      setStatus('Select and copy the brief from the field.');
    }
  }
  return <div className="agent-brief">
    <h2><label htmlFor={field}>Brief for the agent</label></h2>
    <textarea id={field} readOnly value={brief} rows={7} />
    <p className="agent-brief-help">Paste the brief into the connected MCP client.</p>
    <div className="agent-brief-actions"><button type="button" className="primary-action grant-primary" onClick={() => void copy()}>Copy brief</button></div>
    {status && <p role="status">{status}</p>}
  </div>;
}
