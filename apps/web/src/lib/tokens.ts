/** Design tokens. The same values are in styles.css; test/tokens.test.ts checks every text/background pair used in the UI for WCAG AA. */
export const COLORS = {
  paper: '#F7F5F0', card: '#FFFFFF', ink: '#101828', muted: '#475467', line: '#E4E1D8', control: '#667085',
  orange: '#FF5A1F', green: '#12B76A', danger: '#D92D20',
  greenText: '#067647', greenTint: '#DCFAE6', dangerText: '#B42318', dangerTint: '#FEE4E2', amberText: '#93370D', amberTint: '#FEF0C7', inkTint: '#EAECF0',
} as const;

/** [foreground, background, minimum ratio, where it is used] */
export const PAIRS: ReadonlyArray<readonly [keyof typeof COLORS, keyof typeof COLORS, number, string]> = [
  ['ink', 'paper', 4.5, 'body text on the page'],
  ['ink', 'card', 4.5, 'text on cards'],
  ['muted', 'paper', 4.5, 'secondary text on the page'],
  ['muted', 'card', 4.5, 'secondary text on cards'],
  ['ink', 'orange', 4.5, 'primary (accept / paid) button label'],
  ['paper', 'ink', 4.5, 'dark button label, header chips'],
  ['card', 'danger', 4.5, 'danger button label'],
  ['ink', 'green', 4.5, 'solid success badge'],
  ['greenText', 'greenTint', 4.5, 'LIVE / PASS tag'],
  ['greenText', 'card', 4.5, 'success text on cards'],
  ['greenText', 'paper', 4.5, 'success text on the page'],
  ['dangerText', 'dangerTint', 4.5, 'refused / FAIL tag'],
  ['dangerText', 'card', 4.5, 'danger text on cards'],
  ['dangerText', 'paper', 4.5, 'danger text on the page'],
  ['amberText', 'amberTint', 4.5, 'RECORDED / TEAM DEMO tag'],
  ['ink', 'inkTint', 4.5, 'neutral tag'],
  ['control', 'paper', 3, 'input and control borders (non-text, 3:1)'],
  ['control', 'card', 3, 'input and control borders on cards (non-text, 3:1)'],
];

const lin = (c: number) => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
export function luminance(hex: string): number {
  const h = hex.replace('#', ''); const n = parseInt(h, 16);
  return 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
}
export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}
