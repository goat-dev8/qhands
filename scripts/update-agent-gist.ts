/**
 * Publishes the current data/gowe/agent-card.json as a NEW REVISION of the SAME gist (evidence/agent-gist.json holds the gist id), then checks that the raw URL pinned to the new
 * revision serves exactly the local bytes. Prints the pinned URL to pass to set-agent-uri.ts. GITHUB_TOKEN comes from the gowe env file and is never printed.
 */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { REPO_ROOT, readGoweEnv, safeErr } from '@qhands/chain';

try {
  const prev = JSON.parse(readFileSync(resolve(REPO_ROOT, 'evidence/agent-gist.json'), 'utf8'));
  const token = readGoweEnv('GITHUB_TOKEN'); if (!token) throw new Error('GITHUB_TOKEN missing in the gowe env file');
  const card = readFileSync(resolve(REPO_ROOT, 'data/gowe/agent-card.json'), 'utf8'); const want = createHash('sha256').update(card).digest('hex');
  const r = await fetch(`https://api.github.com/gists/${prev.gistId}`, { method: 'PATCH', headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'content-type': 'application/json', 'user-agent': 'qhands-setup' },
    body: JSON.stringify({ files: { 'qhands-agent-card.json': { content: card } } }) });
  const j: any = await r.json(); if (r.status !== 200) throw new Error('gist update failed ' + r.status + ' ' + String(j?.message).slice(0, 120));
  const rev = j.history?.[0]?.version as string; if (!rev || rev === prev.revision) throw new Error('no new revision was created');
  const rawUrl = `https://gist.githubusercontent.com/${j.owner?.login}/${j.id}/raw/${rev}/qhands-agent-card.json`;
  const body = Buffer.from(await (await fetch(rawUrl)).arrayBuffer()); const got = createHash('sha256').update(body).digest('hex');
  const rec = { gistId: j.id, htmlUrl: j.html_url, owner: j.owner?.login, previousRevision: prev.revision, revision: rev, rawUrl, localSha256: want, fetchedSha256: got, match: got === want, size: body.length };
  writeFileSync(resolve(REPO_ROOT, `evidence/agent-gist-rev-${new Date().toISOString().replace(/[:.]/g, '-')}.json`), JSON.stringify(rec, null, 1)); console.log(JSON.stringify(rec, null, 1));
  process.exit(rec.match ? 0 : 1);
} catch (e) { console.error(safeErr(e)); process.exit(1); }
