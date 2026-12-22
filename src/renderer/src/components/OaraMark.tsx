import { useId } from 'react'

/** OAra Labs finalized ΩA crest — warm Brass gradient + Sanguine dot (constant across skins)
 *  with a var(--bg) cutout behind the Ω tips so it stays crisp on dark skins and LVX parchment. */
export function OaraMark({ size = 21 }: { size?: number }) {
  const uid = useId()
  const brassId = `${uid}-brass`
  const sangId = `${uid}-sang`
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 100 100"
      fill="none"
      aria-hidden="true"
      data-testid="oara-brand-mark"
      style={{ flex: 'none', display: 'block' }}
    >
      <defs>
        <linearGradient id={brassId} x1="20%" y1="4%" x2="80%" y2="96%">
          <stop offset="0%" stopColor="var(--mark-brass-0)" />
          <stop offset="52%" stopColor="var(--mark-brass-1)" />
          <stop offset="100%" stopColor="var(--mark-brass-2)" />
        </linearGradient>
        <radialGradient id={sangId} cx="38%" cy="34%" r="65%">
          <stop offset="0%" stopColor="var(--mark-sang-0)" />
          <stop offset="100%" stopColor="var(--mark-sang-1)" />
        </radialGradient>
      </defs>
      <g transform="translate(3, 3) scale(0.94)">
        <path
          d="M 50 24.0 L 13.0 89.4 L 0 89.4 L 0 100 L 36.8 100 L 36.8 89.4 L 21.4 89.4 L 50 39.0 L 78.6 89.4 L 63.2 89.4 L 63.2 100 L 100 100 L 100 89.4 L 87.0 89.4 Z"
          fill={`url(#${brassId})`}
        />
        <path
          d="M 50 0 C 22.8 0, 5.4 18.8, 5.4 44.5 C 5.4 64.6, 16.5 79.4, 33.4 86.2 C 35.6 87.1, 37.3 85.7, 36.6 83.6 C 36.3 82.6, 35.5 81.8, 34.4 81.2 C 23.6 74.2, 17.5 61.2, 17.5 44.5 C 17.5 22.6, 30.8 7.6, 50 7.6 C 69.2 7.6, 82.5 22.6, 82.5 44.5 C 82.5 61.2, 76.4 74.2, 65.6 81.2 C 64.5 81.8, 63.7 82.6, 63.4 83.6 C 62.7 85.7, 64.4 87.1, 66.6 86.2 C 83.5 79.4, 94.6 64.6, 94.6 44.5 C 94.6 18.8, 77.2 0, 50 0 Z"
          fill="none"
          stroke="var(--bg)"
          strokeWidth="2.1"
          strokeLinejoin="round"
        />
        <path
          d="M 50 0 C 22.8 0, 5.4 18.8, 5.4 44.5 C 5.4 64.6, 16.5 79.4, 33.4 86.2 C 35.6 87.1, 37.3 85.7, 36.6 83.6 C 36.3 82.6, 35.5 81.8, 34.4 81.2 C 23.6 74.2, 17.5 61.2, 17.5 44.5 C 17.5 22.6, 30.8 7.6, 50 7.6 C 69.2 7.6, 82.5 22.6, 82.5 44.5 C 82.5 61.2, 76.4 74.2, 65.6 81.2 C 64.5 81.8, 63.7 82.6, 63.4 83.6 C 62.7 85.7, 64.4 87.1, 66.6 86.2 C 83.5 79.4, 94.6 64.6, 94.6 44.5 C 94.6 18.8, 77.2 0, 50 0 Z"
          fill={`url(#${brassId})`}
        />
        <circle cx="50" cy="84.6" r="4.8" fill={`url(#${sangId})`} />
      </g>
    </svg>
  )
}
