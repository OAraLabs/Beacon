// "What it can touch" (Integrations → Home): the logic of the screen — pure (no React, no Node), so a smoke
// can hold it still. Contract: docs/HA-UI-DATA-CONTRACT.md §3.2.
//
// BEACON RENDERS, THE DAEMON DECIDES. Everything here comes from new operator-only /api/home/* routes
// (the daemon composes them from the Home Assistant server) and the existing approval-grants routes.
// Beacon never calls Home Assistant. Its only writes are "Ask once" on or off for one device, and Revoke.
//
// Two floors, both toward asking more: a tier Beacon does not recognise (or a device the daemon says is
// unclassified) is shown Sensitive, and a Critical device is read only whatever else the payload says.

import { homeLinkOrNull } from './home-link'
import { coerceTier, tierPresentation, type HomeTier } from './home-approval'
import { homeExtensionBase } from './home-capability'

/** Who is shown the Home row: an owner, or a Beacon that cannot tell (shown everything, as elsewhere). An approved (limited)
 *  device never sees it, and until the role is known (undefined) the row waits instead of flashing. */
export function showHomeFor(role: 'owner' | 'limited' | null | undefined): boolean {
  return role === 'owner' || role === null
}

/** The Home row: the owner's, and only on a Prometheus that advertises Home (@shared/home-capability). Nobody is shown a row that opens on an error. */
export function homeEntryVisible(role: 'owner' | 'limited' | null | undefined, capable: boolean): boolean {
  return capable && showHomeFor(role)
}

// Every Home route is under the extension Prometheus offers Home through (@shared/home-capability): status and control are
// Prometheus's own routes for any extension; devices, activity and actions are the extension's /v1/ reads, proxied.
export const homeStatusPath = (ext: string): string => `${homeExtensionBase(ext)}/status`
export const homeDevicesPath = (ext: string): string => `${homeExtensionBase(ext)}/v1/devices`
export const homeControlIntentPath = (ext: string): string => `${homeExtensionBase(ext)}/control/intent`
export const homeControlConfirmPath = (ext: string): string => `${homeExtensionBase(ext)}/control/confirm`
export const GRANTS_PATH = '/api/approvals/grants'

export const askOnceIntentBody = (
  deviceId: string,
  enabled: boolean
): { action: 'set_ask_once'; device_id: string; enabled: boolean } => ({
  action: 'set_ask_once',
  device_id: deviceId,
  enabled
})
export const askOnceConfirmBody = (
  intentId: string,
  planSha256: string
): { intent_id: string; plan_sha256: string } => ({
  intent_id: intentId,
  plan_sha256: planSha256
})
export const revokePath = (grantId: string): string => `${GRANTS_PATH}/${encodeURIComponent(grantId)}`

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const str = (v: unknown): string | null => (typeof v === 'string' && v.length > 0 ? v : null)
const isTier = (v: unknown): v is HomeTier => v === 'ordinary' || v === 'sensitive' || v === 'critical'

// ── the connection line ──────────────────────────────────────────────────────

export type HomeConnState = 'connected' | 'degraded' | 'unreachable' | 'auth_failed' | 'not_configured'

export interface HomeStatus {
  state: HomeConnState
  deviceCount: number | null
  /** The daemon's sentence, in words. Shown verbatim. */
  detail: string
  checkedAt: number | null
  /** Where "Open in Home Assistant" goes. A web address or nothing. */
  openUrl: string | null
}

const STATE_WORDS: Record<HomeConnState, string> = {
  connected: 'Connected to Home Assistant',
  degraded: 'Home Assistant is answering with problems',
  unreachable: 'Home Assistant did not answer',
  auth_failed: 'Home Assistant refused the saved access',
  not_configured: 'Home Assistant is not set up on this Prometheus yet'
}

export function coerceStatus(raw: unknown): HomeStatus | undefined {
  if (!isObj(raw)) return undefined
  const known = raw.state === 'connected' || raw.state === 'degraded' || raw.state === 'unreachable' || raw.state === 'auth_failed' || raw.state === 'not_configured'
  // A state Beacon does not know is never shown as connected.
  const state: HomeConnState = known ? (raw.state as HomeConnState) : 'unreachable'
  return {
    state,
    deviceCount: typeof raw.device_count === 'number' && Number.isFinite(raw.device_count) ? raw.device_count : null,
    detail: str(raw.detail) ?? STATE_WORDS[state],
    checkedAt: typeof raw.checked_at === 'number' && Number.isFinite(raw.checked_at) ? raw.checked_at : null,
    openUrl: homeLinkOrNull(raw.open_url)
  }
}

/** "Connected to Home Assistant · 42 devices", or the specific failure in the daemon's words. */
export function statusLine(s: HomeStatus): string {
  if (s.state !== 'connected' || s.deviceCount === null) return s.detail
  return `${s.detail} · ${s.deviceCount} device${s.deviceCount === 1 ? '' : 's'}`
}

export function statusTone(s: HomeStatus): 'ok' | 'warn' | 'error' {
  return s.state === 'connected' ? 'ok' : s.state === 'degraded' ? 'warn' : 'error'
}

const CODES = new Set(['operator_only', 'control_not_configured', 'extension_not_found', 'extension_path_not_allowed', 'extension_unavailable', 'extension_error', 'critical_device', 'ha_unavailable', 'device_not_found'])

/** The refusal code Prometheus's extension routes put in a body's `error` field (`{"error": "<code>"}`), read from the error text, or
 *  null. Only that field: a code word inside an echoed device id or the route says nothing. */
function extensionCode(msg: string): string | null {
  const m = msg.match(/"error"\s*:\s*"([a-z_]+)"/)
  return m && CODES.has(m[1]) ? m[1] : null
}

/** Did this error come with an HTTP status (anywhere in it: the IPC wrapper puts words before it)? Then it carries a route and a body. */
const hasHttp = (msg: string): boolean => /\bHTTP \d{3}\b/.test(msg)

const NOT_ANSWERING = 'The Home extension on this Prometheus is not answering properly.'
const HA_UNREACHABLE = 'The Home extension cannot reach Home Assistant right now.'

/**
 * Why the screen could not load, in words. Never a blank. Prometheus's own refusals are told apart by their code: a 403
 * operator_only is "not an owner", a 404 extension_not_found is "no Home here (any more)". Anything else from the extension
 * (a 401 or 403 it gave Prometheus, a path its manifest does not allow, a 502/503) is the extension not answering properly,
 * never "this Beacon's key was refused": Beacon's key was accepted, or Prometheus would not have asked the extension at all.
 */
export function unavailableLine(err: unknown): { kind: 'unsupported' | 'forbidden' | 'error'; text: string } {
  const msg = String(err instanceof Error ? err.message : err ?? '')
  const code = extensionCode(msg)
  if (code === 'operator_only') return { kind: 'forbidden', text: 'Only an owner device can see this.' }
  if (code === 'extension_not_found') return { kind: 'unsupported', text: 'This Prometheus has no Home Assistant support.' }
  if (code === 'extension_path_not_allowed') return { kind: 'error', text: 'The Home extension on this Prometheus is not set up to share this.' }
  if (code === 'ha_unavailable') return { kind: 'error', text: HA_UNREACHABLE }
  if (code) return { kind: 'error', text: NOT_ANSWERING }
  // A 404 from one of the extension's own reads (under /v1/) is that extension not offering it, not Prometheus lacking Home.
  if (/HTTP 404\b/.test(msg)) return /\/v1\//.test(msg)
    ? { kind: 'error', text: 'The Home extension on this Prometheus does not offer this.' }
    : { kind: 'unsupported', text: 'This Prometheus has no Home Assistant support.' }
  if (/HTTP (401|403|5\d\d)\b/.test(msg)) return { kind: 'error', text: NOT_ANSWERING }
  return { kind: 'error', text: msg && !hasHttp(msg) ? `Couldn't read Home: ${msg.slice(0, 160)}` : "Couldn't read Home." }
}

/** Why Ask once or Revoke did not go through, in words. The same rule as a failed read: said, never swallowed, and never the raw route and body. */
export function writeFailureLine(err: unknown, kind: 'ask-once' | 'revoke' = 'revoke'): string {
  const msg = String(err instanceof Error ? err.message : err ?? '')
  const code = extensionCode(msg)
  if (code === 'critical_device' || (/HTTP 409\b/.test(msg) && /critical_device/.test(msg))) return 'That device is read only, so it cannot be changed here.'
  if (code === 'operator_only') return 'Only an owner device can change this.'
  if (code === 'control_not_configured') return 'Home control is not set up on this Prometheus, so this cannot be changed from Beacon.'
  if (code === 'extension_not_found') return 'This Prometheus no longer offers Home. Nothing was changed.'
  if (code === 'ha_unavailable') return `${HA_UNREACHABLE} Nothing was changed.`
  if (code === 'device_not_found') return 'Home Assistant no longer has that device. Nothing was changed; the list will refresh.'
  if (code) return `${NOT_ANSWERING} Nothing was changed.`
  if (kind === 'ask-once') {
    // The extension's own refusal of a confirm (expired, already used, the plan changed) has no code Prometheus knows.
    if (/HTTP (404|409|410|412|422)\b/.test(msg)) return 'That took too long or the device changed meanwhile. Nothing was changed; try again.'
    if (/HTTP (401|403|5\d\d)\b/.test(msg)) return `${NOT_ANSWERING} Nothing was changed.`
  } else {
    if (/HTTP 403\b/.test(msg)) return 'Only an owner device can change this.'
    if (/HTTP 404\b/.test(msg)) return 'That is already gone. The list will refresh.'
  }
  return msg && !hasHttp(msg) ? `That didn't go through: ${msg.slice(0, 160)}` : "That didn't go through."
}

/**
 * Ask once is two steps: the extension plans the change (intent), and Beacon confirms that plan by its hash. The person
 * confirmed ONE action on ONE device in ONE direction, so a plan that SAYS it is another action, another device or the other way
 * is not confirmed. The contract does not require the plan to echo them (Prometheus passes the extension's intent through
 * unchecked), so a plan that says nothing is confirmed on its id and hash alone: this catches a plan that contradicts the
 * request, not one that keeps quiet. Returns the confirm body, or why not.
 */
export function askOnceConfirmFrom(
  intent: unknown,
  deviceId: string,
  enabled: boolean
): { ok: true; body: { intent_id: string; plan_sha256: string } } | { ok: false; why: string } {
  if (!isObj(intent) || typeof intent.intent_id !== 'string' || !intent.intent_id || typeof intent.plan_sha256 !== 'string' || !intent.plan_sha256) {
    return { ok: false, why: `${NOT_ANSWERING} Nothing was changed.` }
  }
  const plan = isObj(intent.plan) ? intent.plan : intent
  const dev = plan.device_id
  const en = plan.enabled
  const act = plan.action
  if ((act !== undefined && act !== 'set_ask_once') || (dev !== undefined && dev !== deviceId) || (en !== undefined && en !== enabled)) {
    return { ok: false, why: 'The Home extension planned a different change from the one you confirmed, so it was not made.' }
  }
  return { ok: true, body: askOnceConfirmBody(intent.intent_id, intent.plan_sha256) }
}

/** Did a 2xx confirm actually apply? A body that says otherwise (`ok: false`, or a status like rejected/expired/failed) is a no. */
export function askOnceApplied(raw: unknown): boolean {
  if (!isObj(raw)) return true
  if (raw.ok === false) return false
  const st = typeof raw.status === 'string' ? raw.status.toLowerCase() : null
  return !(st && /^(rejected|refused|expired|failed|error|denied|mismatch)$/.test(st))
}

// ── devices ──────────────────────────────────────────────────────────────────

export interface TouchDevice {
  id: string
  name: string
  room: string | null
  kind: string | null
  state: string | null
  /** The tier SHOWN: Sensitive for an unclassified device. */
  tier: HomeTier
  unclassified: boolean
  relaxed: boolean
  openUrl: string | null
}

export function coerceDevices(raw: unknown): { updatedAt: number | null; devices: TouchDevice[] } | undefined {
  if (!isObj(raw) || !Array.isArray(raw.devices)) return undefined
  const devices: TouchDevice[] = []
  for (const r of raw.devices) {
    if (!isObj(r)) continue
    const id = str(r.id)
    const name = str(r.name)
    if (!id || !name) continue
    const unclassified = r.tier_source === 'unclassified' || !isTier(r.tier)
    devices.push({
      id,
      name,
      room: str(r.room),
      kind: str(r.kind),
      state: str(r.state),
      tier: unclassified ? 'sensitive' : coerceTier(r.tier),
      unclassified,
      relaxed: r.relaxed === true,
      openUrl: homeLinkOrNull(r.open_url)
    })
  }
  return { updatedAt: typeof raw.updated_at === 'number' && Number.isFinite(raw.updated_at) ? raw.updated_at : null, devices }
}

export type TierFilter = 'all' | HomeTier

export function filterDevices(devices: TouchDevice[], f: { query: string; tier: TierFilter }): TouchDevice[] {
  const q = f.query.trim().toLowerCase()
  return devices.filter(
    (d) => (f.tier === 'all' || d.tier === f.tier) && (q === '' || d.name.toLowerCase().includes(q) || (d.room ?? '').toLowerCase().includes(q))
  )
}

export const NO_ROOM = 'No room'

export function groupByRoom(devices: TouchDevice[]): { room: string | null; label: string; devices: TouchDevice[] }[] {
  const by = new Map<string | null, TouchDevice[]>()
  for (const d of devices) by.set(d.room, [...(by.get(d.room) ?? []), d])
  return [...by.entries()]
    .sort(([a], [z]) => (a === null ? 1 : z === null ? -1 : a.localeCompare(z, undefined, { sensitivity: 'base' })))
    .map(([room, ds]) => ({ room, label: room ?? NO_ROOM, devices: [...ds].sort((a, z) => a.name.localeCompare(z.name, undefined, { sensitivity: 'base' })) }))
}

export interface DeviceRowView {
  id: string
  name: string
  tier: HomeTier
  tierWord: string
  stateText: string
  /** Critical: a lock and "Read only". The tier cannot be changed here. */
  readOnly: boolean
  /** A line under the row (an unclassified device says it is treated as Sensitive). */
  note: string | null
  /** 'offer' = can be relaxed to Ask once; 'on' = Ask once is on and can be undone; null = nothing to offer. */
  askOnce: 'offer' | 'on' | null
  openUrl: string | null
}

export const UNCLASSIFIED_NOTE = 'Not classified yet, so treated as Sensitive.'

export function deviceRowView(d: TouchDevice): DeviceRowView {
  const readOnly = d.tier === 'critical'
  return {
    id: d.id,
    name: d.name,
    tier: d.tier,
    tierWord: tierPresentation(d.tier).word,
    stateText: d.state ?? 'state unknown',
    readOnly,
    note: d.unclassified ? UNCLASSIFIED_NOTE : null,
    askOnce: d.tier === 'sensitive' ? (d.relaxed ? 'on' : 'offer') : null,
    openUrl: d.openUrl
  }
}

/** The confirmation for Ask once, naming the device. It grants nothing by itself. */
export function askOnceDialog(d: Pick<TouchDevice, 'name'>, enabled: boolean): { title: string; body: string; confirmLabel: string } {
  return enabled
    ? {
        title: `Ask once for ${d.name}?`,
        body: `Next time Prometheus wants to change ${d.name}, you'll be offered "Always allow" as well as "Approve once". Nothing is allowed until you choose it.`,
        confirmLabel: 'Turn on Ask once'
      }
    : {
        title: `Ask every time for ${d.name}?`,
        body: `"Always allow" will no longer be offered for ${d.name}. A permission you already gave stays until you revoke it under Always allowed.`,
        confirmLabel: 'Ask every time'
      }
}

// ── the "Always allowed" list ────────────────────────────────────────────────

export interface GrantDevice {
  id: string
  name: string
  room: string | null
}

export interface HomeGrantRow {
  id: string
  tool: string
  tier: HomeTier
  describes: string
  /** Named devices, the whole tier, or null when the daemon sent no home details (an older one). */
  devices: GrantDevice[] | 'all_in_tier' | null
  /** A `tool_target` grant's target (Prometheus's grant `value`): the one device id it covers, named from the device list. */
  targetId: string | null
  createdAt: number | null
}

/** The tier a Home control tool belongs to, or null if this is not one (`mcp__{server}__ha_control_ordinary`). */
export function homeGrantTier(tool: string): HomeTier | null {
  const m = /(?:^|__)ha_control_(ordinary|sensitive)$/.exec(tool)
  return m ? (m[1] as HomeTier) : null
}

function coerceGrantDevices(home: unknown): HomeGrantRow['devices'] {
  if (!isObj(home)) return null
  if (home.devices === 'all_in_tier') return 'all_in_tier'
  if (!Array.isArray(home.devices)) return null
  const out: GrantDevice[] = []
  for (const d of home.devices) {
    if (!isObj(d)) continue
    const id = str(d.id)
    const name = str(d.name)
    if (id && name) out.push({ id, name, room: str(d.room) })
  }
  return out
}

/** Only the grants for Home control tools, from GET /api/approvals/grants. A grant with no id is kept (it is still a permission) but cannot be revoked. */
export function coerceGrants(raw: unknown): HomeGrantRow[] {
  if (!Array.isArray(raw)) return []
  const out: HomeGrantRow[] = []
  for (const g of raw) {
    if (!isObj(g)) continue
    const tool = str(g.tool)
    const tier = tool ? homeGrantTier(tool) : null
    if (!tool || !tier) continue
    out.push({
      id: str(g.id) ?? '',
      tool,
      tier,
      describes: str(g.describes) ?? tool,
      devices: coerceGrantDevices(g.home),
      targetId: g.kind === 'tool_target' ? str(g.value) : null,
      createdAt: typeof g.created_at === 'number' && Number.isFinite(g.created_at) ? g.created_at * 1000 : null
    })
  }
  return out
}

export interface GrantRowView {
  id: string
  tier: HomeTier
  tierWord: string
  describes: string
  devicesLabel: string | null
  canRevoke: boolean
  createdAt: number | null
}

/** One grant as a row. Without home details on the grant, a `tool_target` grant is named from the device list when that device is in it. */
export function grantRowView(g: HomeGrantRow, devices: readonly TouchDevice[] | null = null): GrantRowView {
  const tierWord = tierPresentation(g.tier).word
  const target = g.targetId && devices ? devices.find((d) => d.id === g.targetId) : undefined
  const label =
    g.devices === 'all_in_tier'
      ? `Every ${tierWord} device`
      : g.devices && g.devices.length > 0
        ? g.devices.map((d) => (d.room ? `${d.name} · ${d.room}` : d.name)).join(', ')
        : target
          ? (target.room ? `${target.name} · ${target.room}` : target.name)
          : null
  return { id: g.id, tier: g.tier, tierWord, describes: g.describes, devicesLabel: label, canRevoke: g.id !== '', createdAt: g.createdAt }
}

/** The confirmation for Revoke: what is being revoked (the daemon's own description), and what happens next. */
export function revokeDialog(g: HomeGrantRow): { title: string; body: string; confirmLabel: string } {
  const v = grantRowView(g)
  return {
    title: v.devicesLabel ? `Revoke Always allow for ${v.devicesLabel}?` : 'Revoke this permission?',
    body: `${v.describes}\n\nPrometheus will ask you again.`,
    confirmLabel: 'Revoke'
  }
}
