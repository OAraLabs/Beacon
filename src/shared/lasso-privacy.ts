// Screen Lasso privacy guard — pure headless vault floor & user "Never send to AI" matcher.
// Zero Electron imports so main (lasso-ipc), renderer (#lasso overlay / Settings), and
// headless smoke tests share one exact source of truth.

import type { LassoRect, LassoWindowTarget } from './lasso'

export const LASSO_MAX_PRIVATE_APPS = 64
export const LASSO_MAX_PRIVATE_ENTRY_LEN = 80
const MIN_EXPOSED_PX = 4

export interface PrivateOverlapHit {
  kind: 'vault' | 'private'
  windowLabel: string
  matchedRule: string
}

const VAULT_APP_EXACT = new Set([
  '1password',
  'bitwarden',
  'vaultwarden',
  'keepass',
  'keepassxc',
  'lastpass',
  'dashlane',
  'nordpass',
  'proton pass',
  'passwords',
  'passwords and keys',
  'icloud passwords',
  'keychain access',
  'enpass',
  'roboform',
  'keeper',
  'strongbox',
  'seahorse',
  'kwalletmanager'
])

const VAULT_APP_RE =
  /(?:1password|agilebits|bitwarden|vaultwarden|lastpass|dashlane|nordpass|keepass(?:xc)?|keepersecurity|keeper\s+password|enpass|roboform|strongbox|proton(?:\s+|\.)?pass|keychain\s+access|com\.apple\.passwords|passwords\s+and\s+keys|icloud\s+passwords|seahorse|kwalletmanager|gnome-keyring)/i

// A window title is read as segments ("Vaults | Bitwarden Web Vault - Google Chrome"), as in Prometheus
// privacy.py. Vault pages put the vault's name last (or first), so whole segments are compared, never words
// inside one: "Best password manager - Google Search" and "How to use Bitwarden Web Vault - YouTube" are fine.
const TITLE_SPLIT_RE = /\s+[-—–|]\s+|\s*\|\s*/
const BROWSER_NAMES = new Set([
  'google chrome', 'chrome', 'chromium', 'brave', 'microsoft edge', 'edge', 'safari', 'mozilla firefox',
  'firefox', 'vivaldi', 'opera', 'arc'
])
/** A segment that is a vault by itself, as the page's first or last segment. */
const VAULT_NAME_RE =
  /^(?:(?:my\s+)?(?:bitwarden|vaultwarden|dashlane|lastpass|nordpass|keeper|roboform|1password)(?:\s+web)?\s+vault|vaultwarden(?:\s+web)?|zoho\s+vault|icloud\s+passwords|logins\s*(?:&|and)\s*passwords)$/
/** A segment that is a vault only as the page's last segment ("Personal | 1Password"). */
const VAULT_LAST_RE =
  /^(?:(?:(?:google|microsoft)\s+)?password\s+manager|1password(?:\s+web)?|proton(?:\s+|\.)?pass(?:\s+web)?)$/
/** Vendors whose name also ends ordinary pages: a vault only next to a segment naming a vault page. */
const VAULT_VENDOR_RE = /^(?:bitwarden|lastpass|dashlane|nordpass|keeper|roboform)$/
const VAULT_PAGE_RE = /^(?:(?:my\s+)?vaults?|all\s+items|favou?rites|passwords|logins)$/

/** True when a folded window title is a password vault page's own title. */
function isVaultTitle(foldedTitle: string): boolean {
  let segments = foldedTitle.split(TITLE_SPLIT_RE).map((s) => s.trim()).filter((s) => s.length > 0)
  let browser = ''
  for (let i = segments.length - 1; i > 0; i--) {
    if (BROWSER_NAMES.has(segments[i])) {
      // What follows the browser's name is its own (a profile name).
      browser = segments[i]
      segments = segments.slice(0, i)
      break
    }
  }
  if (segments.length === 0) return false
  const first = segments[0]
  const last = segments[segments.length - 1]
  if (VAULT_NAME_RE.test(first) || VAULT_NAME_RE.test(last) || VAULT_LAST_RE.test(last)) return true
  if (browser.includes('firefox') && segments.length === 1 && first === 'passwords') return true
  return VAULT_VENDOR_RE.test(last) && segments.slice(0, -1).some((s) => VAULT_PAGE_RE.test(s))
}

const VAULT_URL_RE =
  /(?:(?:chrome|edge|brave|vivaldi|opera):\/\/(?:password-manager|settings\/passwords|wallet\/passwords)|about:logins\b|(?:vault\.bitwarden\.(?:com|eu)|passwords\.google\.com|pass\.proton\.me|app\.dashlane\.com|icloud\.com\/passwords|(?:my|app|team)\.[a-z0-9-]+\.1password\.(?:com|eu|ca)|my\.1password\.(?:com|eu|ca)))/i

/** Strip combining marks, format/zero-width/bidi chars, and control chars (aligned with lasso-voice-commands). */
function stripControls(text: string): string {
  return (text || '')
    .normalize('NFKD')
    .replace(/[\p{Mn}\p{Cf}\p{Cc}]/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function fold(text: string): string {
  return stripControls(text).toLowerCase()
}

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function wordMatch(needle: string, haystack: string): boolean {
  if (!needle || !haystack) return false
  if (needle === haystack) return true
  const re = new RegExp(`(?<![a-z0-9])${escapeRegex(needle)}(?![a-z0-9])`, 'i')
  return re.test(haystack)
}

/** Normalize and deduplicate user-configured "Never send to AI" app/site keywords. */
export function parsePrivateApps(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const out: string[] = []
  for (const item of raw) {
    if (typeof item !== 'string') continue
    const cleaned = stripControls(item).slice(0, LASSO_MAX_PRIVATE_ENTRY_LEN)
    const key = cleaned.toLowerCase()
    if (!key || seen.has(key)) continue
    seen.add(key)
    out.push(cleaned)
    if (out.length >= LASSO_MAX_PRIVATE_APPS) break
  }
  return out
}

/** True when a window belongs to a hardcoded password-manager vault (always blocked). */
export function isVaultWindowTarget(win: Pick<LassoWindowTarget, 'app' | 'title'>): boolean {
  const app = fold(win.app)
  if (app && (VAULT_APP_EXACT.has(app) || VAULT_APP_RE.test(app))) {
    return true
  }
  const title = fold(win.title)
  if (title && (isVaultTitle(title) || VAULT_URL_RE.test(title))) {
    return true
  }
  return false
}

/** Match a window against the hardcoded vault floor first, then the user's private list. */
export function classifyPrivateWindow(
  win: Pick<LassoWindowTarget, 'app' | 'title'>,
  privateApps: readonly string[]
): PrivateOverlapHit | null {
  const label = stripControls(win.app || win.title || 'Private window').slice(0, 60) || 'Private window'
  if (isVaultWindowTarget(win)) {
    return { kind: 'vault', windowLabel: label, matchedRule: 'password manager' }
  }
  const app = fold(win.app)
  const title = fold(win.title)
  for (const entry of privateApps) {
    const needle = fold(entry)
    if (!needle) continue
    if (wordMatch(needle, app) || wordMatch(needle, title)) {
      return { kind: 'private', windowLabel: label, matchedRule: stripControls(entry) }
    }
  }
  return null
}

function intersectRect(a: LassoRect, b: LassoRect): LassoRect | null {
  const x1 = Math.max(a.x, b.x)
  const y1 = Math.max(a.y, b.y)
  const x2 = Math.min(a.x + a.width, b.x + b.width)
  const y2 = Math.min(a.y + a.height, b.y + b.height)
  const width = x2 - x1
  const height = y2 - y1
  if (width < MIN_EXPOSED_PX || height < MIN_EXPOSED_PX) return null
  return { x: x1, y: y1, width, height }
}

/** Subtract `cover` from `base`, returning up to 4 non-overlapping remaining rectangles. */
function subtractRect(base: LassoRect, cover: LassoRect): LassoRect[] {
  const bx1 = base.x
  const by1 = base.y
  const bx2 = base.x + base.width
  const by2 = base.y + base.height
  const cx1 = Math.max(bx1, cover.x)
  const cy1 = Math.max(by1, cover.y)
  const cx2 = Math.min(bx2, cover.x + cover.width)
  const cy2 = Math.min(by2, cover.y + cover.height)
  if (cx2 <= cx1 || cy2 <= cy1) return [base]

  const out: LassoRect[] = []
  // Top strip
  if (cy1 > by1) out.push({ x: bx1, y: by1, width: bx2 - bx1, height: cy1 - by1 })
  // Bottom strip
  if (by2 > cy2) out.push({ x: bx1, y: cy2, width: bx2 - bx1, height: by2 - cy2 })
  // Left strip (between cy1 and cy2)
  if (cx1 > bx1) out.push({ x: bx1, y: cy1, width: cx1 - bx1, height: cy2 - cy1 })
  // Right strip (between cy1 and cy2)
  if (bx2 > cx2) out.push({ x: cx2, y: cy1, width: bx2 - cx2, height: cy2 - cy1 })
  return out
}

/** True when any >= MIN_EXPOSED_PX x MIN_EXPOSED_PX region of `target` remains uncovered by `covers`. */
function hasExposedArea(target: LassoRect, covers: readonly LassoRect[]): boolean {
  let pieces: LassoRect[] = [target]
  for (const cover of covers) {
    const next: LassoRect[] = []
    for (const p of pieces) {
      for (const rem of subtractRect(p, cover)) {
        if (rem.width >= MIN_EXPOSED_PX && rem.height >= MIN_EXPOSED_PX) {
          next.push(rem)
        }
      }
    }
    if (next.length === 0) return false
    pieces = next
  }
  return pieces.length > 0
}

/**
 * Scan front-to-back on-screen windows overlapping `selection` and return the first
 * password-manager vault or user-listed private window that has an uncovered patch
 * exposed inside `selection`.
 *
 * Invisible windows (alpha <= 0) are skipped. Each opaque normal front window
 * (alpha >= 1 and layer === 0) adds its overlap to `opaqueCovers`, and a private/vault
 * window behind it only blocks when its own intersection with `selection` is NOT
 * completely covered by the opaque front windows above it (even if `selection` is
 * larger than the covering window).
 */
export function findPrivateWindowOverlap(
  selection: LassoRect,
  windows: readonly LassoWindowTarget[],
  privateApps: readonly string[]
): PrivateOverlapHit | null {
  const opaqueCovers: LassoRect[] = []
  for (const win of windows) {
    if (typeof win.alpha === 'number' && win.alpha <= 0) continue
    const overlap = intersectRect(selection, win.rect)
    if (!overlap) continue
    const hit = classifyPrivateWindow(win, privateApps)
    if (hit) {
      if (hasExposedArea(overlap, opaqueCovers)) {
        return hit
      }
      continue
    }
    const isOpaqueNormal = (win.alpha ?? 1) >= 1 && (win.layer ?? 0) === 0
    if (isOpaqueNormal) {
      opaqueCovers.push(overlap)
      if (!hasExposedArea(selection, opaqueCovers)) {
        return null
      }
    }
  }
  return null
}

export function formatPrivateBlockMessage(hit: PrivateOverlapHit): string {
  if (hit.kind === 'vault') {
    return `Blocked: selection overlaps a password manager (${hit.windowLabel}). Password vaults are never sent to a model — Copy and Save PNG still stay local.`
  }
  return `Blocked: selection overlaps "${hit.matchedRule}" (${hit.windowLabel}) on your "Never send to AI" list — Copy and Save PNG still stay local.`
}
