// Screen Lasso privacy guard — pure headless vault floor & user "Never send to AI" matcher.
// Zero Electron imports so main (lasso-ipc), renderer (#lasso overlay / Settings), and
// headless smoke tests share one exact source of truth.

import type { LassoRect, LassoWindowTarget } from './lasso'

export const LASSO_MAX_PRIVATE_APPS = 64
export const LASSO_MAX_PRIVATE_ENTRY_LEN = 80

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
  'keychain access',
  'enpass',
  'roboform',
  'keeper',
  'strongbox',
  'seahorse',
  'kwalletmanager'
])

const VAULT_APP_RE =
  /(?:1password|agilebits|bitwarden|vaultwarden|lastpass|dashlane|nordpass|keepass(?:xc)?|keepersecurity|keeper\s*password|enpass|roboform|strongbox|proton\s*\.?\s*pass|keychain\s*access|com\.apple\.passwords)/i

const VAULT_TITLE_RE =
  /(?:\b(?:bitwarden(?:\s+web)?\s+vault|vaultwarden(?:\s+web)?|google\s+password\s+manager|keeper\s+vault|1password\s+(?:vault|web)|proton\s+pass|dashlane\s+(?:web\s+)?vault|lastpass\s+vault|nordpass\s+vault)\b|(?:chrome|edge|brave|vivaldi|opera):\/\/(?:password-manager|settings\/passwords|wallet\/passwords)|about:logins\b|vault\.bitwarden\.(?:com|eu)|passwords\.google\.com|pass\.proton\.me|app\.dashlane\.com|icloud\.com\/passwords)/i

function fold(text: string): string {
  return (text || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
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
    const trimmed = item.trim().slice(0, LASSO_MAX_PRIVATE_ENTRY_LEN)
    const key = fold(trimmed)
    if (!key || seen.has(key)) continue
    seen.add(key)
    out.push(trimmed)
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
  if (title && VAULT_TITLE_RE.test(title)) {
    return true
  }
  return false
}

/** Match a window against the hardcoded vault floor first, then the user's private list. */
export function classifyPrivateWindow(
  win: Pick<LassoWindowTarget, 'app' | 'title'>,
  privateApps: readonly string[]
): PrivateOverlapHit | null {
  const label = (win.app || win.title || 'Private window').trim().slice(0, 60)
  if (isVaultWindowTarget(win)) {
    return { kind: 'vault', windowLabel: label, matchedRule: 'password manager' }
  }
  const app = fold(win.app)
  const title = fold(win.title)
  for (const entry of privateApps) {
    const needle = fold(entry)
    if (!needle) continue
    if (wordMatch(needle, app) || wordMatch(needle, title)) {
      return { kind: 'private', windowLabel: label, matchedRule: entry.trim() }
    }
  }
  return null
}

function rectsOverlap(a: LassoRect, b: LassoRect, minPx = 4): boolean {
  const xOverlap = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)
  const yOverlap = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)
  return xOverlap >= minPx && yOverlap >= minPx
}

function rectContains(outer: LassoRect, inner: LassoRect): boolean {
  return (
    outer.x <= inner.x &&
    outer.y <= inner.y &&
    outer.x + outer.width >= inner.x + inner.width &&
    outer.y + outer.height >= inner.y + inner.height
  )
}

/**
 * Scan front-to-back on-screen windows overlapping `selection` and return the first
 * password-manager vault or user-listed private window exposed inside the crop.
 *
 * Stops scanning windows completely occluded behind an opaque front window that
 * fully covers `selection` so a buried window behind the active app does not false-block.
 */
export function findPrivateWindowOverlap(
  selection: LassoRect,
  windows: readonly LassoWindowTarget[],
  privateApps: readonly string[]
): PrivateOverlapHit | null {
  for (const win of windows) {
    if (!rectsOverlap(selection, win.rect)) continue
    const hit = classifyPrivateWindow(win, privateApps)
    if (hit) return hit
    if (rectContains(win.rect, selection)) {
      return null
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
