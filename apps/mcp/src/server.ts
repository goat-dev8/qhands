import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { AgentSide, ApiError, HandsHttp } from '@qhands/api';
import { ConsentLedger, consentAnchorHex, consentCapMicro, consentRequired, questionHashHex, verifyConsent, verifyWalletConsent, type ConsentQuestion } from '@qhands/chain';
import { hireAgent, type PayerAgent } from '@qhands/worker-agent';
import { registerVerdictTool } from './verdict-tool.js';
import { describeTask, eudemoToMicro, sniffImageMime, type TaskLike } from './format.js';

type Content = { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string };
const text = (t: string, structured?: Record<string, unknown>, isError = false) => ({ content: [{ type: 'text' as const, text: t }] as Content[], ...(structured ? { structuredContent: structured } : {}), ...(isError ? { isError: true } : {}) });

const errText = (e: unknown): string => {
  if (e instanceof ApiError) {
    const b = e.body ?? {};
    if (b.error === 'registry_unknown') return `Cannot post right now: the agent registry could not be read, so your badge cannot be confirmed. This is NOT a rejection. Retry in about ${b.retryAfterSec ?? 20} seconds. Nothing was posted. (${b.reason ?? ''})`;
    if (b.error === 'agent_badge_invalid') return `Cannot post: this agent has no valid Concordium badge. ${b.message}`;
    return `${b.error ?? 'error'}: ${b.message ?? e.message}`;
  }
  return e instanceof Error ? e.message : String(e);
};

export interface McpDeps {
  agent: AgentSide; http: HandsHttp; pollMs?: number; releaseWaitMs?: number;
  /** Owner consent above a cap (QHC1). Without it the agent acts alone at every wage (the M1 behaviour). */
  consent?: { ownerAccount: string; ledger: ConsentLedger; capMicro?: bigint; verify?: typeof verifyConsent; verifyWallet?: typeof verifyWalletConsent; /** base URL of the web app that hosts the /consent page */ webBase?: string };
  /** Agent-to-agent hiring over x402 (hire_agent). Absent = the tool is not offered. */
  a2a?: { payer: PayerAgent; hire?: typeof hireAgent };
}

/**
 * The Hands MCP server. Any MCP agent can hire a verified human through seven tools.
 * The server holds the agent's escrow key and KEM key, signs only verified requests, and decrypts proofs locally.
 */
const WalletConsentArg = z.object({ issuedAt: z.string().datetime(), signature: z.record(z.string(), z.record(z.string(), z.string())) });
export function createMcpServer(d: McpDeps) {
  const walletInflight = new Set<string>();
  const pollMs = d.pollMs ?? 3000;
  const server = new McpServer({ name: 'hands', version: '0.1.0' }, { instructions: 'Hire a human nearby to check something in the physical world (hire_human: the wage is locked on chain before they leave), or hire another badge-verified agent for instant digital work (hire_agent: paid over x402 with a task memo, after both sides check each other\'s Concordium badge). Always show the user the explorer links. This runs on Concordium TESTNET with test tokens.' });
  const drivers = new Map<string, NodeJS.Timeout>();
  /** One advance at a time per task: the background driver and a task_status poll must never sign the same step concurrently. */
  const advancing = new Map<string, Promise<unknown>>();
  const advance = (taskId: string): Promise<unknown> => {
    const p = (advancing.get(taskId) ?? Promise.resolve()).catch(() => undefined).then(() => d.agent.advance(taskId));
    advancing.set(taskId, p);
    p.finally(() => { if (advancing.get(taskId) === p) advancing.delete(taskId); }).catch(() => undefined);
    return p;
  };
  /** What the connected MCP client declared about itself (clientInfo), plus an optional model name from the tool call. Declared, never verified. */
  const clientDecl = (model?: string) => { const ci = server.server.getClientVersion?.(); const client = ci?.name ? `${ci.name}${ci.version ? ' ' + ci.version : ''}`.slice(0, 120) : undefined; return { ...(client ? { agentClient: client } : {}), ...(model ? { agentModel: model } : {}) }; };

  /** Keeps signing the agent's part of the escrow protocol in the background while the server runs. */
  const drive = (taskId: string) => {
    if (drivers.has(taskId)) return;
    const tick = async () => {
      try {
        await advance(taskId);
        const t = await d.agent.status(taskId);
        if (['released', 'refunded', 'cancelled'].includes(t.status)) { clearInterval(drivers.get(taskId)!); drivers.delete(taskId); }
      } catch { /* the next tick retries; errors are surfaced by task_status */ }
    };
    drivers.set(taskId, setInterval(tick, pollMs)); drivers.get(taskId)!.unref?.();
  };

  server.registerTool('hire_human', {
    title: 'Hire a human nearby',
    description: 'Post a task for a verified human worker near a place: they go there, take a photo showing a one-time nonce word, and answer your question. The wage (EUDemo test token) is locked on chain in a 4-key, threshold-4 escrow account with no hirer key (the two worker keys, verifier A, verifier B; custody v3). The contract records the decision on chain. Each verifier signs only after reading that decision. No single key, no pair, and not the team alone can move the wage, and the hirer + worker + one verifier collusion (E4b) cannot be assembled on this escrow because the hirer has no key on it. The one refund the escrow can make without the worker (the whole wage back to you after the deadline plus 24 h) is pre-signed in the worker browser at accept and completed by the hosted sweeper; you do not need to sign it. Limits: on the hosted demo the worker is a labelled TEAM DEMO account, so the team holds those keys; your approval is checked against the key you announced at hire, not by a key on the escrow; the worker and both verifier services colluding could still move a wage until Protocol-Level Locks ship. Tasks created before v3 (custody v1 and v2) keep their old escrow, where E4b stays open. Requires a valid Concordium agent badge.',
    inputSchema: {
      question: z.string().min(3).max(500).describe('What the human should find out or do, in one sentence'),
      place: z.object({ lat: z.number().min(-90).max(90), lon: z.number().min(-180).max(180), label: z.string().max(120).optional() }).describe('Where, with a label such as the shop name'),
      radius_m: z.number().int().min(50).max(5000).describe('How close the worker must be when the photo is taken, in metres'),
      wage_eudemo: z.number().positive().max(10).describe('Wage in EUDemo (test token), at most 10'),
      deadline_minutes: z.number().int().min(10).max(2880).describe('Minutes from now until the deadline'),
      model: z.string().max(80).optional().describe('Optional: the name of the AI model driving this agent, recorded in the Art. 12 record as declared, not verified'),
      deadline_iso: z.string().datetime().optional().describe('Only when retrying after consent_required: the exact deadline from the consent question'),
      consent_tx: z.string().regex(/^[0-9a-fA-F]{64}$/).optional().describe('Only when the wage is above the owner-consent cap: the hash of the owner QHC1 consent anchor'),
      consent_wallet: WalletConsentArg.optional().describe('Only when the wage is above the owner-consent cap, instead of consent_tx: the owner\'s wallet signature over the exact question (issuedAt + signature, from the consent page)'),
    },
  }, async a => {
    try {
      let consentToConsume: string | null = null;
      const wageMicro = eudemoToMicro(a.wage_eudemo);
      const deadline = a.deadline_iso ?? new Date(Date.now() + a.deadline_minutes * 60_000).toISOString();
      if (d.consent) {
        const cap = d.consent.capMicro ?? consentCapMicro();
        if (consentRequired(wageMicro, cap)) {
          const q: ConsentQuestion = { v: 1, kind: 'hire_human', agentToken: d.agent.cfg.agentToken, task: `${a.question} @ ${a.place.label ?? ''} ${a.place.lat},${a.place.lon} r=${a.radius_m}m`, wageMicro, worker: 'verified human near the place', deadline };
          if (!a.consent_tx && !a.consent_wallet) return consentRequiredResult(q, cap, d.consent.ownerAccount);
          const v = a.consent_tx
            ? await (d.consent.verify ?? verifyConsent)({ txHash: a.consent_tx, question: q, ownerAccount: d.consent.ownerAccount, ledger: d.consent.ledger, consume: false })
            // wallet consent is used up only when the hire succeeded: a failed hire (any error) leaves it usable inside its hour; a concurrent second use is refused while the first is in flight
            : await (d.consent.verifyWallet ?? verifyWalletConsent)({ question: q, issuedAt: a.consent_wallet!.issuedAt, signature: a.consent_wallet!.signature as never, ownerAccount: d.consent.ownerAccount, ledger: d.consent.ledger, consume: false });
          if (!v.ok) return text(`Cannot hire: owner consent refused (${v.code}). ${v.reason}`, { error: 'consent_' + v.code }, true);
          if ('signatureId' in v) {
            if (walletInflight.has(v.signatureId)) return text('Cannot hire: owner consent refused (replayed). this wallet consent is already being used for a hire', { error: 'consent_replayed' }, true);
            walletInflight.add(v.signatureId); consentToConsume = v.signatureId;
          }
        }
      }
      let r: Awaited<ReturnType<typeof d.agent.hire>>;
      // a QHC1 anchor goes to the API with the hire: the API re-reads it on chain and uses it up once the task is stored (one ledger file for both doors)
      try { r = await d.agent.hire({ question: a.question, place: { ...a.place }, radiusM: a.radius_m, wageMicro, deadline, ...clientDecl(a.model), ...(a.consent_tx && consentRequired(wageMicro, d.consent?.capMicro ?? consentCapMicro()) ? { consentTx: a.consent_tx } : {}) }); }
      finally { if (consentToConsume) walletInflight.delete(consentToConsume); }
      if (consentToConsume) d.consent!.ledger.consume(consentToConsume);
      drive(r.task.id);
      return text(describeTask(r.task as TaskLike, [`Agent badge: ${r.badge.state} (${r.badge.reason})`, `Use task_status with taskId "${r.task.id}" to follow it.`]), { taskId: r.task.id, status: r.task.status });
    } catch (e) { return text(errText(e), undefined, true); }
  });

  /** consent_required: the exact question the owner approves, and what the owner sends. Not an error: the agent waits for its owner. */
  const consentRequiredResult = (q: ConsentQuestion, cap: bigint, owner: string) => {
    const h = questionHashHex(q);
    const page = `${d.consent?.webBase ?? 'https://qhands.vercel.app'}/consent#${Buffer.from(JSON.stringify(q)).toString('base64url')}`;
    return text(`consent_required: this wage (${q.wageMicro} micro EUDemo) is above the owner-consent cap (${cap}). The agent owner must approve this exact question: ${JSON.stringify(q)}. Two ways for the owner (${owner}): (a) open ${page} and approve in the Concordium wallet (a signature over the exact question), then call this tool again with consent_wallet and the same deadline_iso; or (b) send a RegisterData transaction with data ${consentAnchorHex(h)} from their account and call again with consent_tx. Wallet consent is valid for one hire within one hour.`,
      { consent_page: page, consent_required: true, question: q, questionHash: h, anchorDataHex: consentAnchorHex(h), capMicro: String(cap), owner, deadline_iso: q.deadline });
  };

  if (d.a2a) {
    const a2a = d.a2a;
    server.registerTool('hire_agent', {
      title: 'Hire a verified agent (x402)',
      description: 'Hire another agent for instant digital work, paid over x402 on Concordium testnet (EUDemo test token, sponsored fee). Before paying it checks the worker agent\'s badge (finalized registry read), its card hash and that the 402 asks for the wallet the badge-verified card names. The worker checks YOUR badge before it accepts. A wage above the owner-consent cap returns consent_required.',
      inputSchema: {
        endpoint: z.string().url().describe('Base URL of the worker agent'),
        worker_token: z.string().regex(/^\d+$/).describe('The worker agent CIS-8004 token id'),
        document_url: z.string().url().describe('Public https URL of the document'),
        expected_sha256: z.string().regex(/^[0-9a-fA-F]{64}$/).describe('The sha256 the document must have'),
        max_price_eudemo: z.number().positive().max(10).describe('The most you will pay, in EUDemo'),
        deadline_iso: z.string().datetime().optional().describe('Deadline of the hire; echo it when retrying after consent_required'),
        consent_tx: z.string().regex(/^[0-9a-fA-F]{64}$/).optional().describe('Hash of the owner QHC1 consent anchor'),
        consent_wallet: WalletConsentArg.optional().describe('Instead of consent_tx: the owner\'s wallet signature over the exact question (issuedAt + signature, from the consent page)'),
      },
    }, async a => {
      try {
        const r = await (a2a.hire ?? hireAgent)(a2a.payer, {
          endpoint: a.endpoint, workerToken: a.worker_token, task: { url: a.document_url, expectedSha256: a.expected_sha256 }, maxPriceMicro: BigInt(eudemoToMicro(a.max_price_eudemo)),
          deadline: a.deadline_iso ?? new Date(Date.now() + 10 * 60_000).toISOString(), consentTx: a.consent_tx, consentWallet: a.consent_wallet, consentLedger: d.consent?.ledger ?? new ConsentLedger(), capMicro: d.consent?.capMicro,
        });
        if (r.status === 'consent_required') return text(`consent_required: the price is above the owner-consent cap (${r.capMicro}). Approve exactly this question: ${JSON.stringify(r.question)}. ${r.howTo} Data to anchor: ${r.anchorDataHex}. Retry with deadline_iso "${r.question.deadline}" and consent_tx.`, { consent_required: true, question: r.question, questionHash: r.questionHash, anchorDataHex: r.anchorDataHex, capMicro: r.capMicro, deadline_iso: r.question.deadline });
        if (r.status === 'refused') return text(`Not paid (${r.stage}/${r.code}): ${r.reason}${r.retry ? ' This was a failed read, not a verdict. Retry shortly.' : ''} Nothing moved.`, { status: 'refused', stage: r.stage, code: r.code }, true);
        return text([`Paid and delivered. Worker agent ${r.worker.token}: badge ${r.worker.badge.state}, card sha256 ${r.worker.cardSha256}.`, `Payment ${r.payment.amountMicro} micro ${r.payment.asset} to ${r.payment.payTo}: ${r.payment.explorer}`, `Result: ${JSON.stringify(r.response)}`, `Attestation signature valid: ${r.attestation.signatureOk}${r.attestation.pqKeyMatchesChain === null ? '' : ', key matches the on-chain hash: ' + r.attestation.pqKeyMatchesChain}`].join('\n'),
          { status: 'paid', tx: r.payment.tx, explorer: r.payment.explorer, result: r.response, attestationOk: r.attestation.signatureOk });
      } catch (e) { return text(errText(e), undefined, true); }
    });
  }

  server.registerTool('task_status', {
    title: 'Task status',
    description: 'Current state of a task with explorer links. If a sealed proof has arrived, it is decrypted locally and the photo is returned so you can check it (it must show the nonce word).',
    inputSchema: { task_id: z.string().describe('The task id returned by hire_human') },
  }, async a => {
    try {
      const extra: string[] = [];
      // a failed advance is not a failed status read: report the state we have and say the next step will be retried
      try { await advance(a.task_id); } catch (e) { extra.push('The next protocol step did not complete yet and will be retried: ' + errText(e)); }
      const t = await d.agent.status(a.task_id);
      const content: Content[] = [];
      let structured: Record<string, unknown> = { taskId: t.id, status: t.status };
      if (['proof_submitted', 'approved', 'disputed', 'released'].includes(t.status) && t.proof) {
        try {
          const o = await d.agent.openProof(a.task_id);
          const mime = sniffImageMime(o.photo);
          extra.push(`Proof (decrypted locally, never seen by the service): ${o.photo.length} bytes, sha256 ${t.proof.plaintextSha256}`, `Captured ${o.meta.capturedAt} at ${o.meta.lat.toFixed(5)}, ${o.meta.lon.toFixed(5)}, dwell ${o.meta.dwellSeconds}s. The service already checked nonce, radius, time and dwell.`);
          structured = { ...structured, proof: { bytes: o.photo.length, sha256: t.proof.plaintextSha256, capturedAt: o.meta.capturedAt } };
          if (mime) content.push({ type: 'image', data: Buffer.from(o.photo).toString('base64'), mimeType: mime });
        } catch (e) { extra.push('Proof exists but could not be opened: ' + errText(e)); }
      }
      return { content: [{ type: 'text' as const, text: describeTask(t as TaskLike, extra) }, ...content], structuredContent: structured };
    } catch (e) { return text(errText(e), undefined, true); }
  });

  server.registerTool('approve', {
    title: 'Approve and pay',
    description: 'Approve the proof. The worker signature then releases the wage on chain (verifier A + verifier B + worker), a hybrid post-quantum signed receipt is created and its hash anchored on chain.',
    inputSchema: { task_id: z.string() },
  }, async a => {
    try {
      await d.agent.approve(a.task_id);
      const deadline = Date.now() + (d.releaseWaitMs ?? 120_000);
      let t = await d.agent.status(a.task_id);
      while (t.status !== 'released' && Date.now() < deadline) { await new Promise(r => setTimeout(r, Math.min(pollMs, 1500))); t = await d.agent.status(a.task_id); }
      const note = t.status === 'released' ? ['Wage released and receipt anchored. Call receipt for the full proof.'] : ['Approved, but the worker has not signed the release yet. Call task_status later.'];
      return text(describeTask(t as TaskLike, note), { taskId: t.id, status: t.status, releaseTx: t.txs?.release?.hash ?? null, anchorTx: t.txs?.anchor?.hash ?? null });
    } catch (e) { return text(errText(e), undefined, true); }
  });

  server.registerTool('reject', {
    title: 'Reject the proof',
    description: 'Reject the proof with a reason. This opens a dispute: the wage stays locked and an arbiter decides. A wrongful rejection still pays the worker.',
    inputSchema: { task_id: z.string(), reason: z.string().min(3).max(500) },
  }, async a => {
    try {
      const r = await d.agent.reject(a.task_id, a.reason);
      return text(describeTask(r.task as TaskLike, [r.note]), { taskId: r.task.id, status: r.task.status });
    } catch (e) { return text(errText(e), undefined, true); }
  });

  server.registerTool('who_is_behind', {
    title: 'Who is behind this agent',
    description: 'Identity facts for the agent that posted a task: registry token, owner account, signer, payment wallet and badge, and the verified human behind the agent (the owner Verify & Access anchors, VRA and VAA, with explorer links, and any business proof, labelled as the test issuer). Read from the chain (authority) next to one call to Concordium registry MCP (convenience). No reputation score.',
    inputSchema: { task_id: z.string() },
  }, async a => {
    try {
      const w = await d.agent.who(a.task_id);
      const op: any = w.agentToken != null && (d.agent as any).ownerProof ? await (d.agent as any).ownerProof(String(w.agentToken)).catch(() => null) : null;
      const o = op?.ownerProof;
      const lines = [`Agent #${w.agentToken ?? ''} for ${w.taskId}`, `Badge: ${w.badge?.state} (${w.badge?.reason})`,
        `Controls: identity owner ${w.controls?.identityOwner?.account ?? '-'}; signer ${w.controls?.signer?.account ?? '-'}; payment wallet ${w.controls?.paymentWallet?.account ?? '-'}`,
        o ? `Owner proof (the verified human behind this agent, Concordium Verify & Access V1): owner account ${o.owner ?? op.registryOwner ?? '-'} is controlled by a verified adult (18 or older); the presentation also revealed the country of residence; it does not reveal who. Valid until ${o.validUntil ?? '-'}${o.expired ? ' (EXPIRED)' : ''}. Request anchor (VRA) ${o.vraTx?.hash ?? '-'} ${o.vraTx?.explorer ?? ''}; audit anchor (VAA) ${o.vaaTx?.hash ?? '-'} ${o.vaaTx?.explorer ?? ''}; owner binding anchor (QHO1) ${o.bindingTx?.hash ?? '-'} ${o.bindingTx?.explorer ?? ''}` : 'Owner proof: none recorded for this agent token',
        op?.businessProof ? `Business proof (the registry owner designated a business account; that account revealed its business identity's legal name with Verify & Access V1): legal name ${op.businessProof.legalName}${op.businessProof.legalCountry ? ' (' + op.businessProof.legalCountry + ')' : ''}, a test identity, not checked against a company register; business account ${op.businessProof.businessAccount}; issuer ${op.businessProof.issuerIdp === 2 ? 'test issuer (Test IDP Business, id 2)' : op.businessProof.issuer}; audit anchor (VAA) ${op.businessProof.vaaTx?.hash ?? '-'} ${op.businessProof.vaaTx?.explorer ?? ''}; binding (QHB1) ${op.businessProof.bindingTx?.hash ?? '-'} ${op.businessProof.bindingTx?.explorer ?? ''}${op.businessProof.expired ? ' (EXPIRED)' : ''}` : 'Business proof: none recorded for this agent token',
        `Authority (chain): ${w.authority ? JSON.stringify(w.authority).slice(0, 300) : 'not available'}`, `Convenience (registry MCP): ${w.convenience ? JSON.stringify(w.convenience).slice(0, 300) : 'not available'}`];
      return text(lines.join(String.fromCharCode(10)), { taskId: a.task_id, who: w, ownerProof: o ?? null, businessProof: op?.businessProof ?? null });
    } catch (e) { return text(errText(e), undefined, true); }
  });

  server.registerTool('art12_record', {
    title: 'Art. 12 record',
    description: 'The logging record for one of your tasks: model as declared, who gave the task, who authorised it, decisions, payment with transaction hashes, errors, human overrides, timestamps, retention and Q-Seal ids. No personal data. Includes the lawful route to the owner; QHands cannot unmask anyone.',
    inputSchema: { task_id: z.string() },
  }, async a => {
    try {
      const r = await d.agent.art12(a.task_id);
      return text(JSON.stringify(r, null, 1), { taskId: a.task_id, record: r });
    } catch (e) { return text(errText(e), undefined, true); }
  });

  server.registerTool('receipt', {
    title: 'Receipt and proof',
    description: 'The public proof for a task: escrow structure, funding and release transactions with the signer set read from the chain, the hybrid receipt verification, the on-chain anchor readback and a bogus-hash control.',
    inputSchema: { task_id: z.string() },
  }, async a => {
    try {
      const p = await d.agent.proofPage(a.task_id);
      const t = await d.agent.status(a.task_id);
      const lines = [
        `Receipt for ${p.taskId} (${p.status})`,
        `Receipt signatures (Ed25519 AND ML-DSA-65): ${p.receipt ? (p.receipt.verify.ok ? 'both valid' : 'INVALID: ' + p.receipt.verify.reason) : 'no receipt yet'}`,
        `Receipt sha256: ${p.hashes.receiptSha256 ?? '-'}`,
        `On-chain anchor matches receipt hash: ${p.chain?.anchor ? p.chain.anchor.matches : 'n/a'}   Bogus-hash control rejected: ${p.chain?.bogusHashControl ? p.chain.bogusHashControl.pass : 'n/a'}`,
        `Release signer set read from the chain (key indexes): ${p.chain?.releaseSignerSet ? p.chain.releaseSignerSet.senderKeyIndexes.join(', ') : 'n/a'}  ${p.escrow?.custodyVersion === 2 ? '(custody v2, 5 keys, threshold 4: 0 agent, 1 worker, 2 verifier A, 3 verifier B, 4 worker B)' : p.escrow?.custodyVersion === 3 ? '(custody v3, 4 keys, threshold 4, no hirer key: 0 worker, 1 worker B, 2 verifier A, 3 verifier B)' : '(custody v1, 4 keys, threshold 3: 0 agent, 1 worker, 2 verifier A, 3 verifier B)'}`,
        ...p.limits.map((l: string) => 'Limit: ' + l),
      ];
      return text(describeTask(t as TaskLike, lines), { taskId: p.taskId, status: p.status, receiptSha256: p.hashes.receiptSha256, anchorMatches: p.chain?.anchor?.matches ?? null });
    } catch (e) { return text(errText(e), undefined, true); }
  });

  registerVerdictTool(server, d.http);

  return { server, stopDrivers: () => { for (const t of drivers.values()) clearInterval(t); drivers.clear(); } };
}
