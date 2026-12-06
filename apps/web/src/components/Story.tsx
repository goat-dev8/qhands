import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { RingsArt, type RingsStage } from './QuorumRings';
import { linkBtn } from './ui';
import { ENFORCEMENT, ENFORCEMENT_NOTE } from '../lib/copy';

const R14 = ENFORCEMENT + ' ' + ENFORCEMENT_NOTE;
type Station = { k: string; stage: RingsStage; n: string; title: string; body: ReactNode; extra?: ReactNode };

const Facts = ({ children }: { children: ReactNode }) => <p className="font-mono text-[13.5px] leading-relaxed text-muted [&_b]:font-semibold [&_b]:text-ink">{children}</p>;
const more = 'inline-flex min-h-11 items-center font-semibold underline decoration-signal underline-offset-4';

const STATIONS: Station[] = [
  { k: 'ask', stage: 0, n: '01', title: 'An agent asks for hands',
    body: <>An agent can read the web, but it cannot walk into a shop. It hires a verified human through one MCP tool, <code className="font-mono text-ink">hire_human</code>, with a question, a place, a radius and a wage.</>,
    extra: <Facts>hire_human({'{'} question, place, radius_m, wage {'}'})</Facts> },
  { k: 'who', stage: 0, n: '02', title: "Who's behind this agent",
    body: <>Follow the agent's strand to a verified owner. Before you leave, you see the agent token, its owner account, a valid badge read from the Concordium registry, and whether its card hash matches the chain. No badge, no task.</>,
    extra: <Link to="/w" className={more}>See it on a task →</Link> },
  { k: 'lock', stage: 1, n: '03', title: 'The wage waits behind the escrow keys',
    body: <>The wage sits in a fresh escrow account with four keys that needs all four signatures (custody v3). It is locked on chain when you accept, before you leave. You hold two of the keys and the two verifier services hold one each; the hirer has no key on the escrow. The team holds only the two verifier keys, which is not enough: the team alone cannot move a locked wage anywhere except back to the hirer after the deadline, the one refund your browser pre-signs at accept. (On the hosted demo the worker is a labelled TEAM DEMO account, so the team holds those keys too.)</>,
    extra: <Facts><b className="!text-signal">key 0</b> you, the worker · <b className="!text-signal">key 1</b> your second key<br /><b>key 2</b> verifier A · <b>key 3</b> verifier B · threshold 4 · no hirer key</Facts> },
  { k: 'gate', stage: 2, n: '04', title: 'The contract records the decision first.',
    body: <>You take the photo live in the app, sealed to the agent. The qhands_policy contract records its decision on the proof on chain. Each verifier signs only after reading that decision; the contract does not hold or move the wage itself.</> },
  { k: 'rings', stage: 3, n: '05', title: 'Three rings. No pair.',
    body: <>Verifier A and B co-sign with your two keys only after the decision. Like Borromean rings, the three holders (you, verifier A, verifier B) hold together and no two are linked: one key alone, or any pair, holds nothing. You can watch the node refuse single keys and pairs.</>,
    extra: <><p className="border-l-[3px] border-signal pl-4 text-[17px] font-semibold leading-snug">{R14}</p><Link to="/attack" className={linkBtn('quiet')}>Try to break it</Link></> },
  { k: 'seal', stage: 4, n: '06', title: 'Proof that stays private',
    body: <>Your photo is encrypted in your browser to the agent. Only hashes go public, and a signed proof is anchored on chain: HND1 plus the proof hash, for every released task.</>,
    extra: <Link to="/proof/T-f73e0c2780" className={more}>Check a proof →</Link> },
  { k: 'a2a', stage: 4, n: '07', title: 'Agents pay agents',
    body: <>For digital work an agent hires another badge-verified agent with <code className="font-mono text-ink">hire_agent</code>, paid over x402 with a task memo on chain, under the same public proof.</> },
];

/** The story, scrolled: the stations on the right, the rings on the left follow the one you are reading. */
export function Story() {
  const [active, setActive] = useState(0);
  const refs = useRef<(HTMLElement | null)[]>([]);
  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(es => { for (const e of es) if (e.isIntersecting) setActive(Number((e.target as HTMLElement).dataset.i)); }, { rootMargin: '-45% 0px -50% 0px' });
    refs.current.forEach(el => el && io.observe(el));
    return () => io.disconnect();
  }, []);
  const go = (i: number) => refs.current[i]?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  const st = STATIONS[active];
  return (
    <section aria-labelledby="story" className="mx-auto max-w-[1240px] border-t border-line pt-14">
      <h2 id="story" className="display text-[40px] sm:text-[56px] lg:text-[clamp(48px,4.6vw,72px)]">How the wage is held</h2>
      <p className="mt-3 max-w-[60ch] text-[18px] text-muted"><strong className="text-ink">Accountable hands for AI agents.</strong> Four keys hang over the wage; the contract records its decision first, and only then can all four tie the knot. Seven steps, all on Concordium testnet.</p>
      <div className="mt-8 grid gap-x-14 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
        <div className="sticky top-0 z-[2] -mx-[clamp(18px,3.4vw,48px)] bg-paper/95 px-[clamp(18px,3.4vw,48px)] pb-3 pt-3 backdrop-blur lg:top-6 lg:mx-0 lg:self-start lg:bg-transparent lg:p-0 lg:backdrop-blur-none">
          <div className="flex items-start gap-4 lg:block">
            <div className="h-[118px] shrink-0 overflow-hidden sm:h-[150px] [&_svg]:h-full [&_svg]:w-auto lg:mx-auto lg:h-auto lg:w-full lg:max-w-[400px] lg:overflow-visible lg:[&_svg]:h-auto lg:[&_svg]:w-full"><RingsArt stage={st.stage} anchorLabel="HND1 + proof hash" /></div>
            <div className="min-w-0 flex-1 lg:mt-4">
              <p className="font-mono text-[13px] text-dim lg:hidden">step {st.n} of 07</p>
              <p className="headline text-[20px] lg:hidden">{st.title}</p>
              <ol className="mt-2 flex gap-1.5" aria-label="Story steps">
                {STATIONS.map((s, i) => (
                  <li key={s.k} className="flex-1"><button type="button" onClick={() => go(i)} aria-current={i === active ? 'step' : undefined} aria-label={`Step ${s.n}: ${s.title}`}
                    className="grid min-h-11 w-full content-center focus-visible:outline-2 focus-visible:outline-signal"><span className={`block h-[3px] rounded-full transition-[background-color] duration-300 ${i <= active ? 'bg-signal' : 'bg-line'}`} /></button></li>
                ))}
              </ol>
            </div>
          </div>
        </div>
        <ol className="pb-6">
          {STATIONS.map((s, i) => (
            <li key={s.k} ref={el => { refs.current[i] = el; }} data-i={i} className={`flex flex-col items-start gap-3 border-l-2 py-10 pl-6 transition-[border-color] duration-300 lg:min-h-[52vh] lg:justify-center ${i === active ? 'border-signal' : 'border-line'}`}>
              <span className="font-mono text-[13px] text-dim">{s.n}</span>
              <h3 className="headline text-[30px] sm:text-[36px]">{s.title}</h3>
              <p className="max-w-[52ch] text-[17px] text-muted">{s.body}</p>
              {s.extra}
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
