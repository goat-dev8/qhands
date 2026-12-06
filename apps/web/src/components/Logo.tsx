import { Mark } from '../design/Logo';
export const Logo = ({ size = 30 }: { size?: number }) => <Mark size={size} />;
const P = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
const PATHS: Record<string, JSX.Element> = {
  home: <path {...P} d="M4 11l8-7 8 7v9H4z M10 20v-6h4v6" />,
  overview: <><rect {...P} x="4" y="4" width="7" height="9" rx="1.5" /><rect {...P} x="13" y="4" width="7" height="5" rx="1.5" /><rect {...P} x="13" y="11" width="7" height="9" rx="1.5" /><rect {...P} x="4" y="15" width="7" height="5" rx="1.5" /></>,
  run: <path {...P} d="M7 4.5v15l12-7.5z" />,
  pin: <><path {...P} d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21z" /><circle {...P} cx="12" cy="9.5" r="2.5" /></>,
  keys: <><rect {...P} x="4" y="4" width="7" height="7" rx="1.5" /><rect {...P} x="13" y="4" width="7" height="7" rx="1.5" /><rect {...P} x="4" y="13" width="7" height="7" rx="1.5" /><path {...P} d="M13 20l7-7" /></>,
  judge: <path {...P} d="M12 3l8 3v6c0 4.5-3.4 8-8 9-4.6-1-8-4.5-8-9V6z M8.5 12l2.5 2.5 4.5-5" />,
  wallet: <><rect {...P} x="3.5" y="6" width="17" height="13" rx="2.5" /><path {...P} d="M3.5 10h17 M16 14.5h2" /></>,
  agent: <path {...P} d="M12 3l8 4.5v9L12 21l-8-4.5v-9z M4 7.5l8 4.5 8-4.5 M12 12v9" />,
  proof: <><rect {...P} x="5" y="3.5" width="14" height="17" rx="2" /><path {...P} d="M8.5 12.5l2.5 2.5 4.5-5" /></>,
  more: <><circle cx="5.5" cy="12" r="1.6" fill="currentColor" /><circle cx="12" cy="12" r="1.6" fill="currentColor" /><circle cx="18.5" cy="12" r="1.6" fill="currentColor" /></>,
  road: <path {...P} d="M5 12h14 M13 6l6 6-6 6" />,
  lock: <><rect {...P} x="5" y="10" width="14" height="10" rx="2" /><path {...P} d="M8 10V7a4 4 0 0 1 8 0v3" /></>,
  nohirer: <><circle {...P} cx="12" cy="12" r="8" /><path {...P} d="M6.5 17.5l11-11" /></>,
  undo: <path {...P} d="M9 7L4 12l5 5 M4 12h10a6 6 0 0 1 0 12" transform="translate(0 -3)" />,
  menu: <path {...P} d="M4 7h16 M4 12h16 M4 17h16" />,
  close: <path {...P} d="M6 6l12 12 M18 6L6 18" />,
};
export const Icon = ({ name, size = 20 }: { name: keyof typeof PATHS | string; size?: number }) => <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden>{PATHS[name]}</svg>;
