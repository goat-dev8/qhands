import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';

const read = (p: string) => JSON.parse(readFileSync(new URL('../../../' + p, import.meta.url), 'utf8'));
describe('MCP registry manifest matches the code', () => {
  it('server.json lists the npm bridge at the version of its package.json, with the same mcpName', () => {
    const s = read('server.json'), b = read('packages/qhands-mcp-bridge/package.json');
    const pkg = s.packages.find((p: any) => p.registryType === 'npm');
    expect(pkg.identifier).toBe(b.name); expect(pkg.version).toBe(b.version); expect(s.name).toBe(b.mcpName);
    expect(s.remotes[0].url).toBe('https://qhands-api.onrender.com/mcp');
  });
  it('the unpublished workspace server has no registry manifest and claims no mcpName', () => {
    expect(existsSync(new URL('../server.json', import.meta.url))).toBe(false); expect(read('apps/mcp/package.json').mcpName).toBeUndefined();
  });
  it('no repository doc claims the verify CLI or the action is published', () => {
    for (const f of ['README.md', 'docs/PUBLISHING.md', 'packages/verify/README.md', '.github/actions/qhands-verify-day/README.md']) {
      const t = readFileSync(new URL('../../../' + f, import.meta.url), 'utf8');
      expect(t, f).not.toMatch(/npx (--yes )?@qhands\/verify/); expect(t, f).not.toMatch(/(verify|action)[^\n]{0,40}\bis published\b/i);
    }
  });
});
