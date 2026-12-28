import type { ReactNode } from 'react'
import type { MachineKind } from '@shared/machine-picture'

// Line drawings of machines, on a 120×80 grid, 1.4px stroke, currentColor: Icon.tsx's idiom at picture size. Drawn by hand for Beacon:
// no logos, nothing traced from a product photo, nothing loaded. Add a machine by adding its kind in @shared/machine-picture; the
// Record below then asks for its drawing.

const dots = (r: number, at: Array<[number, number]>): ReactNode => at.map(([cx, cy]) => <circle key={`${cx},${cy}`} cx={cx} cy={cy} r={r} />)

const DRAWINGS: Record<MachineKind, ReactNode> = {
  'mac-mini': (
    <>
      <path d="M24 36l12-14h48l12 14" />
      <rect x="24" y="36" width="72" height="24" rx="6" />
      <path d="M36 60v4h48v-4M34 48h5M44 48h5" />
      <circle cx="86" cy="48" r="2" />
    </>
  ),
  'mac-studio': (
    <>
      <path d="M26 28l11-14h46l11 14" />
      <rect x="26" y="28" width="68" height="40" rx="7" />
      <path d="M36 68v3h48v-3M36 56h6M47 56h6M62 56h14" />
      <circle cx="85" cy="56" r="2" />
    </>
  ),
  'mac-pro': (
    <>
      <rect x="38" y="12" width="44" height="58" rx="4" />
      <path d="M44 12V6h32v6M42 70v4M78 70v4" />
      {dots(4, [[48, 23], [60, 23], [72, 23], [54, 33], [66, 33], [48, 43], [60, 43], [72, 43], [54, 53], [66, 53]])}
      {dots(3, [[48, 62], [60, 62], [72, 62]])}
    </>
  ),
  macbook: (
    <>
      <rect x="24" y="9" width="72" height="47" rx="4" />
      <rect x="28" y="13" width="64" height="39" rx="1.5" />
      <path d="M54 13v3h12v-3M12 57h96l-5 7H17zM51 57l2 3h14l2-3" />
    </>
  ),
  imac: (
    <>
      <rect x="20" y="6" width="80" height="52" rx="4" />
      <path d="M20 47h80M52 58l-3 13h22l-3-13M42 71h36" />
    </>
  ),
  'dgx-spark': (
    <>
      <path d="M22 34l10-12h56l10 12" />
      <rect x="22" y="34" width="76" height="28" rx="3" />
      <path d="M31 34v28M89 34v28" />
      <path d="M36 40l5 5 5-5 5 5 5-5 5 5 5-5 5 5 5-5 5 5M36 48l5 5 5-5 5 5 5-5 5 5 5-5 5 5 5-5 5 5M36 56l4 3 6-3 5 3 5-3 5 3 5-3 5 3 5-3 5 3" />
    </>
  ),
  'gpu-tower': (
    <>
      <rect x="34" y="4" width="52" height="70" rx="4" />
      <rect x="40" y="11" width="33" height="56" rx="2" />
      <circle cx="56" cy="25" r="9" />
      <circle cx="56" cy="25" r="2" />
      <path d="M40 42h33M40 52h33" />
      {dots(3, [[50, 47], [62, 47]])}
      <path d="M79 14v4M79 24h.1" />
    </>
  ),
  'gpu-card': (
    <>
      <path d="M9 14v52M9 20h6" />
      <rect x="15" y="20" width="93" height="36" rx="4" />
      {dots(13, [[40, 38], [82, 38]])}
      {dots(3, [[40, 38], [82, 38]])}
      <path d="M40 25v10M53 38H43M40 51V41M27 38h10M82 25v10M95 38H85M82 51V41M69 38h10M30 56v6h36v-6" />
    </>
  ),
  'cloud-gpu': <path d="M38 60a14 14 0 0 1 1-28 21 21 0 0 1 40-3 16 16 0 0 1 4 31z" />,
  'rack-server': (
    <>
      <rect x="16" y="8" width="88" height="19" rx="2" />
      <rect x="16" y="31" width="88" height="19" rx="2" />
      <rect x="16" y="54" width="88" height="19" rx="2" />
      <path d="M24 14v7M30 14v7M36 14v7M42 14v7M24 37v7M30 37v7M36 37v7M42 37v7M24 60v7M30 60v7M36 60v7M42 60v7M58 17h24M58 40h24M58 63h24" />
      {dots(2, [[95, 17], [95, 40], [95, 63]])}
    </>
  ),
  'mini-pc': (
    <>
      <path d="M32 32l9-11h38l9 11" />
      <rect x="32" y="32" width="56" height="32" rx="4" />
      <path d="M39 40h9M39 46h9M55 40h7v5h-7zM66 40h7v5h-7zM39 56h42" />
      <circle cx="81" cy="42" r="2.5" />
    </>
  ),
  'storage-box': (
    <>
      <rect x="30" y="8" width="60" height="62" rx="4" />
      <rect x="36" y="14" width="10" height="42" rx="1" />
      <rect x="49" y="14" width="10" height="42" rx="1" />
      <rect x="62" y="14" width="10" height="42" rx="1" />
      <rect x="75" y="14" width="10" height="42" rx="1" />
      <path d="M41 19v6M54 19v6M67 19v6M80 19v6M38 63h10" />
      <circle cx="80" cy="63" r="2" />
    </>
  ),
  'raspberry-pi': (
    <>
      <rect x="22" y="14" width="74" height="50" rx="4" />
      <rect x="46" y="30" width="17" height="17" rx="1" />
      <path d="M30 20h44M30 23h44" strokeDasharray="1.5 2.5" />
      <rect x="82" y="22" width="18" height="11" />
      <rect x="82" y="38" width="18" height="11" />
      <path d="M34 64v3h9v-3M52 64v3h9v-3" />
      {dots(2, [[27, 58], [76, 58]])}
    </>
  ),
  iphone: (
    <>
      <rect x="43" y="4" width="34" height="71" rx="7" />
      <rect x="46.5" y="7.5" width="27" height="64" rx="4" />
      <path d="M55 13h10M52 30h16M52 36h11M55 68h10" />
    </>
  ),
  ipad: (
    <>
      <rect x="34" y="5" width="52" height="70" rx="5" />
      <rect x="38" y="9" width="44" height="62" rx="2" />
      <path d="M45 22h30M45 29h20M45 42h30M45 49h16" />
    </>
  ),
  'android-phone': (
    <>
      <rect x="43" y="4" width="34" height="71" rx="4" />
      <path d="M46 9h28v61H46zM52 30h16M52 36h11" />
      <circle cx="60" cy="14" r="2" />
    </>
  ),
  'windows-laptop': (
    <>
      <rect x="26" y="10" width="68" height="44" rx="2" />
      <path d="M30 14h60v36H30zM14 58h92v5H14zM26 54v4M94 54v4" />
    </>
  ),
  'smart-glasses': (
    <>
      <rect x="17" y="28" width="36" height="27" rx="10" />
      <rect x="67" y="28" width="36" height="27" rx="10" />
      <path d="M53 37q7-6 14 0M17 35L7 29M103 35l10-6M25 39h15M25 44h10M76 39h15M76 44h10" />
    </>
  ),
  box: (
    <>
      <path d="M60 10l34 15v30L60 70 26 55V25z" />
      <path d="M26 25l34 15 34-15M60 40v30" />
    </>
  )
}

/** Decorative: the words beside it carry the meaning, so a screen reader skips it. */
export function MachinePicture({ kind, width }: { kind: MachineKind; width: number }) {
  return (
    <svg
      viewBox="0 0 120 80"
      width={width}
      height={(width * 2) / 3}
      fill="none"
      stroke="currentColor"
      // 1.4 on the grid, and never thinner than about 0.9px on screen, so the small one in a list row still reads as a line.
      strokeWidth={Math.max(1.4, 108 / width)}
      strokeLinecap="round"
      strokeLinejoin="round"
      data-machine-picture={kind}
      aria-hidden
      focusable="false"
      style={{ display: 'block', flexShrink: 0 }}
    >
      {DRAWINGS[kind]}
    </svg>
  )
}
