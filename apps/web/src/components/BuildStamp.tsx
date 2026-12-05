import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { api, MOCK } from '../lib/api';

declare const __QH_BUILD__: { sha: string; at: string };
const SITE = typeof __QH_BUILD__ === 'undefined' ? { sha: 'dev', at: '' } : __QH_BUILD__;
const REPO = 'https://github.com/goat-dev8/qhands/commit/';
const stamp = (iso: string) => iso ? iso.slice(0, 16).replace('T', ' ') + ' UTC' : '';
const Sha = ({ sha }: { sha: string }) => /^[0-9a-f]{7,40}$/.test(sha) ? <a className="hash underline decoration-line underline-offset-2 hover:text-ink" href={REPO + sha} target="_blank" rel="noreferrer">{sha.slice(0, 7)}</a> : <span className="hash">{sha}</span>;

/** The commit and time of this site bundle and of the live API, so anyone can match what they see to the code. */
export function BuildStamp() {
  const h = useQuery({ queryKey: ['health-build'], enabled: !MOCK, retry: 0, staleTime: 300_000, queryFn: () => api('/health', z.object({ build: z.object({ commit: z.string().nullable(), startedAt: z.string() }).optional() })) });
  const b = h.data?.build;
  return (
    <p className="mt-2 text-[12.5px] text-dim" data-testid="build-stamp">
      Site build <Sha sha={SITE.sha} />{SITE.at && <>, built {stamp(SITE.at)}</>}
      {b && <> · API {b.commit ? <Sha sha={b.commit} /> : 'commit not reported'}, up since {stamp(b.startedAt)}</>}
    </p>
  );
}
