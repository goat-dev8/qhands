/**
 * Creates the repo goat-dev8/qhands (the team GitHub account, GITHUB_TOKEN from the team env file, never printed). It is created PRIVATE and verifies private:true;
 * the owner then made the repository public after a full-history secret scan (the repo is public now; this script only ever creates it private),
 * pushes the exported clean tree (scripts/make-clean-repo.sh) and verifies branch, author and absence of secret files through the API.
 *   pnpm tsx scripts/publish-private-repo.ts <export-dir>
 */
import { spawnSync } from 'node:child_process';
import { readGoweEnv, safeErr } from '@qhands/chain';

const dir = process.argv[2]; const OWNER = 'goat-dev8', NAME = process.argv[3] ?? 'qhands'; const FORCE = process.argv.includes('--force-with-lease'); // force only ever allowed on the project repo
try {
  if (!dir) throw new Error('usage: publish-private-repo.ts <export-dir> [repo-name] [--force-with-lease]');
  const token = readGoweEnv('GITHUB_TOKEN'); if (!token) throw new Error('GITHUB_TOKEN missing');
  const H = { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'user-agent': 'qhands-setup', 'x-github-api-version': '2022-11-28', 'content-type': 'application/json' };
  const api = async (m: string, p: string, body?: unknown) => { const r = await fetch('https://api.github.com' + p, { method: m, headers: H, body: body ? JSON.stringify(body) : undefined }); const t = await r.text(); let j: any; try { j = JSON.parse(t); } catch { j = t; } return { status: r.status, j }; };
  let repo = await api('GET', `/repos/${OWNER}/${NAME}`);
  if (repo.status === 404) { repo = await api('POST', '/user/repos', { name: NAME, private: true, description: NAME === 'qhands' ? 'QHands: accountable hands for AI agents (Concordium testnet)' : 'QHands (private)', has_issues: false, has_wiki: false, auto_init: false }); if (repo.status !== 201) throw new Error('create failed ' + repo.status + ' ' + String(repo.j?.message)); }
  if (repo.j.private !== true) throw new Error('repository is NOT private: refusing to push');
  console.log('repo', repo.j.full_name, 'private:', repo.j.private, 'default_branch:', repo.j.default_branch);
  const b64 = Buffer.from(`x-access-token:${token}`).toString('base64');
  const env = { ...process.env, GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'http.https://github.com/.extraheader', GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${b64}`, GIT_TERMINAL_PROMPT: '0' };
  const run = (args: string[]) => spawnSync('git', args, { cwd: dir, env, encoding: 'utf8' });
  run(['remote', 'remove', 'origin']);
  let r = run(['remote', 'add', 'origin', `https://github.com/${OWNER}/${NAME}.git`]); if (r.status !== 0) throw new Error('remote add failed');
  if (FORCE && NAME !== 'qhands') throw new Error('force push is only allowed on goat-dev8/qhands');
  if (FORCE) { const f = run(['fetch', 'origin', 'main']); if (f.status !== 0) throw new Error('fetch failed (the lease needs the remote main)'); }
  r = run(FORCE ? ['push', '--force-with-lease', '-u', 'origin', 'main'] : ['push', '-u', 'origin', 'main']); console.log('push exit', r.status, (r.stderr || '').replace(new RegExp(b64, 'g'), '***').split('\n').slice(-4).join(' | '));
  if (r.status !== 0) process.exit(1);
  const after = await api('GET', `/repos/${OWNER}/${NAME}`);
  const commits = await api('GET', `/repos/${OWNER}/${NAME}/commits?per_page=10`);
  const tree = await api('GET', `/repos/${OWNER}/${NAME}/git/trees/main?recursive=1`);
  const paths: string[] = (tree.j.tree ?? []).map((t: any) => t.path);
  const bad = paths.filter(p => /(^|\/)\.env|\.private\.|(^|\/)data\/|(^|\/)lab\/|\.pem$|\.key$|keys.*\.json$/i.test(p));
  console.log(JSON.stringify({ private: after.j.private, defaultBranch: after.j.default_branch, url: after.j.html_url, files: paths.length, secretLookingPaths: bad,
    commits: (commits.j as any[]).map(c => ({ sha: c.sha.slice(0, 8), author: `${c.commit.author.name} <${c.commit.author.email}>`, committer: `${c.commit.committer.name} <${c.commit.committer.email}>`, message: c.commit.message.split('\n')[0] })) }, null, 1));
  process.exit(bad.length === 0 && after.j.private === true ? 0 : 1);
} catch (e) { console.error(safeErr(e)); process.exit(1); }
