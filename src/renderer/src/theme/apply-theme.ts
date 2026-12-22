import { coerceThemeChoice, DEFAULT_THEME, SYSTEM_CHOICE, THEMES, THEME_KEY, type Theme, type ThemeChoice } from '@shared/theme'
import { coerceFontPreset, DEFAULT_FONT_PRESET, FONT_PRESET_KEY, type FontPreset } from '@shared/typography'
import { THEME_INSTANCE_KEY, skinForInstance, type FolderChange } from '@shared/theme-instance'
import { createThemeApplier } from '@shared/theme-applier'
import { OMARCHY_CSS_VARS, type OmarchyThemeSnapshot } from '@shared/omarchy-theme'
import {
  ACTIVE_CUSTOM_SKIN_KEY,
  CUSTOM_SKINS_KEY,
  CUSTOM_SKIN_CSS_VARS,
  customSkinToSnapshot,
  normalizeUserSkinForSave,
  parseCustomSkinJson,
  parseSavedCustomSkins,
  removeSavedCustomSkin,
  upsertSavedCustomSkin,
  type CustomSkinSpec
} from '@shared/custom-skin'
import { syncTitlebarOverlay, syncWcoAttribute } from './window-chrome'

// Codex re-skin — DOM apply + persistence (renderer-only; no new IPC). Flipping `data-theme` on
// <html> swaps every Codex token, so the whole app re-skins at once. Persisted via b.settings.
//
// The choice → plate logic (and its ordering rules) lives in @shared/theme-applier so a smoke can
// drive it headless; this module wires it to the real document and window.beacon. <html> never
// carries data-theme="system" — the tokens have no such block, and putting one there would drop
// every var to the :root fallback and silently wear NOX.

let latestOmarchy: OmarchyThemeSnapshot | null = null
let omarchySubscribed = false
let activeCustomSkin: CustomSkinSpec | null = null
const customSkinListeners = new Set<(spec: CustomSkinSpec | null) => void>()

function notifyCustomSkin(spec: CustomSkinSpec | null): void {
  activeCustomSkin = spec
  for (const cb of customSkinListeners) cb(spec)
}

function clearCustomSkinDom(): void {
  const root = document.documentElement
  for (const name of CUSTOM_SKIN_CSS_VARS) {
    root.style.removeProperty(name)
  }
  root.removeAttribute('data-chrome')
  root.removeAttribute('data-radius')
}

function applyCustomSkinDom(spec: CustomSkinSpec): void {
  applyOmarchyVars(null)
  const snap = customSkinToSnapshot(spec)
  const root = document.documentElement
  root.setAttribute('data-theme', snap.isDark ? 'dark' : 'light')
  if (spec.chrome === 'codex') root.removeAttribute('data-chrome')
  else root.setAttribute('data-chrome', spec.chrome)
  root.setAttribute('data-radius', spec.radius)
  root.setAttribute('data-font', spec.font)
  for (const name of CUSTOM_SKIN_CSS_VARS) {
    const val = snap.vars[name]
    if (val) root.style.setProperty(name, val)
    else root.style.removeProperty(name)
  }
  syncWcoAttribute()
  syncTitlebarOverlay()
}

/** Subscribe to active custom skin changes across this window. */
export function onCustomSkinChange(cb: (spec: CustomSkinSpec | null) => void): () => void {
  customSkinListeners.add(cb)
  return () => {
    customSkinListeners.delete(cb)
  }
}

/** The custom skin currently worn in this window, or null when wearing a Codex plate. */
export function currentCustomSkin(): CustomSkinSpec | null {
  return activeCustomSkin
}

/** Read the user's saved custom skins library from settings. */
export async function listSavedCustomSkins(): Promise<CustomSkinSpec[]> {
  const raw = await window.beacon?.settings.get(CUSTOM_SKINS_KEY).catch(() => null)
  return parseSavedCustomSkins(raw)
}

/** Save or update a custom skin in the user's library. */
export async function saveCustomSkin(spec: CustomSkinSpec): Promise<CustomSkinSpec[]> {
  const existing = await listSavedCustomSkins()
  const next = upsertSavedCustomSkin(existing, spec)
  await window.beacon?.settings.set(CUSTOM_SKINS_KEY, JSON.stringify(next)).catch(() => undefined)
  return next
}

/** Remove a saved custom skin by id (and revert to Codex if it was active). */
export async function deleteSavedCustomSkin(id: string): Promise<CustomSkinSpec[]> {
  const existing = await listSavedCustomSkins()
  const next = removeSavedCustomSkin(existing, id)
  await window.beacon?.settings.set(CUSTOM_SKINS_KEY, JSON.stringify(next)).catch(() => undefined)
  if (activeCustomSkin?.id === id) {
    await clearCustomSkin()
  }
  return next
}

/** Apply a validated custom skin immediately and persist it as active (and optionally save to library). */
export async function applyCustomSkin(spec: CustomSkinSpec, opts?: { save?: boolean }): Promise<CustomSkinSpec> {
  const effective = opts?.save ? normalizeUserSkinForSave(spec) : spec
  applyCustomSkinDom(effective)
  notifyCustomSkin(effective)
  await window.beacon?.settings.set(ACTIVE_CUSTOM_SKIN_KEY, JSON.stringify(effective)).catch(() => undefined)
  if (opts?.save) {
    await saveCustomSkin(effective)
  }
  return effective
}

/** Revert from any active custom skin back to the user's Codex plate + typography preset with zero residue. */
export async function clearCustomSkin(): Promise<Theme> {
  clearCustomSkinDom()
  activeCustomSkin = null
  applyFontPreset(activeFont)
  const choice = applier.currentChoice() ?? DEFAULT_THEME
  const worn = await applier.applyChoice(choice)
  notifyCustomSkin(null)
  await window.beacon?.settings.set(ACTIVE_CUSTOM_SKIN_KEY, '').catch(() => undefined)
  return worn
}

function applyOmarchyVars(snapshot: OmarchyThemeSnapshot | null): void {
  const rootStyle = document.documentElement.style
  for (const name of OMARCHY_CSS_VARS) {
    rootStyle.removeProperty(name)
  }
  if (!snapshot) return
  for (const [name, value] of Object.entries(snapshot.vars)) {
    rootStyle.setProperty(name, value)
  }
}

function syncOmarchyOverlay(): void {
  if (activeCustomSkin) return
  if (applier.currentChoice() === SYSTEM_CHOICE && latestOmarchy) {
    document.documentElement.setAttribute('data-theme', latestOmarchy.isDark ? 'dark' : 'light')
    applyOmarchyVars(latestOmarchy)
  } else {
    applyOmarchyVars(null)
  }
  syncWcoAttribute()
  syncTitlebarOverlay()
}

function ensureOmarchySubscription(): void {
  if (omarchySubscribed) return
  omarchySubscribed = true
  window.beacon?.omarchyTheme
    ?.get()
    .then((snap) => {
      latestOmarchy = snap
      if (applier.currentChoice() === SYSTEM_CHOICE && snap) syncOmarchyOverlay()
    })
    .catch(() => undefined)
  window.beacon?.omarchyTheme?.onChange((snap) => {
    latestOmarchy = snap
    if (activeCustomSkin) return
    if (applier.currentChoice() === SYSTEM_CHOICE) {
      if (snap) {
        syncOmarchyOverlay()
      } else {
        applyOmarchyVars(null)
        void applier.applyChoice(SYSTEM_CHOICE)
      }
    }
  })
}

/** Apply a theme PLATE to the document root, then repaint the OS window buttons to match.
 *
 *  The overlay sync lives HERE rather than in a caller because this is the one function every theme
 *  change passes through — boot (`loadAndApplyTheme`), the picker (`setThemeChoice`), and the OS-flip
 *  subscription all route via it. Putting it at either call site would leave the other one wearing
 *  the previous skin's buttons. */
export function applyTheme(t: Theme): void {
  if (activeCustomSkin) {
    applyCustomSkinDom(activeCustomSkin)
    return
  }
  clearCustomSkinDom()
  document.documentElement.setAttribute('data-theme', t)
  if (applier.currentChoice() === SYSTEM_CHOICE && latestOmarchy) {
    document.documentElement.setAttribute('data-theme', latestOmarchy.isDark ? 'dark' : 'light')
    applyOmarchyVars(latestOmarchy)
  } else {
    applyOmarchyVars(null)
  }
  syncWcoAttribute()
  syncTitlebarOverlay()
}

// Module state lives in the applier: per-renderer, which is right — each window (main, capture, HUD,
// popouts) runs its own copy and wears the same persisted choice.
const applier = createThemeApplier({
  wear: applyTheme,
  worn: () => (document.documentElement.getAttribute('data-theme') as Theme | null) ?? THEMES[0],
  isDark: () => window.beacon?.systemTheme.isDark() ?? Promise.resolve(true),
  onSystemChange: (cb) => window.beacon?.systemTheme.onChange(cb) ?? null,
  persist: async (choice) => {
    // Two places: this Prometheus's own (kept in its folder), and the skin last worn here, which is what a window paints before it
    // knows which Prometheus is open and what a Prometheus with none of its own starts on (@shared/theme-instance).
    await Promise.all([window.beacon?.settings.set(THEME_INSTANCE_KEY, choice), window.beacon?.settings.set(THEME_KEY, choice)].map((p) => p?.catch(() => undefined)))
  }
})

/** The choice this window last loaded/set — 'system' or a plate. null before load. The pickers read
 *  this to show SYSTEMA as worn; the DOM's data-theme only ever shows the resolved plate. */
export function currentThemeChoice(): ThemeChoice | null {
  return applier.currentChoice()
}

/** Read the persisted choice, apply it, return the PLATE actually worn. Defaults to NOX. Call once
 *  on app mount. An old-build-persisted garbage value coerces to the default plate, as before. */
export async function loadAndApplyTheme(): Promise<Theme> {
  await loadAndApplyFont()
  ensureOmarchySubscription()
  // The open Prometheus's own skin, else the skin last worn (an existing Beacon's one skin, or a Prometheus with none yet).
  const [own, last] = await Promise.all([window.beacon?.settings.get(THEME_INSTANCE_KEY).catch(() => null), window.beacon?.settings.get(THEME_KEY).catch(() => null)])
  // Main settles a Prometheus's skin when its folder opens (instance-skin.ts), so its own is there to read; the skin last worn is
  // only the paint when no folder is open yet. The window never writes a skin for a Prometheus it did not pick on.
  const { choice } = skinForInstance(own, last == null ? null : coerceThemeChoice(last))
  const worn = await applier.applyChoice(choice)
  const rawCustom = await window.beacon?.settings.get(ACTIVE_CUSTOM_SKIN_KEY).catch(() => null)
  const savedCustom = rawCustom ? parseCustomSkinJson(rawCustom) : null
  if (savedCustom) {
    applyCustomSkinDom(savedCustom)
    notifyCustomSkin(savedCustom)
  }
  return worn
}

let activeFont: FontPreset = DEFAULT_FONT_PRESET
const fontListeners = new Set<(preset: FontPreset) => void>()

/** Subscribe to typography preset changes (e.g., triggered via Cmd+K while Appearance is open). */
export function onFontPresetChange(cb: (preset: FontPreset) => void): () => void {
  fontListeners.add(cb)
  return () => {
    fontListeners.delete(cb)
  }
}

/** Apply a typography preset to the document root immediately (no reload). */
export function applyFontPreset(preset: FontPreset): void {
  activeFont = preset
  document.documentElement.setAttribute('data-font', preset)
  for (const cb of fontListeners) cb(preset)
}

/** The typography preset currently applied in this window. */
export function currentFontPreset(): FontPreset {
  return coerceFontPreset(document.documentElement.getAttribute('data-font') ?? activeFont)
}

/** Load and apply the persisted typography preset (defaults to 'editorial'). */
export async function loadAndApplyFont(): Promise<FontPreset> {
  const raw = await window.beacon?.settings.get(FONT_PRESET_KEY).catch(() => null)
  const preset = coerceFontPreset(raw)
  activeFont = preset
  if (!activeCustomSkin) {
    applyFontPreset(preset)
  }
  return preset
}

/** Persist and immediately apply a typography preset across this window.
 *  When a custom skin is active, updates that custom skin's font cleanly without clobbering
 *  the user's underlying Codex typography preset. */
export async function setFontPreset(preset: FontPreset): Promise<FontPreset> {
  if (activeCustomSkin) {
    const updated: CustomSkinSpec = { ...activeCustomSkin, font: preset }
    applyCustomSkinDom(updated)
    notifyCustomSkin(updated)
    for (const cb of fontListeners) cb(preset)
    await window.beacon?.settings.set(ACTIVE_CUSTOM_SKIN_KEY, JSON.stringify(updated)).catch(() => undefined)
    return preset
  }
  applyFontPreset(preset)
  await window.beacon?.settings.set(FONT_PRESET_KEY, preset).catch(() => undefined)
  return preset
}

/**
 * Another Prometheus's folder is open (main says so, with that one's skin and whether the OS is dark): wear its skin now, in the
 * same step as the remount, with no question to wait on, so the old Prometheus's skin is never painted over the new one. Main has
 * already kept a new Prometheus's starting skin as its own; a skin missing here (it cannot be) keeps the one showing.
 */
export function wearInstanceTheme(change: FolderChange): void {
  ensureOmarchySubscription()
  if (activeCustomSkin) {
    clearCustomSkinDom()
    activeCustomSkin = null
    applyFontPreset(activeFont)
    notifyCustomSkin(null)
    void window.beacon?.settings.set(ACTIVE_CUSTOM_SKIN_KEY, '').catch(() => undefined)
  }
  const { choice } = skinForInstance(change.theme, applier.currentChoice())
  void applier.applyChoice(choice, change.dark)
  // The skin last worn follows (a Beacon-wide setting, so it can land in no Prometheus's folder).
  void window.beacon?.settings.set(THEME_KEY, choice).catch(() => undefined)
}

/** Persist + apply a theme CHOICE (a plate, or 'system'). Resolves to the plate worn afterwards. */
export async function setThemeChoice(choice: ThemeChoice): Promise<Theme> {
  ensureOmarchySubscription()
  const hadCustom = activeCustomSkin !== null
  if (hadCustom) {
    clearCustomSkinDom()
    activeCustomSkin = null
    applyFontPreset(activeFont)
  }
  const worn = await applier.setThemeChoice(choice)
  if (hadCustom) {
    notifyCustomSkin(null)
    await window.beacon?.settings.set(ACTIVE_CUSTOM_SKIN_KEY, '').catch(() => undefined)
  }
  return worn
}

/** Persist + apply a fixed PLATE. Kept because it is the right call for every existing caller that
 *  picks a plate; 'system' goes through setThemeChoice. */
export async function setTheme(t: Theme): Promise<void> {
  await setThemeChoice(t)
}
