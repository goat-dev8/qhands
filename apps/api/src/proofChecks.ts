import { timingSafeEqual } from 'node:crypto';

export interface ProofMeta { nonceWord: string; capturedAt: string; lat: number; lon: number; dwellSeconds: number }
export interface ProofTask {
  nonceWord: string; nonceIssuedAt: string; deadline: string;
  lat: number; lon: number; radiusM: number;
  minDwellSeconds: number; nonceMaxAgeSeconds: number;
}
export type ProofCode = 'wrong_nonce' | 'stale_nonce' | 'capture_before_nonce' | 'capture_after_deadline' | 'capture_in_future' | 'out_of_radius' | 'dwell_too_short' | 'bad_time';
export type ProofVerdict = { ok: true; distanceM: number } | { ok: false; code: ProofCode; message: string; distanceM?: number };

const R = 6_371_000;
export function haversineM(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(lat2 - lat1), dLon = rad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

const safeEq = (a: string, b: string) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };

/** Pure check of a worker's proof metadata. No chain access: a refusal here costs nothing. */
export function checkProof(task: ProofTask, m: ProofMeta, now: Date): ProofVerdict {
  if (!safeEq(task.nonceWord, m.nonceWord)) return { ok: false, code: 'wrong_nonce', message: 'The nonce word does not match the one issued for this task.' };
  const issued = Date.parse(task.nonceIssuedAt), captured = Date.parse(m.capturedAt), deadline = Date.parse(task.deadline);
  if ([issued, captured, deadline].some(Number.isNaN)) return { ok: false, code: 'bad_time', message: 'A timestamp could not be parsed.' };
  if (now.getTime() - issued > task.nonceMaxAgeSeconds * 1000) return { ok: false, code: 'stale_nonce', message: `The nonce was issued more than ${task.nonceMaxAgeSeconds} s ago and has expired.` };
  if (captured < issued) return { ok: false, code: 'capture_before_nonce', message: 'The photo was captured before the nonce was issued, so it cannot show the nonce.' };
  if (captured > now.getTime() + 60_000) return { ok: false, code: 'capture_in_future', message: 'Capture time is in the future.' };
  if (captured > deadline) return { ok: false, code: 'capture_after_deadline', message: 'The photo was captured after the task deadline.' };
  const d = haversineM(task.lat, task.lon, m.lat, m.lon);
  if (!(d <= task.radiusM)) return { ok: false, code: 'out_of_radius', message: `Capture location is ${Math.round(d)} m from the place, the radius is ${task.radiusM} m.`, distanceM: d };
  if (!(m.dwellSeconds >= task.minDwellSeconds)) return { ok: false, code: 'dwell_too_short', message: `Dwell time ${m.dwellSeconds} s is below the required ${task.minDwellSeconds} s.`, distanceM: d };
  return { ok: true, distanceM: d };
}

const WORDS_A = ['amber', 'birch', 'cobalt', 'dune', 'ember', 'fjord', 'garnet', 'harbor', 'indigo', 'juniper', 'kelp', 'lilac', 'maple', 'nectar', 'onyx', 'pebble'];
const WORDS_B = ['falcon', 'otter', 'heron', 'lynx', 'marten', 'newt', 'osprey', 'puffin', 'quail', 'raven', 'swift', 'tern', 'vole', 'wren', 'yak', 'zebra'];
export function newNonceWord(rand: (n: number) => Buffer): string {
  const b = rand(4);
  return `${WORDS_A[b[0] & 15]}-${WORDS_B[b[1] & 15]}-${((b[2] << 8) | b[3]) % 9000 + 1000}`;
}
