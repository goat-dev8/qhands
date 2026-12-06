/** The QHands mark: four finger-cords rise from one knot over a lime coin (an open hand, seen from below). Reads at 16, 24 and 32 px. */
export function Mark({ size = 30 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" fill="none" aria-hidden>
      <g stroke="var(--color-ink)" strokeWidth="3.2" strokeLinecap="round">
        <path d="M24 25 C15 22 9 16 7 8" /><path d="M24 25 C21 18 19 11 18 4" /><path d="M24 25 C27 18 29 11 30 4" /><path d="M24 25 C33 22 39 16 41 8" />
      </g>
      <circle cx="24" cy="25" r="4.2" fill="var(--color-paper)" stroke="var(--color-ink)" strokeWidth="2.6" />
      <circle cx="24" cy="36" r="9.5" fill="var(--color-signal)" />
    </svg>
  );
}
