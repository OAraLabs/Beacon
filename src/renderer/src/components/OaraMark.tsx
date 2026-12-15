import { useId } from 'react'

/** OAra Labs ΩA monogram (Brass + Sanguine) using Beacon's theme tokens so it adapts cleanly
 * across all 9 Codex skins (NOX observatory dark, LVX parchment cream, AVRVM, etc.). */
export function OaraMark({ size = 21 }: { size?: number }) {
  const gradId = useId()
  return (
    <svg
      width={size}
      height={size}
      viewBox="17 13 66 73"
      fill="none"
      aria-hidden="true"
      data-testid="oara-brand-mark"
      style={{ flex: 'none', display: 'block' }}
    >
      <defs>
        <linearGradient id={gradId} x1="20" y1="14" x2="80" y2="82" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="var(--geo-strong)" />
          <stop offset="55%" stopColor="var(--ink3)" />
          <stop offset="100%" stopColor="var(--geo)" />
        </linearGradient>
      </defs>
      <g stroke={`url(#${gradId})`} strokeWidth="6" strokeLinecap="butt" strokeLinejoin="miter">
        <path d="M 33.38 66.28 A 27 27 0 1 1 66.62 66.28" />
        <path d="M 33.38 66.28 Q 37.38 76 39.38 80" />
        <path d="M 66.62 66.28 Q 62.62 76 60.62 80" />
        <path d="M 23.38 80 H 43.38" />
        <path d="M 56.62 80 H 76.62" />
        <path d="M 27.38 80 L 50 30 L 72.62 80" />
      </g>
      <circle cx="50" cy="75.5" r="4.2" fill="var(--sang)" />
    </svg>
  )
}
