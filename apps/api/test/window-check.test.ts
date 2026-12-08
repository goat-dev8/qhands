import { describe, it, expect } from 'vitest';
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apiCheck, auditCheck, badgeCheck, cardCheck, extractSiteBuild, isAncestor, lastWebCommit, parseDeployLog, siteCheck } from '../../../scripts/window-check.js';

function repo() {
  const d = mkdtempSync(join(tmpdir(), 'window-'));
  const g = (...a: string[]) => execFileSync('git', ['-C', d, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...a], { encoding: 'utf8' }).trim();
  g('init', '-q');
  const commit = (path: string, msg: string) => { mkdirSync(join(d, path, '..'), { recursive: true }); writeFileSync(join(d, path), msg); g('add', '-A'); g('commit', '-qm', msg); return g('rev-parse', 'HEAD'); };
  return { d, commit };
}

describe('window check', () => {
  it('parses the deploy log as lines or JSON; the last line of each wins', () => {
    const a = 'a'.repeat(40), b = 'b'.repeat(40), c = 'c'.repeat(40);
    expect(parseDeployLog(`web ${a}\napi=${b}\nweb: ${c}\n`)).toEqual({ web: c, api: b });
    expect(parseDeployLog(JSON.stringify({ web: a, api: b }))).toEqual({ web: a, api: b });
    expect(parseDeployLog('web nothex')).toEqual({});
  });
  it('reads the site build stamp from the bundle', () => {
    expect(extractSiteBuild('x={sha:"' + '1'.repeat(40) + '",at:"2026-12-06T00:00:00Z"};')).toEqual({ sha: '1'.repeat(40), at: '2026-12-06T00:00:00Z' });
    expect(extractSiteBuild('nothing')).toBeNull();
  });
  it('site: passes when the live sha includes the newest web commit, fails when it predates it or differs from the log', () => {
    const { d, commit } = repo();
    commit('apps/web/a.ts', 'web 1');
    const deployed = commit('docs/x.md', 'docs only');
    expect(lastWebCommit(d)).not.toBe(deployed);
    expect(siteCheck(d, deployed, deployed).ok).toBe(true);          // a later docs-only commit does not make the site stale
    const web2 = commit('packages/p/b.ts', 'web 2');
    const r = siteCheck(d, deployed, deployed); expect(r.ok).toBe(false); expect(r.detail).toMatch(/predates/);
    expect(siteCheck(d, web2, web2.slice(0, 12)).ok).toBe(true);      // short sha in the log
    expect(siteCheck(d, web2, deployed).ok).toBe(false);             // footer is not the logged deploy
    expect(siteCheck(d, 'f'.repeat(40), 'f'.repeat(40)).detail).toMatch(/not in this clone/);
    expect(isAncestor(d, deployed, web2)).toBe(true); expect(isAncestor(d, web2, deployed)).toBe(false);
  });
  it('api: /health build.commit must equal the logged api sha', () => {
    expect(apiCheck({ build: { commit: '2'.repeat(40) } }, '2'.repeat(10)).ok).toBe(true);
    expect(apiCheck({ build: { commit: '2'.repeat(40) } }, '3'.repeat(40)).ok).toBe(false);
    expect(apiCheck({}, '2'.repeat(40)).ok).toBe(false);
  });
  it('card, badge and audit checks', () => {
    expect(cardCheck(Buffer.from('not the card')).ok).toBe(false);
    expect(cardCheck(null).ok).toBe(false);
    const checks = Object.fromEntries(Array.from({ length: 15 }, (_, i) => [`c${i}`, true]));
    expect(badgeCheck({ badge_valid: true, checks, issues: [] }).ok).toBe(true);
    expect(badgeCheck({ badge_valid: true, checks: { a: true }, issues: [] }).ok).toBe(false);
    expect(badgeCheck({ badge_valid: true, checks, issues: ['rpc'] }).ok).toBe(false);
    const audit = { totals: { unexplainedMicro: '0', reconciles: true }, rows: [{ task: 'T-a3509b4611', watcher: 'matched' }] };
    expect(auditCheck(audit).ok).toBe(true);
    expect(auditCheck({ ...audit, totals: { unexplainedMicro: '5', reconciles: false } }).ok).toBe(false);
    expect(auditCheck({ ...audit, rows: [] }).ok).toBe(false);
  });
});
