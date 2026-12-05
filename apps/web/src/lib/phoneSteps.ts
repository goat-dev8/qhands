/** Stepper for the phone page. Step 5 reads "Paid" only once the task is actually released; a refused photo check or a dispute shows as not paid. */
export type StepState = 'done' | 'current' | 'todo' | 'refused';
export interface PhoneStep { n: number; label: string; state: StepState }

export function phoneSteps(s: { locationShared?: boolean; photoSent?: boolean; grantReady?: boolean; photoCheck?: { status?: string } | null } | undefined,
  t: { status?: string } | undefined | null): PhoneStep[] {
  const step = !s ? 0 : !s.locationShared ? 1 : !t ? 2 : s.photoSent ? 5 : s.grantReady ? 4 : 3;
  const released = t?.status === 'released';
  const refused = !released && (t?.status === 'disputed' || t?.status === 'rejected' || s?.photoCheck?.status === 'refused');
  const last = released ? 'Paid' : refused ? 'Not paid' : step === 5 ? 'In review' : 'Payment';
  return ['Location', 'Task posted', 'Worker accepts', 'Your photo', last].map((label, i) => {
    const n = i + 1;
    let state: StepState = n < step ? 'done' : n === step ? 'current' : 'todo';
    if (n === 5 && step === 5) state = released ? 'done' : refused ? 'refused' : 'current';
    return { n, label, state };
  });
}
