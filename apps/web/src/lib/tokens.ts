/** Design tokens (dark system). The same values are in styles.css; test/tokens.test.ts checks every text/background pair used in the UI for WCAG AA. */
export const COLORS = {
  paper: '#14120E', card: '#1C1A15', raise: '#25221C', ink: '#EDE6D6', muted: '#A89F8E', line: '#3A352C', control: '#7D7565',
  lime: '#D7F25A', green: '#6BD49A', danger: '#F08A6E',
  greenText: '#7FDDA8', greenTint: '#1D2B21', dangerText: '#F4A28C', dangerTint: '#36201A', amberText: '#F2C46B', amberTint: '#322818', inkTint: '#25221C',
} as const;

/** [foreground, background, minimum ratio, where it is used] */
export const PAIRS: ReadonlyArray<readonly [keyof typeof COLORS, keyof typeof COLORS, number, string]> = [
  ['ink', 'paper', 4.5, 'body text on the page'],
  ['ink', 'card', 4.5, 'text on cards'],
  ['ink', 'raise', 4.5, 'text on raised rows and flap digits'],
  ['muted', 'paper', 4.5, 'secondary text on the page'],
  ['muted', 'card', 4.5, 'secondary text on cards'],
  ['lime', 'paper', 4.5, 'accent text and accent flap digits'],
  ['lime', 'raise', 4.5, 'accent digits on flaps'],
  ['paper', 'lime', 4.5, 'primary button label'],
  ['paper', 'ink', 4.5, 'cream button label, testnet chip'],
  ['paper', 'danger', 4.5, 'danger button label'],
  ['paper', 'green', 4.5, 'solid success mark'],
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
