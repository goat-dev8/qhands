/** QHands mark: four fingers (the first one hollow: the agent's key that can never move the wage alone) over two accent bars. */
export function Logo({ size = 30 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" fill="none" aria-hidden>
      <rect x="10" y="12" width="6" height="17" rx="3" stroke="var(--color-ink)" strokeWidth="2" />
      <rect x="18" y="5" width="6" height="24" rx="3" fill="var(--color-ink)" />
      <rect x="26" y="4" width="6" height="25" rx="3" fill="var(--color-ink)" />
      <rect x="34" y="9" width="6" height="20" rx="3" fill="var(--color-ink)" />
      <path d="M7 32h34" stroke="var(--color-signal)" strokeWidth="5" strokeLinecap="round" />
      <path d="M12 39h24" stroke="var(--color-signal)" strokeWidth="5" strokeLinecap="round" opacity=".55" />
    </svg>
  );
}
const P = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
const PATHS: Record<string, JSX.Element> = {
  home: <path {...P} d="M4 11l8-7 8 7v9H4z M10 20v-6h4v6" />,
  run: <path {...P} d="M7 4.5v15l12-7.5z" />,
  pin: <><path {...P} d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21z" /><circle {...P} cx="12" cy="9.5" r="2.5" /></>,
  keys: <><rect {...P} x="4" y="4" width="7" height="7" rx="1.5" /><rect {...P} x="13" y="4" width="7" height="7" rx="1.5" /><rect {...P} x="4" y="13" width="7" height="7" rx="1.5" /><path {...P} d="M13 20l7-7" /></>,
  judge: <path {...P} d="M12 3l8 3v6c0 4.5-3.4 8-8 9-4.6-1-8-4.5-8-9V6z M8.5 12l2.5 2.5 4.5-5" />,
  wallet: <><rect {...P} x="3.5" y="6" width="17" height="13" rx="2.5" /><path {...P} d="M3.5 10h17 M16 14.5h2" /></>,
  agent: <><path {...P} d="M12 3l8 4.5v9L12 21l-8-4.5v-9z M4 7.5l8 4.5 8-4.5 M12 12v9" /></>,
  proof: <><rect {...P} x="5" y="3.5" width="14" height="17" rx="2" /><path {...P} d="M8.5 12.5l2.5 2.5 4.5-5" /></>,
  more: <><circle cx="5.5" cy="12" r="1.6" fill="currentColor" /><circle cx="12" cy="12" r="1.6" fill="currentColor" /><circle cx="18.5" cy="12" r="1.6" fill="currentColor" /></>,
  road: <path {...P} d="M5 12h14 M13 6l6 6-6 6" />,
};
export const Icon = ({ name }: { name: keyof typeof PATHS | string }) => <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden>{PATHS[name]}</svg>;
