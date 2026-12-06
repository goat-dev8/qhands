/** The Quorum Knot model: which cords exist, which are tied, and what the scene shows. Pure, so it is unit-tested. */
export type Role = 'hirer' | 'worker' | 'workerB' | 'verifierA' | 'verifierB';
export type KnotState = 'waiting' | 'tying' | 'released' | 'refunded';
export const ORDER: Role[] = ['hirer', 'worker', 'workerB', 'verifierA', 'verifierB'];
export const ROLE_NAME: Record<Role, string> = { hirer: 'Hirer key (older custody)', worker: 'Worker', workerB: 'Worker B', verifierA: 'Verifier A', verifierB: 'Verifier B' };
export const ROLE_HOLDER: Record<Role, string> = {
  hirer: 'Held by the hiring agent. Only older tasks (custody v1 and v2) have it, and it cannot release the wage alone.',
  worker: "Held in the worker's own browser. It signs the release live.",
  workerB: "The worker's second key, also in their browser.",
  verifierA: 'Verifier service A. It signs only after reading the contract decision.',
  verifierB: 'Verifier service B, on its own host with its own secret.',
};
export interface Cord { role: Role; index: number; tied: boolean; grey: boolean }

const norm = (r: string): Role | null => (r === 'agent' ? 'hirer' : (ORDER as string[]).includes(r) ? (r as Role) : null);

/** custody version from a release signer set when the escrow record is not at hand: key 0 signs in v3, key 4 exists in v2. */
export function inferCustody(signerIdx?: number[] | null): 1 | 2 | 3 {
  if (!signerIdx) return 3;
  return signerIdx.includes(0) ? 3 : signerIdx.includes(4) ? 2 : 1;
}
const LAYOUT: Record<1 | 2 | 3, [Role, number][]> = {
  3: [['worker', 0], ['workerB', 1], ['verifierA', 2], ['verifierB', 3]],
  2: [['hirer', 0], ['worker', 1], ['workerB', 4], ['verifierA', 2], ['verifierB', 3]],
  1: [['hirer', 0], ['worker', 1], ['verifierA', 2], ['verifierB', 3]],
};
export interface KnotInput { keyRoles?: Record<string, string> | null; custody?: 1 | 2 | 3; signerIdx?: number[] | null; tied?: Role[]; state?: KnotState }

export function knotCords(i: KnotInput): Cord[] {
  let base: [Role, number][];
  if (i.keyRoles && Object.keys(i.keyRoles).length) {
    base = Object.entries(i.keyRoles).map(([k, v]) => [norm(v), Number(k)] as [Role | null, number]).filter((x): x is [Role, number] => !!x[0]);
  } else base = LAYOUT[i.custody ?? inferCustody(i.signerIdx)];
  base.sort((a, b) => ORDER.indexOf(a[0]) - ORDER.indexOf(b[0]));
  const signers = i.signerIdx ?? null;
  return base.map(([role, index]) => {
    const tied = signers ? signers.includes(index) : i.tied ? i.tied.includes(role) : i.state === 'released' && role !== 'hirer';
    return { role, index, tied, grey: role === 'hirer' };
  });
}
/** The coin falls only when every non-hirer cord is tied and the state says released. */
export const allHeld = (c: Cord[]) => c.filter(x => !x.grey).every(x => x.tied) && c.some(x => !x.grey);
export const isReleased = (c: Cord[], s: KnotState) => s === 'released' && allHeld(c);

/** Attack-case id for a set of keys on the custody v3 escrow (the node dry runs; all four is the release path and is never dry-run). */
const V3_ORDER: Role[] = ['worker', 'workerB', 'verifierA', 'verifierB'];
export function subsetCaseId(sel: Role[]): string | null {
  const s = V3_ORDER.filter(r => sel.includes(r));
  return s.length === 0 || s.length === 4 ? null : 'v3-' + s.join('-');
}

/** The five hero scenes (same words as the hire stepper). */
export interface Phase { pin: boolean; cast: boolean; locked: boolean; handUp: boolean; photo: 'none' | 'frame' | 'sealed'; tied: Role[]; released: boolean }
export function scenePhase(step: number, all: Role[]): Phase {
  const worker: Role[] = ['worker', 'workerB'].filter(r => all.includes(r as Role)) as Role[];
  const ver: Role[] = ['verifierA', 'verifierB'];
  return {
    pin: step >= 0, cast: step >= 0, locked: step >= 1, handUp: step >= 2, photo: step >= 4 ? 'sealed' : step >= 3 ? 'sealed' : 'none',
    tied: step >= 4 ? [...worker, ...ver] : step >= 2 ? worker : [], released: step >= 4,
  };
}
