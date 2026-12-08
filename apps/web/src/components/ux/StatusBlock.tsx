import { AttackScoreLink } from '../AttackScore';

/** Classes that turn the inline status pill into one full-width block whose text wraps as a sentence (never one word per line). */
export const STATUS_BLOCK_CLASS = '!flex w-full !flex-wrap !items-baseline !gap-x-2 !gap-y-1 !rounded-2xl !px-4 !py-3 leading-snug';

/** The live attack score as a full-width block. */
export function StatusBlock({ cta }: { cta: string }) {
  return <div className="w-full" data-testid="status-block"><AttackScoreLink cta={cta} className={STATUS_BLOCK_CLASS} /></div>;
}
