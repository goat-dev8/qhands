import { randomBytes } from 'node:crypto';
import { signRequest, verifyEscrowPayload, type PreparedEscrow, type EscrowPublicKeys } from '@qhands/chain';

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

/**
 * Client of the isolated escrow factory (apps/factory). Every call is HMAC-signed with a fresh nonce.
 * The factory only prepares the credential payload; this client re-checks that the payload really holds the 4 keys it asked for
 * and the address it reserved, so a compromised factory cannot make the API sign a deployment of a different account.
 */
export class FactoryClient {
  private addresses = new Map<number, string>();
  constructor(private baseUrl: string, private secret: string, private fetchImpl: typeof fetch = fetch) {
    if (!secret || secret.length < 32) throw new Error('FACTORY_HMAC_SECRET (at least 32 characters) is required to talk to the escrow factory');
  }

  private async call<T>(body: Record<string, unknown>): Promise<T> {
    let last = '';
    // a free-tier service may be asleep: the first request can take a minute, so a few retries with fresh nonces are expected
    for (let attempt = 0; attempt < 5; attempt++) {
      const raw = JSON.stringify({ ...body, nonce: randomBytes(16).toString('hex') });
      try {
        const res = await this.fetchImpl(this.baseUrl.replace(/\/$/, '') + '/escrow', { method: 'POST', headers: { 'content-type': 'application/json', ...signRequest(this.secret, 'POST', '/escrow', raw) }, body: raw, signal: AbortSignal.timeout(90_000) });
        const text = await res.text(); let j: any; try { j = text ? JSON.parse(text) : {}; } catch { j = { error: 'non_json', message: text.slice(0, 120) }; }
        if (res.ok) return j as T;
        if (res.status < 500 || res.status === 501) throw Object.assign(new Error(`escrow factory refused: ${j.error ?? res.status}: ${j.message ?? ''}`.trim()), { factoryStatus: res.status, factoryCode: j.error });
        last = `HTTP ${res.status} ${j.error ?? ""} ${String(j.message ?? "").slice(0, 200)}`.trim();
      } catch (e) {
        if ((e as { factoryStatus?: number }).factoryStatus) throw e;
        last = (e as Error).message;
      }
      await sleep(2000 * (attempt + 1));
    }
    throw new Error('escrow factory unreachable: ' + last);
  }

  async reserve(taskId: string): Promise<{ credNumber: number; address: string }> {
    const r = await this.call<{ credNumber: number; address: string }>({ op: 'reserve', taskId });
    this.addresses.set(r.credNumber, r.address);
    return { credNumber: r.credNumber, address: r.address };
  }
  addressOf(credNumber: number): string | undefined { return this.addresses.get(credNumber); }

  async prepare(o: { taskId: string; credNumber: number; publicKeys: EscrowPublicKeys }): Promise<PreparedEscrow> {
    const prep = await this.call<PreparedEscrow>({ op: 'prepare', taskId: o.taskId, credNumber: o.credNumber, publicKeys: o.publicKeys });
    const v = verifyEscrowPayload(prep, o.publicKeys);
    if (!v.ok) throw new Error('escrow factory returned a payload that does not match the requested keys: ' + v.reason);
    if (prep.credNumber !== o.credNumber) throw new Error('escrow factory returned a different credential number');
    const known = this.addresses.get(o.credNumber);
    if (known && known !== prep.address) throw new Error('escrow factory returned a different escrow address than the one reserved');
    this.addresses.set(o.credNumber, prep.address);
    return prep;
  }
}
