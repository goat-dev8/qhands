import { useState } from 'react';
import { api, plain } from '../lib/api';
import { ImpostorLiveSchema, useImpostorEvidence } from '../lib/funnel';
import { Btn, Mono, Tag, TxLink } from './ui';

/** "Try to cheat it": no wallet. The look-alike worker tries to take a task meant for a resident of another country; the contract answers live. Nothing moves. */
export function CheatButton() {
  const [state, setState] = useState<{ ms: number; answer: string; account: string; refused: boolean; country: string } | { error: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const ev = useImpostorEvidence();
  const bad = ev.data?.txs.find(t => /LOOK-ALIKE/.test(t.label));
  const run = async () => {
    setBusy(true); setState(null); const t0 = Date.now();
    try { const r = await api('/funnel/impostor/live', ImpostorLiveSchema); setState({ ms: Date.now() - t0, answer: r.lookAlike.contractAnswer, account: r.lookAlike.account, refused: r.lookAlike.refused, country: r.country }); }
    catch (e) { setState({ error: plain(e) }); }
    setBusy(false);
  };
  return (
    <div className="flex h-full flex-col gap-3">
      <Btn tone="primary" onClick={() => void run()} busy={busy} data-testid="cheat-button">Try to cheat it</Btn>
      <p className="text-[14px] text-muted">A look-alike worker with the wrong country tries to take a {state && 'country' in state ? state.country : 'US'}-only task. The contract answers live. No wallet, about 5 seconds.</p>
      <div aria-live="polite" className="min-h-[3.5rem] text-[14.5px]">
        {state && 'error' in state && <p className="text-bad-text">Could not ask the node: {state.error}. Nothing was checked; this is not a pass.</p>}
        {state && 'answer' in state && <div data-testid="cheat-result" className="space-y-1.5">
          <p>{state.refused ? <Tag kind="fail">refused: {state.answer}</Tag> : <Tag kind="recorded">{state.answer}</Tag>} <span className="num text-muted">{(state.ms / 1000).toFixed(1)} s</span></p>
          <p className="text-muted">Zero moved. Answer read from <span className="hash">qhands_policy</span> by a dry run for account <Mono>{state.account.slice(0, 8)}…</Mono>.</p>
          {bad && <p>The same refusal on chain: <TxLink hash={bad.hash} label="rejected tx" /></p>}
        </div>}
      </div>
    </div>
  );
}
