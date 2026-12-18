import { useState } from 'react';

export function CopyCitation({ citation, includeSection = false, buttonClass }: { citation: string; includeSection?: boolean; buttonClass?: string }) {
  return <CopyText text={citation} label="Copy citation" confirmation="Citation copied." className="copy-citation" includeSection={includeSection} buttonClass={buttonClass} />;
}

export function CopyText({ text, label, confirmation, className, includeSection, resolveLocalPath, buttonClass }: {
  text: string; label: string; confirmation: string; className?: string; includeSection?: boolean;
  resolveLocalPath?: boolean; buttonClass?: string;
}) {
  const [status, setStatus] = useState('');
  return <div className={className}>
    <button type="button" className={buttonClass} onClick={async () => {
      const value = includeSection || resolveLocalPath
        ? new URL(text + (includeSection ? window.location.hash : ''), window.location.origin).href : text;
      try {
        await navigator.clipboard.writeText(value);
        setStatus(confirmation);
      } catch { setStatus(value); }
    }}>{label}</button>
    <span role="status">{status}</span>
  </div>;
}
