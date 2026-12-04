import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { decodeAgentOf, deriveBadge, tokenAddress, tokenFromAddress, registryAgeDays, tokenIdBytes, type AgentRecord } from '../src/registry.js';
import { BADGE_EXTENSION_URI } from '../src/registry.js';

// Recorded real responses of the official registry <12802,0> for two public third-party tokens (1 and 8) and an unregistered one. Cards are synthetic.
const fx = JSON.parse(readFileSync(new URL('./fixtures/registry-agentOf.json', import.meta.url), 'utf8'));
const tA = fx.tokens['1'], tB = fx.tokens['8'], tNone = fx.tokens['99999'];
const OWNER = '4Lne5XobpLi5HHeP1T1cDMzGiGKMbUt7GFXf6Paa89dY7UyvoE';
const cardBody = (token: string, owner = OWNER) => Buffer.from(JSON.stringify({ name: 'Synthetic test agent', description: 'unit test card', capabilities: { extensions: [{ uri: BADGE_EXTENSION_URI, params: { tokenAddress: 'ccd:testnet:' + tokenAddress(token), owner: { account: 'ccd:testnet:' + owner } } }] } }), 'utf8');
const agentFor = (token: string, body: Buffer, over: Partial<AgentRecord> = {}): AgentRecord => ({ tokenId: token, ownerAccount: OWNER, status: 'Active', agentUri: 'https://example.test/card.json', agentWallet: null, metadataHashHex: createHash('sha256').update(body).digest('hex'), registeredAt: '2026-11-25T10:00:00Z', revokedAt: null, ...over });
const ok = (b: Buffer) => ({ status: 200, body: b });

describe('registry decoder against recorded real responses', () => {
  it('decodes a registered token', () => {
    const a = decodeAgentOf(tA.returnValueHex)!;
    expect(a.tokenId).toBe('1'); expect(a.status).toBe('Active'); expect(a.ownerAccount).toMatch(/^[1-9A-HJ-NP-Za-km-z]{50}$/); expect(a.registeredAt).toMatch(/^2026-/);
  });
  it('decodes a second token with its own record', () => {
    expect(decodeAgentOf(tB.returnValueHex)!.tokenId).toBe('8');
    expect(decodeAgentOf(tB.returnValueHex)!.agentUri).toMatch(/^https:\/\//);
  });
  it('an unregistered token decodes to null', () => { expect(decodeAgentOf(tNone.returnValueHex)).toBeNull(); });
  it('token id bytes are u64 little endian', () => { expect(tokenIdBytes(1500).toString("hex")).toBe("dc05000000000000"); expect(tokenIdBytes(1).toString('hex')).toBe('0100000000000000'); });
});

describe('badge derivation (synthetic cards)', () => {
  const body = cardBody('7001'), a = agentFor('7001', body);
  it('valid for a registered, active agent whose card hash, token and owner match', () => {
    const b = deriveBadge('7001', a, ok(body));
    expect(b.state).toBe('valid'); expect(b.checks).toMatchObject({ registered: true, active: true, cardServed: true, hashMatchesChain: true, badgeBlockNamesToken: true, ownerMatches: true });
    expect(b.cardSha256).toBe(a.metadataHashHex); expect(b.card?.name).toBeTruthy();
  });
  it('invalid when the card body was changed after registration (hash mismatch)', () => {
    const b = deriveBadge('7001', a, ok(Buffer.concat([body, Buffer.from(' ')]))); expect(b.state).toBe('invalid'); expect(b.checks.hashMatchesChain).toBe(false);
  });
  it('invalid when the token is not registered', () => { expect(deriveBadge('99999', null, null).state).toBe('invalid'); });
  it('invalid when revoked', () => { expect(deriveBadge('7001', { ...a, status: 'Revoked' }, ok(body)).state).toBe('invalid'); });
  it('invalid when the card names another token', () => {
    const other = cardBody('7002'); const b = deriveBadge('7001', agentFor('7001', other), ok(other));
    expect(b.state).toBe('invalid'); expect(b.checks.badgeBlockNamesToken).toBe(false);
  });
  it('invalid when the card badge owner differs from the on-chain owner', () => {
    const other = cardBody('7001', '4pppXVxaT5MKZbMMMrr8gM3aNQBBnXpVRhirL3paxoftqyFiJv'); const b = deriveBadge('7001', agentFor('7001', other), ok(other));
    expect(b.state).toBe('invalid'); expect(b.checks.ownerMatches).toBe(false);
  });
  it('UNKNOWN, never invalid, on a rate-limited card host (429)', () => { expect(deriveBadge('7001', a, { status: 429, body: Buffer.alloc(0) }).state).toBe('unknown'); });
  it('UNKNOWN on a 503 card host', () => { expect(deriveBadge('7001', a, { status: 503, body: Buffer.alloc(0) }).state).toBe('unknown'); });
  it('UNKNOWN when the card fetch threw (network error)', () => { expect(deriveBadge('7001', a, { error: 'ECONNRESET' }).state).toBe('unknown'); });
  it('invalid when the card URL is a definite 404', () => { expect(deriveBadge('7001', a, { status: 404, body: Buffer.from('nope') }).state).toBe('invalid'); });
  it('registry age in days', () => { expect(registryAgeDays(a, Date.parse('2026-12-03T12:00:00Z'))).toBe(8); });
});

describe('tokenFromAddress', () => {
  it('reverses tokenAddress for the registry and refuses a bad checksum, another registry and junk', () => {
    for (const t of ['0', '1', '1716', '1722', '18446744073709551615']) expect(tokenFromAddress(tokenAddress(t))).toBe(t);
    expect(tokenFromAddress('JyP9XHSN14FyNf5JMmunJ')).toBe('1716');
    const a = tokenAddress(1716); expect(tokenFromAddress(a.slice(0, -1) + (a.endsWith('z') ? 'y' : 'z'))).toBeNull();
    expect(tokenFromAddress(tokenAddress(1716, 99999))).toBeNull();
    expect(tokenFromAddress('0OIl')).toBeNull(); expect(tokenFromAddress('')).toBeNull(); expect(tokenFromAddress('abc')).toBeNull();
  });
});
