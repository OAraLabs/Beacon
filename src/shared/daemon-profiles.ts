// One Beacon, several Prometheus (docs/MULTI-PROMETHEUS.md): which settings belong to Beacon and which to the Prometheus they
// were written for, and what identifies a Prometheus. Pure, small and Electron-free on purpose: other Beacon clients implement
// these rules from the spec, and smoke:daemon-folders walks every settings key in src/ against this table.
//
// No Node/Electron imports (same rule as the rest of src/shared).

import { SAVED_PROMPTS_KEY } from './saved-prompts'
import { LASSO_SETTINGS_KEY } from './lasso'
import { UI_MODE_KEY } from './ui-mode'
import { FONT_PRESET_KEY } from './typography'
import { ACTIVE_CUSTOM_SKIN_KEY, CUSTOM_SKINS_KEY } from './custom-skin'
import { GYM_ADDRESS_KEY } from './gym'
import { ARTIFACT_CDN_SETTING_KEY } from './artifact-runtime'
import { GYM_CONTROL_ADDRESS_KEY } from './gym-control'
import { TODAY_SEEN_KEY } from './today'
import { CREDENTIAL_KIND_KEY } from './model-setup'
import { DRAFT_PREFIX } from './drafts'
import { FIRST_RUN_STRIP_DISMISSED_KEY, LAST_SESSION_KEY } from './chat-home'
import { NOTIFY_PREFS_KEY } from './notification-prefs'
import { FIRST_FLIGHT_DISMISSED_KEY, FIRST_FLIGHT_DONE_KEY, FIRST_FLIGHT_OFFERED_KEY } from './setup-wizard'
import { ONBOARDING_BROWSING_KEY, ONBOARDING_KNOWN_KEY, ONBOARDING_LAN_ASKED_KEY } from './onboarding'
import { PANEL_OPEN_KEY, PANEL_PANE_KEY, PANEL_WIDTH_KEY, SESSION_LIST_WIDTH_SETTING_KEY } from './side-panel'
import { SESSION_GROUPS_SETTING_KEY } from './session-groups'
import { SESSION_PROJECTS_SETTING_KEY, SESSION_UNFILED_SETTING_KEY } from './session-projects'
import { CHAT_PROJECTS_MIGRATED_KEY, CHAT_PROJECTS_SERVED_KEY } from './chat-projects-view'
import { SPLIT_LAYOUT_KEY } from './split-panes'
import { THEME_KEY } from './theme'
import { THEME_INSTANCE_KEY, THEME_SEEDED_KEY } from './theme-instance'
import { CLOSE_MODE_KEY, TRAY_HINT_SHOWN_KEY } from './tray-hint'
import { VOICE_DEVICE_FALLBACK_KEY, VOICE_HANDS_FREE_KEY, VOICE_PTT_KEY } from './voice-prefs'
import { BLACKBOARD_MISSION_KEY, BLACKBOARD_REPO_KEY } from './blackboard'
import { ARMILLA_FRAME_KEY } from './armilla-model'
import { SSH_USERS_STORAGE_KEY } from './tailscale'
import { MACHINE_PICTURES_KEY } from './machine-picture'

/** hello's `fp`: the first 16 hex of the SHA-256 of the instance key, which Prometheus never regenerates. */
export const FP_PATTERN = /^[0-9a-f]{16}$/

export function validFp(fp: unknown): fp is string {
  return typeof fp === 'string' && FP_PATTERN.test(fp)
}

/** A TLS profile's fp needs no question: its pin is the SHA-256 of the SPKI of a certificate over the instance key, and hello's fp
 *  is the first 16 hex of that same digest (docs/MULTI-COMPUTER-v0.4.md §3.2). Null for a plain profile, whose fp only hello says. */
export function fpFromPin(pin: string | null | undefined): string | null {
  return typeof pin === 'string' && /^[0-9a-f]{64}$/.test(pin) ? pin.slice(0, 16) : null
}

/** 'beacon': this Beacon's, whichever Prometheus is open (app.db). 'prometheus': written for one Prometheus, kept in its folder. */
export type SettingScope = 'beacon' | 'prometheus'

/** Per-conversation rows, keyed `<prefix><session id>`: the same list as CacheRepo.SESSION_SETTING_PREFIXES. */
export const PROMETHEUS_SETTING_PREFIXES: readonly string[] = ['title:', 'viewed:', 'pinned:', DRAFT_PREFIX]

/** Whole keys that name that Prometheus's conversations. */
export const PROMETHEUS_SETTING_KEYS: readonly string[] = [
  SESSION_GROUPS_SETTING_KEY,
  SESSION_PROJECTS_SETTING_KEY,
  SESSION_UNFILED_SETTING_KEY,
  CHAT_PROJECTS_MIGRATED_KEY, // whether THIS Prometheus has had the local projects moved to it
  CHAT_PROJECTS_SERVED_KEY, // whether THIS Prometheus has ever been seen serving projects
  LAST_SESSION_KEY,
  SPLIT_LAYOUT_KEY,
  'capture:session', // QuickCapture's last target (a session id)
  TODAY_SEEN_KEY, // when Today was last on screen, for this Prometheus's "since you last looked"
  // The facts about that Prometheus's key (layout 3): which kind of credential it is, and the device role it last answered.
  CREDENTIAL_KIND_KEY,
  'connection.deviceRole', // src/main/index.ts DEVICE_ROLE_KEY
  THEME_INSTANCE_KEY, // the skin chosen on THIS Prometheus (@shared/theme-instance)
  // The Voice panel's local choices for THIS Prometheus (@shared/voice-prefs), kept per Prometheus the way the skin is.
  VOICE_HANDS_FREE_KEY,
  VOICE_PTT_KEY,
  VOICE_DEVICE_FALLBACK_KEY,
  // The Blackboard mission attached to THIS Prometheus (@shared/blackboard).
  BLACKBOARD_REPO_KEY,
  BLACKBOARD_MISSION_KEY,
  MACHINE_PICTURES_KEY // the pictures chosen for THIS Prometheus's devices and home machines (@shared/machine-picture)
]

/** This Beacon's own, whichever Prometheus is open. */
export const BEACON_SETTING_KEYS: readonly string[] = [
  THEME_KEY, // the skin last worn, whichever Prometheus is open: the paint before one is known, and a new one's start
  THEME_SEEDED_KEY, // the one-time copy of that skin into each Prometheus's own
  CLOSE_MODE_KEY,
  TRAY_HINT_SHOWN_KEY,
  NOTIFY_PREFS_KEY,
  PANEL_OPEN_KEY,
  PANEL_PANE_KEY,
  SESSION_LIST_WIDTH_SETTING_KEY,
  FIRST_FLIGHT_OFFERED_KEY,
  FIRST_FLIGHT_DONE_KEY,
  FIRST_FLIGHT_DISMISSED_KEY,
  FIRST_RUN_STRIP_DISMISSED_KEY,
  ONBOARDING_BROWSING_KEY,
  ONBOARDING_KNOWN_KEY,
  ONBOARDING_LAN_ASKED_KEY,
  SAVED_PROMPTS_KEY, // saved prompts are the person's, whichever Prometheus they are talking to
  LASSO_SETTINGS_KEY, // Screen Lasso hotkey and custom presets are this Beacon's local preferences
  UI_MODE_KEY, // everyday or full: how this person likes Beacon
  FONT_PRESET_KEY, // editorial/classic/sans/system/mono: how this person likes Beacon's typography
  CUSTOM_SKINS_KEY, // user's saved custom skins library (Beacon-wide, across Prometheus instances)
  ACTIVE_CUSTOM_SKIN_KEY, // active custom skin overlay (Beacon-wide; cleared when picking a Codex plate)
  ARMILLA_FRAME_KEY, // santucci/keplerian/astrolabe: watchmaker instrument frame for Armilla v2
  'voice:route', // @shared/speech-route VOICE_ROUTE_KEY: which path voice takes on this Mac (the daemon's speech route, or the legacy bridge)
  GYM_ADDRESS_KEY, // where the gym's status is: one gym, whichever Prometheus is open
  ARTIFACT_CDN_SETTING_KEY, // opt-in external CDN libraries for rendered HTML artifacts (default off)
  'beacon:artifacts:viewMode', // ArtifactsPanel Cards | List view preference (localStorage)
  'beacon:skills:viewMode', // SkillsPanel Cards | List view preference (localStorage)
  SSH_USERS_STORAGE_KEY, // Terminal pane per-machine "Connect as" usernames on this computer (usernames only, zero secrets)
  GYM_CONTROL_ADDRESS_KEY, // where the gym's control service is (Promote / Roll back): this Beacon's, whichever Prometheus is open
  'daemons:layout', // src/main/cache/daemon-folders.ts LAYOUT_KEY: app.db's own marker that the folders are in place
  'daemons:active' // src/main/cache/daemon-folders.ts ACTIVE_KEY: which Prometheus Beacon connects to at launch
]

/** Keys that start with one of these are Beacon's: the side panel's width, one row per width group (@shared/side-panel). */
export const BEACON_SETTING_PREFIXES: readonly string[] = [PANEL_WIDTH_KEY]

/** Where a key was classified, or null when it was not (smoke:daemon-folders fails on any such key in src/). */
export function classifiedScope(key: string): SettingScope | null {
  if (PROMETHEUS_SETTING_KEYS.includes(key) || PROMETHEUS_SETTING_PREFIXES.some((p) => key.startsWith(p))) return 'prometheus'
  if (BEACON_SETTING_KEYS.includes(key) || BEACON_SETTING_PREFIXES.some((p) => key.startsWith(p))) return 'beacon'
  return null
}

/** Where a key is kept. A key nobody classified is Beacon's: a preference that survives a switch is the safe mistake, and the
 *  smoke makes sure there is none in src/. */
export function settingScope(key: string): SettingScope {
  return classifiedScope(key) ?? 'beacon'
}
