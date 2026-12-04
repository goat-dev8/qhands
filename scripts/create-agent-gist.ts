/**
 * Creates exactly ONE public gist holding the agent card, from gowe's GitHub account (GITHUB_TOKEN in the gowe env file, read programmatically, never printed).
 * Refuses to run twice (evidence/agent-gist.json), refuses if the fetched raw bytes differ from the local card.
 * Prints the raw URL pinned to the gist revision sha.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { REPO_ROOT, readGoweEnv, safeErr } from '@qhands/chain';

const out = resolve(REPO_ROOT, 'evidence/agent-gist.json');
try {
  if (existsSync(out)) { console.log('gist already created:', readFileSync(out, 'utf8')); process.exit(0); }
  const token = readGoweEnv('GITHUB_TOKEN'); if (!token) throw new Error('GITHUB_TOKEN missing in the gowe env file');
  const card = readFileSync(resolve(REPO_ROOT, 'data/gowe/agent-card.json'), 'utf8');
  const want = createHash('sha256').update(card).digest('hex');
  const r = await fetch('https://api.github.com/gists', { method: 'POST', headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'content-type': 'application/json', 'user-agent': 'qhands-setup', 'x-github-api-version': '2022-11-28' },
    body: JSON.stringify({ description: 'QHands agent card (Concordium testnet, CIS-8004)', public: true, files: { 'qhands-agent-card.json': { content: card } } }) });
  const j: any = await r.json(); if (r.status !== 201) throw new Error('gist create failed ' + r.status + ' ' + String(j?.message).slice(0, 120));
  const f = j.files['qhands-agent-card.json']; const rev = j.history?.[0]?.version as string; const login = j.owner?.login;
  const rawUrl = `https://gist.githubusercontent.com/${login}/${j.id}/raw/${rev}/qhands-agent-card.json`;
  const body = Buffer.from(await (await fetch(rawUrl)).arrayBuffer()); const got = createHash('sha256').update(body).digest('hex');
  const rec = { gistId: j.id, htmlUrl: j.html_url, owner: login, revision: rev, rawUrl, localSha256: want, fetchedSha256: got, match: got === want, size: f.size };
  writeFileSync(out, JSON.stringify(rec, null, 1)); console.log(JSON.stringify(rec, null, 1));
  process.exit(rec.match ? 0 : 1);
} catch (e) { console.error(safeErr(e)); process.exit(1); }
