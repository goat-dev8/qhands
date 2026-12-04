export const STATUSES = ['posted', 'accepted', 'escrow_funded', 'proof_submitted', 'approved', 'rejected', 'released', 'refunded', 'disputed', 'cancelled'] as const;
export type Status = (typeof STATUSES)[number];

/**
 * posted -> accepted -> escrow_funded -> proof_submitted -> approved | rejected -> released | refunded | disputed
 * plus the exits that make the machine total: cancel before funding, refund on a no-show, auto release when the agent stays silent,
 * and dispute resolution. Everything not listed here is illegal.
 */
export const TRANSITIONS: Readonly<Record<Status, readonly Status[]>> = {
  posted: ['accepted', 'cancelled'],
  accepted: ['escrow_funded', 'cancelled'],
  escrow_funded: ['proof_submitted', 'refunded'],
  proof_submitted: ['approved', 'rejected', 'released'],
  approved: ['released'],
  rejected: ['disputed', 'refunded', 'released'],
  disputed: ['released', 'refunded'],
  released: [],
  refunded: [],
  cancelled: [],
};

export class IllegalTransition extends Error {
  constructor(public from: Status, public to: Status) { super(`illegal status transition ${from} -> ${to}`); this.name = 'IllegalTransition'; }
}
export const canTransition = (from: Status, to: Status): boolean => TRANSITIONS[from].includes(to);
export function assertTransition(from: Status, to: Status): void { if (!canTransition(from, to)) throw new IllegalTransition(from, to); }
export const isTerminal = (s: Status): boolean => TRANSITIONS[s].length === 0;
