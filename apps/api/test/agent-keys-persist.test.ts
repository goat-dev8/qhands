import { describe, it, expect } from 'vitest';
import { mkdtempSync, statSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AgentSide, fileKeyStore, HandsHttp } from '../src/index.js';

describe('hosted agent keys survive a restart', () => {
  it('a new process with the same store keeps the escrow key, the KEM key and every task key', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'qh-keys-')), 'mcp-agent-keys.private.json');
    const cfg = { agentToken: '1716', agentAccount: 'acct', signFunding: async () => 'sig' };
    const a = new AgentSide(new HandsHttp('http://127.0.0.1:1'), { ...cfg, store: fileKeyStore(file) });
    a.adopt('T-1', 'agent-key-1'); a.adopt('T-2', 'agent-key-2');
    // POSIX permission bits only exist off Windows (NTFS reports 0o666 for every file, which is why this failed on the Windows dev box and passed on Linux)
    if (process.platform !== 'win32') expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(readFileSync(file, 'utf8')).toContain('agent-key-2');
    // "restart": a fresh AgentSide reading the same (restored) file
    const b = new AgentSide(new HandsHttp('http://127.0.0.1:1'), { ...cfg, store: fileKeyStore(file) });
    expect(b.escrowKey).toEqual(a.escrowKey);
    expect(Buffer.from(b.kem.secretKey).equals(Buffer.from(a.kem.secretKey))).toBe(true);
    expect(b.taskIds.sort()).toEqual(['T-1', 'T-2']);
    // without a store a restart starts empty (the old behaviour)
    expect(new AgentSide(new HandsHttp('http://127.0.0.1:1'), cfg).taskIds).toEqual([]);
  });
});
