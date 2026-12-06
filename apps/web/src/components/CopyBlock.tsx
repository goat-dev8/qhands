import { useState } from 'react';
import { Btn } from './ui';

/** A command or value the reader can copy with one click (the clipboard write is the real action; if it is blocked the text stays selectable). */
export function CopyBlock({ text, label }: { text: string; label?: string }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const copy = async () => { try { await navigator.clipboard.writeText(text); setState('copied'); } catch { setState('failed'); } setTimeout(() => setState('idle'), 2500); };
  return (
    <div className="rounded-xl border border-line bg-paper">
      <div className="flex items-center justify-between gap-2 border-b border-line px-3 py-1.5 text-[12.5px] text-muted"><span>{label ?? 'shell'}</span>
        <Btn tone="quiet" className="!min-h-8 !px-3 !py-0.5 !text-[13px]" onClick={() => void copy()} aria-label={`Copy: ${label ?? 'command'}`}>{state === 'copied' ? 'Copied' : state === 'failed' ? 'Select and copy' : 'Copy'}</Btn></div>
      <pre className="hash overflow-x-auto whitespace-pre p-3 text-[12.5px] leading-relaxed">{text}</pre>
    </div>
  );
}
