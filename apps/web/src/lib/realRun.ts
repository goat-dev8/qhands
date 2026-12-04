/** The five real-run steps for one worker account, from real data only: the saved account (and the wallet reporting this site connected with it, unless a TEAM DEMO account), the API's verification level, and this account's tasks. */
export type RunStep = readonly [name: string, done: boolean];
export function realRunSteps(account: string | null | undefined, level: string | undefined, tasks: { status: string; receipt?: unknown }[], connected = true): { steps: RunStep[]; current: number } {
  const steps: RunStep[] = [
    ['Connect', !!account && connected],
    ['Verify', level === 'V1' || level === 'DEV_DEMO'],
    ['Take a task', tasks.some(t => t.status !== 'posted')],
    ['Get paid', tasks.some(t => t.status === 'released')],
    ['Open the proof', tasks.some(t => !!t.receipt)],
  ];
  return { steps, current: steps.findIndex(([, d]) => !d) };
}
