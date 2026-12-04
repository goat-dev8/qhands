import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import gsap from 'gsap';
import { MotionPathPlugin } from 'gsap/MotionPathPlugin';
import { api, MOCK } from '../lib/api';
import { TaskSchema } from '../lib/types';

gsap.registerPlugin(MotionPathPlugin);

/**
 * The QHands story told by one looping figure, no interaction needed:
 * an agent hires a verified human, the wage is locked behind the escrow's Quorum rings (4 keys / need 3 for older tasks,
 * 5 keys / need 4 under custody v2; the shape is read from the shown task), the human sends a live photo, the contract
 * decides on chain, the signing rings align and the wage
 * drops through the gate to the human, and the proof hash is anchored on chain.
 * Values come from a real released task: the newest one on the live API, or a recorded one.
 */

/** A real released task on Concordium testnet (team demo accounts), read from the live API on 2026-12-04. */
const RECORDED = {
  id: 'T-90182329e3', agent: '1716', word: 'garnet-tern-1343', wageMicro: '1000000',
  fund: '53a7d9eb84237585abfa5bdd87a21aff72b21521744e1d5d5afa847d6713fe66',
  release: 'cb888efc2dc65032cc64d2d663086d8788859aa8c47ef74a4c4f847d36178d3c',
  anchor: '2f138f218d650fca3e5e20bf2c7ac7a539b5b3cd641ef0ec81fb5db27392a5de',
  proof: '0bd3591ec5c53c0ba537b0aebdcb17a931d16b571d19232936b1de93c7860263',
  custody: { keys: 4, need: 3 }, // this recorded task predates custody v2: 4 keys, threshold 3
};
type Run = Omit<typeof RECORDED, 'custody'> & { custody: { keys: number; need: number } };

function useRun(): { run: Run; live: boolean } {
  const q = useQuery({
    queryKey: ['hero-released'], enabled: !MOCK, retry: 0, staleTime: 60_000,
    queryFn: async () => {
      const r = await api('/tasks?limit=20', z.object({ tasks: z.array(TaskSchema) }));
      const t = r.tasks.find(t => t.status === 'released' && t.nonceWord && t.txs.fund && t.txs.release && t.txs.anchor && t.receiptHash);
      return t ? { id: t.id, agent: t.agentToken, word: t.nonceWord!, wageMicro: t.wageMicro, fund: t.txs.fund!.hash, release: t.txs.release!.hash, anchor: t.txs.anchor!.hash, proof: t.receiptHash!, custody: t.custody?.version === 2 ? { keys: 5, need: 4 } : { keys: 4, need: 3 } } : null;
    },
  });
  return q.data ? { run: q.data, live: true } : { run: RECORDED, live: false };
}

const W = 640, H = 660, CX = 320, CY = 318;
// one ring per escrow key; key 0 (agent) has no say in the release
const RINGS_V1 = [{ r: 178, who: 'agent' }, { r: 146, who: 'worker' }, { r: 116, who: 'verifier A' }, { r: 88, who: 'verifier B' }];
const RINGS_V2 = [{ r: 182, who: 'agent' }, { r: 154, who: 'worker' }, { r: 128, who: 'worker B' }, { r: 102, who: 'verifier A' }, { r: 78, who: 'verifier B' }];
const START_V1 = [-128, 152, -64, 214], START_V2 = [-128, 152, -20, -64, 214]; // ring angles at rest: notches scattered
const WOBBLE = [8, -16, 22, -30, 12];
const GAP = 34; // notch width in degrees, centred at the bottom (90°)
const rad = (d: number) => (d * Math.PI) / 180;
const arc = (r: number) => {
  const a0 = rad(90 + GAP / 2), a1 = rad(90 - GAP / 2);
  return `M${(CX + r * Math.cos(a0)).toFixed(2)} ${(CY + r * Math.sin(a0)).toFixed(2)} A${r} ${r} 0 1 1 ${(CX + r * Math.cos(a1)).toFixed(2)} ${(CY + r * Math.sin(a1)).toFixed(2)}`;
};
const tooth = (r: number, side: 1 | -1) => {
  const a = rad(90 + side * GAP / 2);
  return `M${(CX + (r - 9) * Math.cos(a)).toFixed(2)} ${(CY + (r - 9) * Math.sin(a)).toFixed(2)} L${(CX + (r + 9) * Math.cos(a)).toFixed(2)} ${(CY + (r + 9) * Math.sin(a)).toFixed(2)}`;
};
const HUMAN = { x: 320, y: 590 };
const BEAM = 'M280 64 C 40 70, 18 560, 286 592';
const PROOF = 'M352 566 C 600 560, 610 300, 320 318';
const ANCHOR = 'M348 600 C 480 640, 590 630, 616 556';

const STEPS = [
  { k: 'hire', label: 'Hire' }, { k: 'lock', label: 'Lock' }, { k: 'prove', label: 'Prove' },
  { k: 'decide', label: 'Decide' }, { k: 'pay', label: 'Pay' }, { k: 'anchor', label: 'Anchor' },
] as const;
const short = (h: string) => h.slice(0, 8) + '…';

/** Background: a dot field that ripples outward from the rings at the lock and the payout. DPR-capped, 30 fps on touch, paused off-screen. */
function useDots(canvas: React.RefObject<HTMLCanvasElement>, pulses: React.MutableRefObject<number[]>, still: boolean) {
  useEffect(() => {
    const cv = canvas.current; if (!cv) return;
    const ctx = cv.getContext('2d'); if (!ctx) return;
    const touch = matchMedia('(pointer: coarse)').matches;
    const dpr = Math.min(window.devicePixelRatio || 1, touch ? 1.5 : 2);
    let w = 0, h = 0, raf = 0, last = 0, visible = true;
    const resize = () => {
      const r = cv.getBoundingClientRect(); w = r.width; h = r.height;
      cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (still) draw(0);
    };
    function draw(now: number) {
      ctx!.clearRect(0, 0, w, h);
      const s = w / W, cx = CX * s, cy = CY * s, step = Math.max(14, 22 * s);
      const t = now / 1000;
      const live = pulses.current.filter(p => now - p < 2600);
      for (let y = step / 2; y < h; y += step) {
        for (let x = step / 2; x < w; x += step) {
          const d = Math.hypot(x - cx, y - cy);
          const fall = Math.max(0, 1 - d / (w * 0.62));
          if (fall <= 0) continue;
          let a = 0.10 + 0.10 * fall + (still ? 0 : 0.05 * Math.sin(x * 0.03 + t * 0.9) * Math.cos(y * 0.025 - t * 0.7));
          let hot = 0;
          for (const p of live) {
            const R = ((now - p) / 1000) * w * 0.5, band = Math.abs(d - R);
            if (band < 26 * s) hot = Math.max(hot, (1 - band / (26 * s)) * (1 - (now - p) / 2600));
          }
          if (hot > 0.04) { ctx!.fillStyle = `rgba(215,242,90,${(0.25 + 0.7 * hot).toFixed(3)})`; const z = 1.6 + 2 * hot; ctx!.fillRect(x - z / 2, y - z / 2, z, z); }
          else { a *= fall * 1.6; ctx!.fillStyle = `rgba(237,230,214,${a.toFixed(3)})`; ctx!.fillRect(x - 0.8, y - 0.8, 1.6, 1.6); }
        }
      }
    }
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      if (!visible || document.hidden) return;
      if (touch && now - last < 33) return;
      last = now; draw(now);
    };
    const ro = new ResizeObserver(resize); ro.observe(cv); resize();
    const io = new IntersectionObserver(([e]) => { visible = e.isIntersecting; }); io.observe(cv);
    if (!still) raf = requestAnimationFrame(loop);
    return () => { cancelAnimationFrame(raf); ro.disconnect(); io.disconnect(); };
  }, [canvas, pulses, still]);
}

export function HeroQuorum({ className = '' }: { className?: string }) {
  const { run, live } = useRun();
  const v2 = run.custody.keys === 5; const RINGS = v2 ? RINGS_V2 : RINGS_V1; const START = v2 ? START_V2 : START_V1;
  const NUM = ['zero', 'one', 'two', 'three', 'four', 'five'];
  const root = useRef<HTMLDivElement>(null);
  const svg = useRef<SVGSVGElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const tlRef = useRef<gsap.core.Timeline | null>(null);
  const pulses = useRef<number[]>([]);
  const [step, setStep] = useState(0);
  const [still] = useState(() => typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches);
  useDots(canvas, pulses, still);

  useLayoutEffect(() => {
    const el = svg.current; if (!el) return;
    const q = gsap.utils.selector(el);
    const ctx = gsap.context(() => {
      const origin = `${CX} ${CY}`;
      const pth = (k: string) => el.querySelector(`.qr-p-${k}`) as SVGPathElement;
      const pulse = () => { pulses.current = [...pulses.current.slice(-3), performance.now()]; };
      const tl = gsap.timeline({ repeat: -1, defaults: { ease: 'power3.out', duration: 0.6 }, onUpdate() {
        const t = tl.time(); const i = STEPS.reduce((n, s, k) => (t >= tl.labels[s.k] ? k : n), 0); setStep(p => (p === i ? p : i));
      } });
      tlRef.current = tl;

      // rest state (re-applied at every lap)
      RINGS.forEach((_, i) => gsap.set(q(`.qr-ring-${i}`), { rotation: START[i], svgOrigin: origin }));
      gsap.set(q('.qr-dial'), { rotation: 0, svgOrigin: origin });

      tl.addLabel('hire', 0)
        .fromTo(q('.qr-actors'), { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.5, ease: 'none' }, 0)
        .fromTo(q('.qr-eye'), { fill: '#3A352C' }, { fill: '#D7F25A', duration: 0.25, stagger: 0.08 }, 0.1)
        .fromTo(q('.qr-agent-glow'), { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.3, yoyo: true, repeat: 1 }, 0.1)
        .fromTo(q('.qr-call'), { attr: { width: 0 } }, { attr: { width: 250 }, duration: 0.9, ease: 'steps(14)' }, 0.25)
        .fromTo(q('.qr-beam'), { strokeDashoffset: 1 }, { strokeDashoffset: 0, duration: 1.1, ease: 'power2.inOut' }, 0.5)
        .fromTo(q('.qr-spark'), { autoAlpha: 1 }, { motionPath: { path: pth('beam'), align: pth('beam'), alignOrigin: [0.5, 0.5] }, duration: 1.1, ease: 'power2.inOut' }, 0.5)
        .to(q('.qr-spark'), { autoAlpha: 0, duration: 0.2 }, 1.6)
        .fromTo(q('.qr-zone'), { scale: 0.2, autoAlpha: 0, svgOrigin: `${HUMAN.x} 612` }, { scale: 1, autoAlpha: 1, duration: 0.9, ease: 'expo.out' }, 1.45)
        .fromTo(q('.qr-human'), { y: 18, autoAlpha: 0 }, { y: 0, autoAlpha: 1, duration: 0.6, ease: 'back.out(1.6)' }, 1.5)
        .fromTo(q('.qr-verified'), { scale: 0, autoAlpha: 0, svgOrigin: `${HUMAN.x + 30} 530` }, { scale: 1, autoAlpha: 1, duration: 0.5, ease: 'back.out(2.4)' }, 1.95)
        .to(q('.qr-beam'), { opacity: 0.32, duration: 0.6 }, 2.3)

        .addLabel('lock', 2.6)
        .fromTo(q('.qr-coin'), { x: 0, y: -262, scale: 0.35, autoAlpha: 0, svgOrigin: origin }, { y: 0, scale: 1, autoAlpha: 1, duration: 0.9, ease: 'power3.in' }, 'lock')
        .fromTo(q('.qr-arc'), { strokeDashoffset: 1 }, { strokeDashoffset: 0, duration: 0.8, stagger: 0.1, ease: 'power2.inOut' }, 'lock+=0.35')
        .fromTo(q('.qr-tooth'), { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.2, stagger: 0.05 }, 'lock+=0.9')
        .fromTo(q('.qr-ring-0 .qr-arc0'), { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.6 }, 'lock+=0.35')
        .add(() => pulse(), 'lock+=0.92')
        .fromTo(q('.qr-coin-ring'), { stroke: '#EDE6D6' }, { stroke: '#D7F25A', duration: 0.2 }, 'lock+=0.92')
        .fromTo(q('.qr-coin-glow'), { autoAlpha: 0, scale: 0.7, svgOrigin: origin }, { autoAlpha: 1, scale: 1.15, duration: 0.35, ease: 'power2.out' }, 'lock+=0.92')
        .to(q('.qr-coin-glow'), { autoAlpha: 0.35, scale: 1, duration: 0.9 }, 'lock+=1.3')
        .fromTo(q('.qr-keys'), { autoAlpha: 0, x: -10 }, { autoAlpha: 1, x: 0, duration: 0.5 }, 'lock+=1.1')
        .to(RINGS.map((_, i) => q(`.qr-ring-${i}`)[0]), { rotation: (i: number) => START[i] + WOBBLE[i], duration: 2.2, ease: 'sine.inOut', svgOrigin: origin }, 'lock+=0.4')

        .addLabel('prove', 5.0)
        .to(q('.qr-phone'), { rotation: -28, svgOrigin: '346 560', duration: 0.35, ease: 'back.out(2)' }, 'prove')
        .fromTo(q('.qr-flash'), { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.08, yoyo: true, repeat: 1 }, 'prove+=0.35')
        .fromTo(q('.qr-card'), { autoAlpha: 0, scale: 0.6 }, { autoAlpha: 1, scale: 1, duration: 0.25 }, 'prove+=0.4')
        .fromTo(q('.qr-card'), { motionPath: { path: pth('proof'), align: pth('proof'), alignOrigin: [0.5, 0.5], start: 0, end: 0 } },
          { motionPath: { path: pth('proof'), align: pth('proof'), alignOrigin: [0.5, 0.5], start: 0, end: 1 }, duration: 1.3, ease: 'power2.inOut', immediateRender: false }, 'prove+=0.45')
        .to(q('.qr-card'), { scale: 0.15, autoAlpha: 0, duration: 0.3, ease: 'power2.in' }, 'prove+=1.5')
        .to(q('.qr-phone'), { rotation: 0, duration: 0.4 }, 'prove+=1.0')

        .addLabel('decide', 6.9)
        .fromTo(q('.qr-sweep'), { rotation: -90, autoAlpha: 0, svgOrigin: origin }, { rotation: 630, autoAlpha: 1, duration: 1.2, ease: 'power2.inOut' }, 'decide')
        .to(q('.qr-sweep'), { autoAlpha: 0, duration: 0.25 }, 'decide+=1.1')
        .to(q('.qr-amount'), { autoAlpha: 0, scale: 0.7, svgOrigin: origin, duration: 0.25 }, 'decide+=1.05')
        .fromTo(q('.qr-check'), { strokeDashoffset: 1 }, { strokeDashoffset: 0, duration: 0.45, ease: 'power2.out' }, 'decide+=1.15')
        .fromTo(q('.qr-approved'), { autoAlpha: 0, y: 6 }, { autoAlpha: 1, y: 0, duration: 0.3 }, 'decide+=1.2')
        .to(q('.qr-coin-glow'), { autoAlpha: 1, scale: 1.2, duration: 0.3, yoyo: true, repeat: 1 }, 'decide+=1.15')

        .addLabel('pay', 8.6)
        .to(RINGS.slice(1).map((_, i) => q(`.qr-ring-${i + 1}`)[0]), { rotation: (i: number) => (i % 2 ? -360 : 360), duration: 1.1, ease: 'power3.inOut', stagger: 0.14, svgOrigin: origin }, 'pay')
        .to(q('.qr-ring-0'), { rotation: START[0] + 40, duration: 1.4, ease: 'sine.inOut', svgOrigin: origin }, 'pay')
        .to(q('.qr-live-arc'), { stroke: '#D7F25A', duration: 0.25, stagger: 0.14 }, 'pay+=0.9')
        .fromTo(q('.qr-gate-glow'), { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.25 }, 'pay+=1.3')
        .add(() => pulse(), 'pay+=1.35')
        .to(q('.qr-approved'), { autoAlpha: 0, duration: 0.2 }, 'pay+=1.35')
        .to(q('.qr-check'), { autoAlpha: 0, duration: 0.2 }, 'pay+=1.35')
        .to(q('.qr-amount'), { autoAlpha: 1, scale: 1, duration: 0.3 }, 'pay+=1.4')
        .fromTo(q('.qr-stream'), { strokeDashoffset: 0, autoAlpha: 0 }, { strokeDashoffset: -60, autoAlpha: 1, duration: 1.0, ease: 'none' }, 'pay+=1.35')
        .to(q('.qr-coin'), { y: HUMAN.y - CY - 80, scale: 0.42, duration: 0.85, ease: 'power3.in' }, 'pay+=1.45')
        .to(q('.qr-coin'), { autoAlpha: 0, duration: 0.15 }, 'pay+=2.25')
        .fromTo(q('.qr-human-glow'), { autoAlpha: 0, scale: 0.6, svgOrigin: `${HUMAN.x} 560` }, { autoAlpha: 1, scale: 1, duration: 0.4, ease: 'expo.out' }, 'pay+=2.25')
        .add(() => pulse(), 'pay+=2.3')
        .fromTo(q('.qr-paid'), { autoAlpha: 0, y: 10 }, { autoAlpha: 1, y: 0, duration: 0.4, ease: 'back.out(2)' }, 'pay+=2.3')
        .to(q('.qr-stream'), { autoAlpha: 0, duration: 0.4 }, 'pay+=2.5')

        .addLabel('anchor', 11.2)
        .fromTo(q('.qr-hashchip'), { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.2 }, 'anchor')
        .fromTo(q('.qr-hashchip'), { motionPath: { path: pth('anchor'), align: pth('anchor'), alignOrigin: [0.5, 0.5], start: 0, end: 0 } },
          { motionPath: { path: pth('anchor'), align: pth('anchor'), alignOrigin: [0.5, 0.5], start: 0, end: 1 }, duration: 0.9, ease: 'power2.inOut', immediateRender: false }, 'anchor')
        .to(q('.qr-hashchip'), { autoAlpha: 0, duration: 0.15 }, 'anchor+=0.9')
        .fromTo(q('.qr-block-new'), { autoAlpha: 0, scale: 0.4, svgOrigin: '616 556' }, { autoAlpha: 1, scale: 1, duration: 0.35, ease: 'back.out(2.2)' }, 'anchor+=0.9')
        .fromTo(q('.qr-chain'), { y: 0 }, { y: -46, duration: 0.7, ease: 'power3.inOut' }, 'anchor+=1.2')
        .fromTo(q('.qr-anchored'), { autoAlpha: 0, x: 8 }, { autoAlpha: 1, x: 0, duration: 0.35 }, 'anchor+=1.5')
        .addLabel('still', 'anchor+=2.0')
        .to(q('.qr-actors'), { autoAlpha: 0, duration: 0.7, ease: 'power1.in' }, 'anchor+=3.6')
        .to(q('.qr-anchored'), { autoAlpha: 0, duration: 0.5 }, 'anchor+=3.6')
        .to(RINGS.map((_, i) => q(`.qr-ring-${i}`)[0]), { rotation: (i: number) => START[i] + (i === 0 ? 360 : i === 2 ? -360 : 0), duration: 1.0, ease: 'power2.inOut', svgOrigin: origin }, 'anchor+=3.4')
        .to(q('.qr-dial'), { rotation: 360, duration: tl.duration() || 15.6, ease: 'none' }, 0)
        .set({}, {}, 'anchor+=4.4');

      if (still) { tl.seek('still', false); tl.pause(); }
    }, el);

    // pause off-screen and in background tabs
    let onScreen = true;
    const sync = () => { const tl = tlRef.current; if (!tl || still) return; if (onScreen && !document.hidden) tl.resume(); else tl.pause(); };
    const io = new IntersectionObserver(([e]) => { onScreen = e.isIntersecting; sync(); }, { threshold: 0.05 });
    io.observe(el); document.addEventListener('visibilitychange', sync);

    // pointer adds depth: layers drift against each other
    const fine = matchMedia('(pointer: fine)').matches;
    const box = root.current;
    const movers = [['.qr-l-far', 6], ['.qr-l-mid', 12], ['.qr-l-near', 20]] as const;
    const qt = movers.map(([s, a]) => ({ x: gsap.quickTo(el.querySelector(s), 'x', { duration: 0.8, ease: 'power3' }), y: gsap.quickTo(el.querySelector(s), 'y', { duration: 0.8, ease: 'power3' }), a }));
    const move = (e: PointerEvent) => {
      if (!box || still) return; const r = box.getBoundingClientRect();
      const nx = (e.clientX - r.left) / r.width - 0.5, ny = (e.clientY - r.top) / r.height - 0.5;
      qt.forEach(m => { m.x(nx * m.a); m.y(ny * m.a); });
    };
    const leave = () => qt.forEach(m => { m.x(0); m.y(0); });
    if (fine && box) { box.addEventListener('pointermove', move); box.addEventListener('pointerleave', leave); }
    return () => { io.disconnect(); document.removeEventListener('visibilitychange', sync); box?.removeEventListener('pointermove', move); box?.removeEventListener('pointerleave', leave); ctx.revert(); tlRef.current = null; };
  }, [still, v2]); // eslint-disable-line react-hooks/exhaustive-deps

  const seek = (k: string) => { const tl = tlRef.current; if (!tl) return; tl.seek(k, false); if (!still) tl.play(); else { tl.seek(k === 'anchor' ? 'still' : `${k}+=1.6`, false); } setStep(STEPS.findIndex(s => s.k === k)); };
  const wage = (Number(run.wageMicro) / 1e6).toFixed(2);
  const lines = [
    <>Agent #{run.agent} calls <b className="font-mono font-medium text-ink">hire_human</b>. A verified human nearby takes the task.</>,
    <>The wage is locked behind {NUM[run.custody.keys]} keys; {NUM[run.custody.need]} must sign. <a className="qh-tx" href={`https://ccdexplorer.io/testnet/transaction/${run.fund}`} target="_blank" rel="noreferrer">fund {short(run.fund)}</a></>,
    <>A live photo, with the task word <b className="font-mono font-medium text-signal">{run.word}</b> in the frame.</>,
    <>The contract decides on chain first: approved.</>,
    <>{v2 ? 'Both worker keys and both verifiers sign.' : 'Worker and both verifiers sign.'} The wage lands. <a className="qh-tx" href={`https://ccdexplorer.io/testnet/transaction/${run.release}`} target="_blank" rel="noreferrer">release {short(run.release)}</a></>,
    <>The proof hash is anchored on chain. <a className="qh-tx" href={`https://ccdexplorer.io/testnet/transaction/${run.anchor}`} target="_blank" rel="noreferrer">anchor {short(run.anchor)}</a></>,
  ];

  return (
    <figure ref={root} className={`relative select-none ${className}`} aria-label="How QHands works">
      <div className="relative aspect-[640/660] w-full">
        <canvas ref={canvas} aria-hidden className="absolute inset-0 h-full w-full" />
        <svg ref={svg} viewBox={`0 0 ${W} ${H}`} className="absolute inset-0 h-full w-full overflow-visible" fill="none" strokeLinecap="round" strokeLinejoin="round" role="img"
          aria-label={`An AI agent hires a verified human. The wage, ${wage} EUDemo, is locked behind ${NUM[run.custody.keys]} keys and needs ${NUM[run.custody.need]}. The human sends a live photo with the word ${run.word}. The contract decides on chain, ${NUM[run.custody.need]} keys sign, the wage moves to the human, and the proof hash is anchored on chain.`}>
          <defs>
            <filter id="qr-glow" x="-60%" y="-60%" width="220%" height="220%"><feGaussianBlur stdDeviation="9" /></filter>
            <filter id="qr-glow-s" x="-60%" y="-60%" width="220%" height="220%"><feGaussianBlur stdDeviation="4" /></filter>
            <linearGradient id="qr-sweep-g" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stopColor="#D7F25A" stopOpacity="0" /><stop offset="1" stopColor="#D7F25A" stopOpacity=".55" /></linearGradient>
            <linearGradient id="qr-fade" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#fff" stopOpacity="0" /><stop offset=".25" stopColor="#fff" stopOpacity="1" /><stop offset=".9" stopColor="#fff" stopOpacity="1" /><stop offset="1" stopColor="#fff" stopOpacity="0" /></linearGradient>
            <mask id="qr-chain-mask"><rect x="580" y="120" width="70" height="470" fill="url(#qr-fade)" /></mask>
          </defs>

          {/* far layer: dial, ground, chain */}
          <g className="qr-l-far">
            <circle className="qr-dial" cx={CX} cy={CY} r={206} stroke="#3A352C" strokeWidth={10} strokeDasharray="1.5 12.9" />
            <circle cx={CX} cy={CY} r={214} stroke="#3A352C" strokeWidth={1.5} />
            <g stroke="#3A352C" strokeWidth={1.5}>
              <ellipse cx={HUMAN.x} cy={612} rx={250} ry={34} strokeDasharray="2 8" />
              <ellipse cx={HUMAN.x} cy={612} rx={180} ry={24} strokeDasharray="2 8" />
            </g>
            <g mask="url(#qr-chain-mask)">
              <g className="qr-chain">
                {Array.from({ length: 10 }, (_, i) => <g key={i}><rect x={594} y={146 + i * 46} width={44} height={28} rx={6} stroke="#5E574A" strokeWidth={2.5} /><path d={`M616 ${174 + i * 46} V${192 + i * 46}`} stroke="#5E574A" strokeWidth={2.5} /></g>)}
                <g className="qr-block-new">
                  <rect x={594} y={542} width={44} height={28} rx={6} fill="#D7F25A" filter="url(#qr-glow-s)" opacity={0.6} />
                  <rect x={594} y={542} width={44} height={28} rx={6} fill="#D7F25A" stroke="#D7F25A" strokeWidth={2.5} />
                  <text x={616} y={561} textAnchor="middle" className="qr-t" fontSize={13} fontWeight={700} fill="#14120E">HND1</text>
                </g>
              </g>
            </g>
            <g className="qr-anchored"><text x={580} y={530} textAnchor="end" className="qr-t" fontSize={22} fill="#D7F25A">anchored</text><text x={580} y={556} textAnchor="end" className="qr-t" fontSize={19} fill="#A89F8E">{short(run.anchor)}</text></g>
          </g>

          {/* mid layer: the Quorum */}
          <g className="qr-l-mid">
            <g className="qr-actors">
              <path className="qr-beam" d={BEAM} pathLength={1} strokeDasharray="1 1" stroke="#D7F25A" strokeWidth={3} />
            </g>
            <g className="qr-gate-glow"><path d={`M${CX - 30} ${CY + 70} L${CX - 30} ${CY + 190} L${CX + 30} ${CY + 190} L${CX + 30} ${CY + 70} Z`} fill="#D7F25A" opacity={0.22} filter="url(#qr-glow)" /></g>
            {RINGS.map((g, i) => (
              <g key={g.who} className={`qr-ring-${i}`}>
                {i === 0
                  ? <path className="qr-arc0" d={arc(g.r)} stroke="#7D7565" strokeWidth={4} strokeDasharray="2 11" />
                  : <path className="qr-arc qr-live-arc" d={arc(g.r)} pathLength={1} strokeDasharray="1 1" stroke="#EDE6D6" strokeWidth={i === 1 ? 6 : 4.5} />}
                {i > 0 && <><path className="qr-tooth" d={tooth(g.r, 1)} stroke="#D7F25A" strokeWidth={4} /><path className="qr-tooth" d={tooth(g.r, -1)} stroke="#D7F25A" strokeWidth={4} /></>}
                <circle cx={CX} cy={CY - g.r} r={i === 0 ? 5 : 6.5} fill={i === 0 ? '#7D7565' : '#14120E'} stroke={i === 0 ? 'none' : '#EDE6D6'} strokeWidth={3} />
              </g>
            ))}
            <g className="qr-sweep"><path d={`M${CX} ${CY} L${CX + 80} ${CY} A80 80 0 0 0 ${(CX + 80 * Math.cos(rad(-50))).toFixed(1)} ${(CY + 80 * Math.sin(rad(-50))).toFixed(1)} Z`} fill="url(#qr-sweep-g)" /></g>
            <g className="qr-keys">
              <text x={14} y={150} className="qr-t" fontSize={24} fontWeight={600} fill="#EDE6D6">{run.custody.keys} keys</text>
              <text x={14} y={178} className="qr-t" fontSize={22} fill="#D7F25A">need {run.custody.need}</text>
            </g>
          </g>

          {/* near layer: agent, coin, human */}
          <g className="qr-l-near">
            <g className="qr-actors">
              <g className="qr-agent-glow"><rect x={278} y={30} width={84} height={64} rx={16} fill="#D7F25A" opacity={0.35} filter="url(#qr-glow)" /></g>
              <rect x={280} y={32} width={80} height={60} rx={16} fill="#1C1A15" stroke="#EDE6D6" strokeWidth={4} />
              <path d="M320 32 V16" stroke="#EDE6D6" strokeWidth={4} /><circle cx={320} cy={12} r={5} fill="#D7F25A" />
              <rect className="qr-eye" x={298} y={54} width={12} height={16} rx={4} fill="#3A352C" />
              <rect className="qr-eye" x={330} y={54} width={12} height={16} rx={4} fill="#3A352C" />
              <text x={376} y={56} className="qr-t" fontSize={22} fill="#A89F8E">agent #{run.agent}</text>
              <clipPath id="qr-call-clip"><rect className="qr-call" x={376} y={64} width={250} height={34} /></clipPath>
              <text x={376} y={88} className="qr-t" fontSize={24} fontWeight={600} fill="#D7F25A" clipPath="url(#qr-call-clip)">hire_human()</text>
              <path className="qr-p-beam" d={BEAM} stroke="none" /><path className="qr-p-proof" d={PROOF} stroke="none" /><path className="qr-p-anchor" d={ANCHOR} stroke="none" />
              <circle className="qr-spark" r={7} fill="#D7F25A" cx={0} cy={0} />

              <g className="qr-coin">
                <circle className="qr-coin-glow" cx={CX} cy={CY} r={62} fill="#D7F25A" opacity={0.45} filter="url(#qr-glow)" />
                <circle cx={CX} cy={CY} r={56} fill="#1C1A15" />
                <circle className="qr-coin-ring" cx={CX} cy={CY} r={56} stroke="#EDE6D6" strokeWidth={5} />
                <circle cx={CX} cy={CY} r={45} stroke="#3A352C" strokeWidth={2} />
                <g className="qr-amount"><text x={CX} y={CY + 6} textAnchor="middle" className="qr-d" fontSize={32} fill="#EDE6D6">{wage}</text>
                <text x={CX} y={CY + 28} textAnchor="middle" className="qr-t" fontSize={13} fill="#A89F8E">EUDemo</text></g>
                <path className="qr-check" d={`M${CX - 20} ${CY - 2} l13 13 l27 -29`} pathLength={1} strokeDasharray="1 1" stroke="#D7F25A" strokeWidth={8} />
                <text className="qr-approved qr-t" x={CX} y={CY + 34} textAnchor="middle" fontSize={14} fontWeight={600} fill="#D7F25A">approved</text>
              </g>
              <path className="qr-stream" d={`M${CX} ${CY + 60} V${HUMAN.y - 70}`} stroke="#D7F25A" strokeWidth={6} strokeDasharray="3 17" />

              <g className="qr-zone"><ellipse cx={HUMAN.x} cy={612} rx={120} ry={18} stroke="#D7F25A" strokeOpacity={0.55} strokeWidth={2.5} /></g>
              <g className="qr-human-glow"><ellipse cx={HUMAN.x} cy={566} rx={44} ry={54} fill="#D7F25A" opacity={0.35} filter="url(#qr-glow)" /></g>
              <g className="qr-human">
                <circle cx={HUMAN.x} cy={528} r={14} fill="#1C1A15" stroke="#EDE6D6" strokeWidth={4.5} />
                <path d={`M${HUMAN.x - 18} 606 V570 a18 18 0 0 1 36 0 V606`} fill="#1C1A15" stroke="#EDE6D6" strokeWidth={4.5} />
                <g className="qr-phone"><path d="M336 566 L350 556" stroke="#EDE6D6" strokeWidth={4.5} /><rect x={346} y={538} width={14} height={22} rx={3} fill="#1C1A15" stroke="#D7F25A" strokeWidth={3} /></g>
                <circle className="qr-flash" cx={353} cy={540} r={14} fill="#D7F25A" opacity={0.8} filter="url(#qr-glow-s)" />
              </g>
              <g className="qr-verified">
                <circle cx={HUMAN.x - 34} cy={518} r={13} fill="#D7F25A" />
                <path d={`M${HUMAN.x - 40} 518 l4.5 4.5 l8 -9`} stroke="#14120E" strokeWidth={3.5} />
                <text x={HUMAN.x - 54} y={524} textAnchor="end" className="qr-t" fontSize={22} fill="#EDE6D6">verified</text>
              </g>
              <g className="qr-paid"><text x={HUMAN.x + 40} y={598} className="qr-d" fontSize={36} fill="#D7F25A">+{wage}</text></g>

              <g className="qr-card">
                <rect x={-62} y={-42} width={124} height={84} rx={10} fill="#25221C" stroke="#EDE6D6" strokeWidth={3} />
                <path d="M-50 22 L-22 -6 L-4 10 L14 -10 L50 22 Z" fill="#3A352C" />
                <circle cx={30} cy={-22} r={7} fill="#7D7565" />
                <rect x={-56} y={24} width={112} height={14} rx={3} fill="#14120E" />
                <text x={0} y={35} textAnchor="middle" className="qr-t" fontSize={11} fontWeight={600} fill="#D7F25A">{run.word}</text>
              </g>
              <g className="qr-hashchip"><rect x={-54} y={-14} width={108} height={28} rx={14} fill="#14120E" stroke="#D7F25A" strokeWidth={2.5} /><text x={0} y={5} textAnchor="middle" className="qr-t" fontSize={13} fill="#D7F25A">{short(run.proof)}</text></g>
            </g>
          </g>
        </svg>
      </div>
      <figcaption className="relative mt-4 grid gap-3">
        <div className="grid grid-cols-6 gap-1.5" role="group" aria-label="Story steps">
          {STEPS.map((s, i) => (
            <button key={s.k} type="button" onClick={() => seek(s.k)} aria-pressed={step === i}
              className={`grid min-h-11 content-start gap-2 pt-1 text-left text-[13px] font-semibold leading-none sm:text-[14px] ${step === i ? 'text-ink' : 'text-dim hover:text-muted'}`}>
              <span className={`block h-1 rounded-full transition-colors duration-300 ${i <= step ? 'bg-signal' : 'bg-line'}`} />{s.label}
            </button>
          ))}
        </div>
        <p aria-hidden className="min-h-[3.2em] text-[16px] leading-snug text-muted sm:text-[17px] [&_.qh-tx]:font-mono [&_.qh-tx]:text-[0.9em] [&_.qh-tx]:text-ink [&_.qh-tx]:underline [&_.qh-tx]:decoration-signal [&_.qh-tx]:underline-offset-4">{lines[step]}</p>
        <p className="text-[13px] text-dim">
          {live ? <>Live: the newest released task, </> : <>Recorded: released task </>}
          <Link to={`/proof/${run.id}`} className="font-mono underline decoration-line underline-offset-4 hover:text-ink">{run.id}</Link>, Concordium testnet
        </p>
      </figcaption>
    </figure>
  );
}
