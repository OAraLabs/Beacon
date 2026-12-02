// Live Omarchy Linux theme bridge (pure, tested by omarchy-smoke).
//
// Omarchy writes its active palette to `~/.config/omarchy/current/theme/colors.toml`
// whenever the user switches themes (`Super + Ctrl + T` / `omarchy-theme-set`).
// This module parses that TOML strictly (only valid 6-digit `#RRGGBB` hex literals are
// accepted — never arbitrary CSS strings), classifies light vs. dark by WCAG luminance,
// and derives the Codex CSS custom-property overrides that re-skin Beacon in lockstep
// when the user wears SYSTEMA ("Follow the OS").

export interface OmarchyPalette {
  background: string
  foreground: string
  accent: string
  color0?: string
  color1?: string
  color2?: string
  color3?: string
  color4?: string
  color5?: string
  color6?: string
  color7?: string
  color8?: string
  selectionBackground?: string
}

export interface OmarchyThemeSnapshot {
  isDark: boolean
  vars: Record<string, string>
}

/** Every CSS custom property the Omarchy overlay can touch. Keeping one canonical list
 *  guarantees switching back to any fixed Skin Codex plate leaves zero inline residue. */
export const OMARCHY_CSS_VARS: readonly string[] = [
  '--paper',
  '--node',
  '--ink',
  '--ink2',
  '--ink3',
  '--ink4',
  '--ink5',
  '--ink-soft',
  '--sang',
  '--sang-deep',
  '--sang-soft',
  '--sang-text',
  '--on-sang',
  '--lapis',
  '--lapis-soft',
  '--lapis-text',
  '--online',
  '--online-soft',
  '--online-text',
  '--idle',
  '--idle-text',
  '--line',
  '--line2',
  '--line3',
  '--geo',
  '--geo-strong',
  '--crop',
  '--hover',
  '--nav-active',
  '--dialtrack',
  '--focus-ring'
]

const HEX6_RE = /^#[0-9a-fA-F]{6}$/
const TOML_KV_RE = /^\s*([A-Za-z0-9_]+)\s*=\s*["']([^"'\r\n]+)["']/

export function isHex6(v: string): boolean {
  return HEX6_RE.test(v)
}

export function hexToRgb(hex: string): [number, number, number] | null {
  if (!isHex6(hex)) return null
  return [
    parseInt(hex.slice(1, 3), 16),
    parseInt(hex.slice(3, 5), 16),
    parseInt(hex.slice(5, 7), 16)
  ]
}

export function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (n: number): string =>
    Math.max(0, Math.min(255, Math.round(n)))
      .toString(16)
      .padStart(2, '0')
  return `#${clamp(r)}${clamp(g)}${clamp(b)}`
}

export function mixHex(a: string, b: string, weightB: number): string {
  const ra = hexToRgb(a)
  const rb = hexToRgb(b)
  if (!ra || !rb) return a
  const t = Math.max(0, Math.min(1, weightB))
  return rgbToHex(
    ra[0] + (rb[0] - ra[0]) * t,
    ra[1] + (rb[1] - ra[1]) * t,
    ra[2] + (rb[2] - ra[2]) * t
  )
}

function rgbaOf(hex: string, alpha: number): string {
  const rgb = hexToRgb(hex)
  if (!rgb) return 'transparent'
  return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${alpha})`
}

/** WCAG 2.1 relative luminance in [0, 1]. */
export function relativeLuminance(hex: string): number {
  const rgb = hexToRgb(hex)
  if (!rgb) return 0
  const lin = rgb.map((c) => {
    const s = c / 255
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)
  })
  return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2]
}

export function isDarkHex(hex: string): boolean {
  return relativeLuminance(hex) < 0.22
}

/** Resolve Omarchy's active `colors.toml` path on Linux, or null on other platforms. */
export function omarchyColorsPath(
  platform: string,
  env: Record<string, string | undefined>,
  homeDir: string
): string | null {
  if (platform !== 'linux') return null
  const xdg = (env.XDG_CONFIG_HOME ?? '').trim()
  const base = xdg.length > 0 ? xdg : `${homeDir.replace(/\/+$/, '')}/.config`
  return `${base.replace(/\/+$/, '')}/omarchy/current/theme/colors.toml`
}

/** Parse Omarchy's `colors.toml` strictly. Rejects non-hex values to prevent CSS injection. */
export function parseOmarchyColorsToml(text: string): OmarchyPalette | null {
  const raw: Record<string, string> = {}
  for (const line of text.split(/\r?\n/)) {
    const stripped = line.replace(/#(?![0-9a-fA-F]{6}\b).*$/, '').trim()
    if (!stripped) continue
    const m = TOML_KV_RE.exec(line)
    if (!m) continue
    const key = m[1]
    const val = m[2].trim()
    if (isHex6(val)) {
      raw[key] = val.toLowerCase()
    }
  }

  const background = raw.background
  const foreground = raw.foreground
  if (!background || !foreground) return null

  const accent = raw.accent ?? raw.color4 ?? raw.color6 ?? foreground
  return {
    background,
    foreground,
    accent,
    color0: raw.color0,
    color1: raw.color1,
    color2: raw.color2,
    color3: raw.color3,
    color4: raw.color4,
    color5: raw.color5,
    color6: raw.color6,
    color7: raw.color7,
    color8: raw.color8,
    selectionBackground: raw.selection_background
  }
}

/** Map an Omarchy palette onto Beacon's Codex CSS tokens while preserving legible contrast. */
export function omarchyPaletteToSnapshot(palette: OmarchyPalette): OmarchyThemeSnapshot {
  const dark = isDarkHex(palette.background)
  const paper = palette.background
  const ink = palette.foreground
  const node = mixHex(paper, ink, dark ? 0.06 : 0.04)

  const sang = palette.accent
  const sangDeep = mixHex(sang, dark ? '#000000' : '#000000', dark ? 0.14 : 0.18)
  const sangText = mixHex(sang, ink, dark ? 0.22 : 0.08)
  const onSang = isDarkHex(sang) ? '#f6f1e6' : '#111318'

  const lapis = palette.color4 ?? palette.color6 ?? sang
  const lapisText = mixHex(lapis, ink, dark ? 0.22 : 0.08)

  const online = palette.color2 ?? '#46a98c'
  const onlineText = mixHex(online, ink, dark ? 0.18 : 0.1)

  const idle = palette.color3 ?? mixHex(paper, ink, 0.52)
  const idleText = mixHex(idle, ink, dark ? 0.18 : 0.15)

  const ink2 = mixHex(ink, paper, 0.28)
  const ink3 = mixHex(ink, paper, 0.34)
  const ink4 = mixHex(ink, paper, 0.42)
  const ink5 = mixHex(ink, paper, 0.16)
  const inkSoft = mixHex(ink, paper, 0.08)
  const geo = mixHex(paper, ink, 0.46)
  const geoStrong = mixHex(paper, ink, 0.72)

  return {
    isDark: dark,
    vars: {
      '--paper': paper,
      '--node': node,
      '--ink': ink,
      '--ink2': ink2,
      '--ink3': ink3,
      '--ink4': ink4,
      '--ink5': ink5,
      '--ink-soft': inkSoft,
      '--sang': sang,
      '--sang-deep': sangDeep,
      '--sang-soft': rgbaOf(sang, dark ? 0.15 : 0.12),
      '--sang-text': sangText,
      '--on-sang': onSang,
      '--lapis': lapis,
      '--lapis-soft': rgbaOf(lapis, 0.14),
      '--lapis-text': lapisText,
      '--online': online,
      '--online-soft': rgbaOf(online, 0.14),
      '--online-text': onlineText,
      '--idle': idle,
      '--idle-text': idleText,
      '--line': rgbaOf(ink, dark ? 0.2 : 0.18),
      '--line2': rgbaOf(ink, dark ? 0.12 : 0.11),
      '--line3': rgbaOf(ink, dark ? 0.07 : 0.06),
      '--geo': geo,
      '--geo-strong': geoStrong,
      '--crop': geoStrong,
      '--hover': rgbaOf(sang, dark ? 0.16 : 0.11),
      '--nav-active': rgbaOf(sang, dark ? 0.16 : 0.12),
      '--dialtrack': rgbaOf(ink, 0.16),
      '--focus-ring': `0 0 0 2px ${rgbaOf(sang, 0.55)}`
    }
  }
}
