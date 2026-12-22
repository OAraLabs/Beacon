// Custom Skins — user- & LLM-authored Beacon themes (pure TypeScript, zero React/Node/Electron).
//
// Security & readability invariants:
//   1. ZERO arbitrary CSS: only strict 6-digit `#RRGGBB` hex colors and closed allowlisted enums
//      (`chrome`, `font`, `radius`) are accepted. Any CSS syntax (`url()`, `rgb()`, `;`, quotes)
//      is rejected by `validateCustomSkin` / `parseCustomSkinJson`.
//   2. WCAG 2.1 contrast auto-repair: every derived text token (`--ink`, `--ink2..5`, `--sang-text`,
//      `--lapis-text`, `--online-text`, `--idle-text`, `--on-sang`, `--c-err-text`) is mathematically
//      verified and gently nudged along lightness until it clears >= 4.5:1 on both `--paper` and
//      `--node` (and accent-tinted pills), so even small local LLMs never produce unreadable UI.
//   3. Single canonical CSS var list (`CUSTOM_SKIN_CSS_VARS`): clearing a custom skin or switching
//      back to any Skin Codex plate strips every inline override with zero residue.

import { hexToRgb, isDarkHex, isHex6, mixHex, relativeLuminance } from './omarchy-theme'
import { FONT_PRESETS, type FontPreset } from './typography'

export const CUSTOM_SKIN_CHROMES = ['codex', 'ios', 'minimal', 'terminal'] as const
export type CustomSkinChrome = (typeof CUSTOM_SKIN_CHROMES)[number]

export const CUSTOM_SKIN_RADII = ['sharp', 'balanced', 'round'] as const
export type CustomSkinRadius = (typeof CUSTOM_SKIN_RADII)[number]

export type CustomSkinFont = FontPreset

export interface CustomSkinSpec {
  id: string
  name: string
  epithet?: string
  chrome: CustomSkinChrome
  font: CustomSkinFont
  radius: CustomSkinRadius
  background: string
  surface?: string
  foreground: string
  accent: string
  secondary?: string
  online?: string
}

export interface CustomSkinSnapshot {
  spec: CustomSkinSpec
  isDark: boolean
  vars: Record<string, string>
}

/** Settings keys (renderer-persisted via existing `window.beacon.settings` — zero new IPC). */
export const CUSTOM_SKINS_KEY = 'custom-skins:v1'
export const ACTIVE_CUSTOM_SKIN_KEY = 'custom-skin-active:v1'
export const MAX_SAVED_CUSTOM_SKINS = 24
export const MAX_CUSTOM_SKIN_JSON_BYTES = 8192

export const CUSTOM_SKIN_CHROME_LABEL: Record<CustomSkinChrome, string> = {
  codex: 'Codex',
  ios: 'Apple / iOS',
  minimal: 'Minimal',
  terminal: 'Terminal'
}

export const CUSTOM_SKIN_RADIUS_LABEL: Record<CustomSkinRadius, string> = {
  sharp: 'Sharp',
  balanced: 'Balanced',
  round: 'Rounded'
}

/** Every CSS custom property a custom skin may set on `document.documentElement`. */
export const CUSTOM_SKIN_CSS_VARS: readonly string[] = [
  '--paper',
  '--bg',
  '--rail',
  '--sidebar',
  '--chrome-ground',
  '--card-surface',
  '--card-hero-surface',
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
  '--rail-active-bg',
  '--dialtrack',
  '--focus-ring',
  '--c-err-text'
]

/** Curated starter custom skins — dogfooded on the exact same JSON schema Prometheus emits. */
export const BUILTIN_CUSTOM_SKINS: readonly CustomSkinSpec[] = [
  {
    id: 'ios-light',
    name: 'iOS Light',
    epithet: 'Clean Apple minimalism · light',
    chrome: 'ios',
    font: 'system',
    radius: 'round',
    background: '#f2f2f7',
    surface: '#ffffff',
    foreground: '#1c1c1e',
    accent: '#0071e3',
    secondary: '#5856d6',
    online: '#248a3d'
  },
  {
    id: 'ios-dark',
    name: 'iOS Dark',
    epithet: 'Clean Apple minimalism · dark',
    chrome: 'ios',
    font: 'system',
    radius: 'round',
    background: '#000000',
    surface: '#1c1c1e',
    foreground: '#f5f5f7',
    accent: '#0a84ff',
    secondary: '#5e5ce6',
    online: '#30d158'
  },
  {
    id: 'minimal-light',
    name: 'Minimal Light',
    epithet: 'Crisp Swiss studio · light',
    chrome: 'minimal',
    font: 'sans',
    radius: 'balanced',
    background: '#fafafa',
    surface: '#ffffff',
    foreground: '#111827',
    accent: '#2563eb',
    secondary: '#4f46e5',
    online: '#15803d'
  },
  {
    id: 'terminal-crt',
    name: 'Phosphor CRT',
    epithet: 'Monospace workstation · dark',
    chrome: 'terminal',
    font: 'mono',
    radius: 'sharp',
    background: '#090e0a',
    surface: '#101912',
    foreground: '#d1fae5',
    accent: '#10b981',
    secondary: '#38bdf8',
    online: '#34d399'
  }
]

const SKIN_ID_RE = /^[a-z0-9][a-z0-9_-]{0,47}$/

function rgbaOf(hex: string, alpha: number): string {
  const rgb = hexToRgb(hex)
  if (!rgb) return 'transparent'
  return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${alpha})`
}

function cleanLabel(raw: unknown, maxLen: number): string {
  if (typeof raw !== 'string') return ''
  let out = ''
  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i)
    if (code >= 32 && code !== 127) out += raw[i]
  }
  return out.replace(/\s+/g, ' ').trim().slice(0, maxLen)
}

export function slugifySkinId(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
  return slug && SKIN_ID_RE.test(slug) ? slug : 'custom-skin'
}

/** WCAG 2.1 contrast ratio in [1, 21]. */
export function contrastRatio(hexA: string, hexB: string): number {
  const l1 = relativeLuminance(hexA)
  const l2 = relativeLuminance(hexB)
  const hi = Math.max(l1, l2)
  const lo = Math.min(l1, l2)
  return (hi + 0.05) / (lo + 0.05)
}

/** Gently nudge `fg` toward white or deep ink until it clears `minRatio` against ALL `backgrounds`. */
export function ensureContrast(fg: string, backgrounds: readonly string[], minRatio = 4.5): string {
  const passes = (candidate: string): boolean => backgrounds.every((bg) => contrastRatio(candidate, bg) >= minRatio)
  if (passes(fg)) return fg

  const avgLum =
    backgrounds.reduce((sum, bg) => sum + relativeLuminance(bg), 0) / Math.max(1, backgrounds.length)
  const primaryAnchor = avgLum < 0.28 ? '#ffffff' : '#0b0e14'
  const fallbackAnchor = primaryAnchor === '#ffffff' ? '#0b0e14' : '#ffffff'

  const search = (anchor: string): string | null => {
    if (!passes(anchor)) return null
    let lo = 0
    let hi = 1
    for (let i = 0; i < 14; i++) {
      const mid = (lo + hi) / 2
      if (passes(mixHex(fg, anchor, mid))) hi = mid
      else lo = mid
    }
    const candidate = mixHex(fg, anchor, hi)
    return passes(candidate) ? candidate : anchor
  }

  const first = search(primaryAnchor)
  if (first) return first
  const second = search(fallbackAnchor)
  if (second) return second
  // Absolute fallback: pick whichever pure extreme maximizes minimum contrast across backgrounds.
  const minFor = (c: string): number => Math.min(...backgrounds.map((bg) => contrastRatio(c, bg)))
  return minFor('#ffffff') >= minFor('#000000') ? '#ffffff' : '#000000'
}

/** Pick crisp foreground (`#ffffff` or `#0b0e14`) for a filled control, nudging the fill only if needed for >= 4.5:1. */
function pairButtonFillAndText(accent: string): { fill: string; onFill: string } {
  const whiteRatio = contrastRatio('#ffffff', accent)
  const darkRatio = contrastRatio('#0b0e14', accent)
  if (whiteRatio >= 4.5 && whiteRatio >= darkRatio) return { fill: accent, onFill: '#ffffff' }
  if (darkRatio >= 4.5 && darkRatio > whiteRatio) return { fill: accent, onFill: '#0b0e14' }
  // Mid-luminance accent (e.g. bright #007aff): choose the closer high-contrast direction with minimal shift.
  if (whiteRatio >= darkRatio) {
    return { fill: ensureContrast(accent, ['#ffffff'], 4.55), onFill: '#ffffff' }
  }
  return { fill: ensureContrast(accent, ['#0b0e14'], 4.55), onFill: '#0b0e14' }
}

/** Validate an arbitrary parsed object into a strict `CustomSkinSpec` (or `null` if invalid). */
export function validateCustomSkin(raw: unknown): CustomSkinSpec | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const o = raw as Record<string, unknown>

  const name = cleanLabel(o.name, 48)
  if (!name) return null

  const background = typeof o.background === 'string' && isHex6(o.background.trim()) ? o.background.trim().toLowerCase() : null
  const foreground = typeof o.foreground === 'string' && isHex6(o.foreground.trim()) ? o.foreground.trim().toLowerCase() : null
  const accent = typeof o.accent === 'string' && isHex6(o.accent.trim()) ? o.accent.trim().toLowerCase() : null
  if (!background || !foreground || !accent) return null

  const surface =
    o.surface === undefined || o.surface === null || o.surface === ''
      ? undefined
      : typeof o.surface === 'string' && isHex6(o.surface.trim())
        ? o.surface.trim().toLowerCase()
        : null
  if (surface === null) return null

  const secondary =
    o.secondary === undefined || o.secondary === null || o.secondary === ''
      ? undefined
      : typeof o.secondary === 'string' && isHex6(o.secondary.trim())
        ? o.secondary.trim().toLowerCase()
        : null
  if (secondary === null) return null

  const online =
    o.online === undefined || o.online === null || o.online === ''
      ? undefined
      : typeof o.online === 'string' && isHex6(o.online.trim())
        ? o.online.trim().toLowerCase()
        : null
  if (online === null) return null

  if (o.chrome !== undefined && o.chrome !== null && typeof o.chrome !== 'string') return null
  const rawChrome = typeof o.chrome === 'string' ? o.chrome.trim().toLowerCase() : ''
  const chrome: CustomSkinChrome =
    rawChrome === ''
      ? 'codex'
      : (CUSTOM_SKIN_CHROMES as readonly string[]).includes(rawChrome)
        ? (rawChrome as CustomSkinChrome)
        : (null as unknown as CustomSkinChrome)
  if (!chrome) return null

  if (o.font !== undefined && o.font !== null && typeof o.font !== 'string') return null
  const rawFont = typeof o.font === 'string' ? o.font.trim().toLowerCase() : ''
  const defaultFont: CustomSkinFont = chrome === 'ios' ? 'system' : chrome === 'terminal' ? 'mono' : 'sans'
  const font: CustomSkinFont =
    rawFont === ''
      ? defaultFont
      : (FONT_PRESETS as readonly string[]).includes(rawFont)
        ? (rawFont as CustomSkinFont)
        : (null as unknown as CustomSkinFont)
  if (!font) return null

  if (o.radius !== undefined && o.radius !== null && typeof o.radius !== 'string') return null
  const rawRadius = typeof o.radius === 'string' ? o.radius.trim().toLowerCase() : ''
  const defaultRadius: CustomSkinRadius = chrome === 'ios' ? 'round' : chrome === 'terminal' ? 'sharp' : 'balanced'
  const radius: CustomSkinRadius =
    rawRadius === ''
      ? defaultRadius
      : (CUSTOM_SKIN_RADII as readonly string[]).includes(rawRadius)
        ? (rawRadius as CustomSkinRadius)
        : (null as unknown as CustomSkinRadius)
  if (!radius) return null

  const rawId = typeof o.id === 'string' ? o.id.trim().toLowerCase() : ''
  const id = rawId && SKIN_ID_RE.test(rawId) ? rawId : slugifySkinId(name)
  const epithet = cleanLabel(o.epithet, 80)

  return {
    id,
    name,
    ...(epithet ? { epithet } : {}),
    chrome,
    font,
    radius,
    background,
    ...(surface ? { surface } : {}),
    foreground,
    accent,
    ...(secondary ? { secondary } : {}),
    ...(online ? { online } : {})
  }
}

/** Parse a fenced ```beacon-skin JSON block strictly. Returns `null` on invalid JSON or schema errors. */
export function parseCustomSkinJson(raw: string): CustomSkinSpec | null {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (!trimmed || trimmed.length > MAX_CUSTOM_SKIN_JSON_BYTES) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(trimmed)
  } catch {
    return null
  }
  return validateCustomSkin(parsed)
}

/** Derive all WCAG-verified Codex CSS variables from a validated `CustomSkinSpec`. */
export function customSkinToSnapshot(spec: CustomSkinSpec): CustomSkinSnapshot {
  const dark = isDarkHex(spec.background)
  const paper = spec.background
  const node = spec.surface ?? mixHex(paper, spec.foreground, dark ? 0.06 : 0.04)
  const rail = mixHex(paper, node, 0.5)
  const surfaces = [paper, node, rail] as const

  const ink = ensureContrast(spec.foreground, surfaces, 7.0)
  const inkSoft = ensureContrast(mixHex(ink, paper, 0.08), surfaces, 6.0)
  const ink2 = ensureContrast(mixHex(ink, paper, 0.24), surfaces, 5.0)
  const ink3 = ensureContrast(mixHex(ink, paper, 0.34), surfaces, 4.6)
  const ink4 = ensureContrast(mixHex(ink, paper, 0.42), surfaces, 4.6)
  const ink5 = ensureContrast(mixHex(ink, paper, 0.16), surfaces, 4.6)

  const { fill: sang, onFill: onSang } = pairButtonFillAndText(spec.accent)
  const sangDeep = mixHex(sang, '#000000', dark ? 0.14 : 0.18)
  const sangSoftAlpha = dark ? 0.16 : 0.12
  const sangSoftComposites = surfaces.map((s) => mixHex(s, sang, sangSoftAlpha))
  const sangText = ensureContrast(spec.accent, [...surfaces, ...sangSoftComposites], 4.6)

  const lapis = spec.secondary ?? spec.accent
  const lapisSoftComposites = surfaces.map((s) => mixHex(s, lapis, 0.14))
  const lapisText = ensureContrast(lapis, [...surfaces, ...lapisSoftComposites], 4.6)

  const online = spec.online ?? (dark ? '#30d158' : '#248a3d')
  const onlineSoftComposites = surfaces.map((s) => mixHex(s, online, 0.14))
  const onlineText = ensureContrast(online, [...surfaces, ...onlineSoftComposites], 4.6)

  const idleBase = mixHex(paper, ink, 0.52)
  const idleText = ensureContrast(idleBase, surfaces, 4.6)

  const errText = ensureContrast(dark ? '#ff6b6b' : '#c62828', [...surfaces, ...sangSoftComposites], 4.6)

  const chromeGround = dark ? mixHex(paper, '#000000', 0.16) : mixHex(paper, ink, 0.04)
  const sidebar = mixHex(paper, node, dark ? 0.35 : 0.45)

  const geo = mixHex(paper, ink, 0.44)
  const geoStrong = mixHex(paper, ink, 0.68)

  return {
    spec,
    isDark: dark,
    vars: {
      '--paper': paper,
      '--bg': paper,
      '--rail': rail,
      '--sidebar': sidebar,
      '--chrome-ground': chromeGround,
      '--card-surface': node,
      '--card-hero-surface': node,
      '--node': node,
      '--ink': ink,
      '--ink2': ink2,
      '--ink3': ink3,
      '--ink4': ink4,
      '--ink5': ink5,
      '--ink-soft': inkSoft,
      '--sang': sang,
      '--sang-deep': sangDeep,
      '--sang-soft': rgbaOf(sang, sangSoftAlpha),
      '--sang-text': sangText,
      '--on-sang': onSang,
      '--lapis': lapis,
      '--lapis-soft': rgbaOf(lapis, 0.14),
      '--lapis-text': lapisText,
      '--online': online,
      '--online-soft': rgbaOf(online, 0.14),
      '--online-text': onlineText,
      '--idle': idleBase,
      '--idle-text': idleText,
      '--line': rgbaOf(ink, dark ? 0.2 : 0.16),
      '--line2': rgbaOf(ink, dark ? 0.12 : 0.1),
      '--line3': rgbaOf(ink, dark ? 0.08 : 0.06),
      '--geo': geo,
      '--geo-strong': geoStrong,
      '--crop': geoStrong,
      '--hover': rgbaOf(sang, dark ? 0.16 : 0.1),
      '--nav-active': rgbaOf(sang, dark ? 0.16 : 0.12),
      '--rail-active-bg': rgbaOf(sang, dark ? 0.16 : 0.11),
      '--dialtrack': rgbaOf(ink, 0.16),
      '--focus-ring': `0 0 0 2px ${rgbaOf(sang, 0.55)}`,
      '--c-err-text': errText
    }
  }
}

/** Parse persisted saved custom skins JSON array, silently dropping invalid entries and capping length. */
export function parseSavedCustomSkins(raw: string | null | undefined): CustomSkinSpec[] {
  if (!raw) return []
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return []
  }
  if (!Array.isArray(parsed)) return []
  const seen = new Set<string>()
  const out: CustomSkinSpec[] = []
  for (const item of parsed) {
    const valid = validateCustomSkin(item)
    if (!valid || seen.has(valid.id)) continue
    seen.add(valid.id)
    out.push(valid)
    if (out.length >= MAX_SAVED_CUSTOM_SKINS) break
  }
  return out
}

/** Full visual equality check across all skin fields (used to distinguish tweaked variants from built-ins). */
export function customSkinsEqual(a: CustomSkinSpec | null | undefined, b: CustomSkinSpec | null | undefined): boolean {
  if (a === b) return true
  if (!a || !b) return false
  return (
    a.id === b.id &&
    a.name === b.name &&
    (a.epithet ?? '') === (b.epithet ?? '') &&
    a.chrome === b.chrome &&
    a.font === b.font &&
    a.radius === b.radius &&
    a.background === b.background &&
    (a.surface ?? '') === (b.surface ?? '') &&
    a.foreground === b.foreground &&
    a.accent === b.accent &&
    (a.secondary ?? '') === (b.secondary ?? '') &&
    (a.online ?? '') === (b.online ?? '')
  )
}

/** Avoid colliding a user-tweaked skin's id with an identical-id built-in preset that has different colors/chrome. */
export function normalizeUserSkinForSave(spec: CustomSkinSpec): CustomSkinSpec {
  const builtin = BUILTIN_CUSTOM_SKINS.find((b) => b.id === spec.id)
  if (!builtin || customSkinsEqual(builtin, spec)) return spec
  const suffixed = `${spec.id.slice(0, 41)}-custom`
  return { ...spec, id: suffixed }
}

/** Insert or replace a custom skin by `id`, moving it to the front and enforcing `MAX_SAVED_CUSTOM_SKINS`. */
export function upsertSavedCustomSkin(list: readonly CustomSkinSpec[], next: CustomSkinSpec): CustomSkinSpec[] {
  const normalized = normalizeUserSkinForSave(next)
  const rest = list.filter((s) => s.id !== normalized.id)
  return [normalized, ...rest].slice(0, MAX_SAVED_CUSTOM_SKINS)
}

/** Remove a saved custom skin by `id`. */
export function removeSavedCustomSkin(list: readonly CustomSkinSpec[], id: string): CustomSkinSpec[] {
  return list.filter((s) => s.id !== id)
}
