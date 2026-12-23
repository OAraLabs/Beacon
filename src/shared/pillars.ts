// Pillars settings contract (v1, 2026-12-23): shared capability check, paths, DTO parsers,
// plain-English copy, and update helpers. Pure TypeScript — no React, no Node/Electron imports —
// shared by ConnectionManager, pillars-capability-store, ConfigPanel, PillarsTab, and pillars-smoke.

export const PILLARS_CAPABILITY = 'pillars'
export const PILLARS_LIST_PATH = '/api/pillars'

export type PillarMode = 'off' | 'watch' | 'help'
export const PILLAR_MODES: readonly PillarMode[] = ['off', 'watch', 'help']

export type PillarState =
  | 'not_set_up'
  | 'off'
  | 'idle'
  | 'starting'
  | 'running'
  | 'stopped_after_errors'

const VALID_MODES = new Set<string>(PILLAR_MODES)
const VALID_STATES = new Set<string>([
  'not_set_up',
  'off',
  'idle',
  'starting',
  'running',
  'stopped_after_errors'
])

const PILLAR_ID_RE = /^[a-z0-9](?:[a-z0-9_-]{0,62}[a-z0-9])?$/

export interface PillarDecisionStats {
  decisions: number
  picked: number
  used: number
}

export interface PillarGuardStats {
  checked: number
  flagged: number
}

export interface PillarStatsDTO {
  window_days: number
  since: number | null
  skills: PillarDecisionStats | null
  tools: PillarDecisionStats | null
  guard: PillarGuardStats | null
  median_ms: number | null
  errors: number
}

export interface PillarDTO {
  id: string
  name: string
  mode: PillarMode
  modes_available: PillarMode[]
  state: PillarState
  state_detail: string | null
  version: string | null
  model: string | null
  local_only: boolean
  reads_messages: boolean
  applies: string
  stats: PillarStatsDTO | null
}

export interface PillarPatch {
  mode?: PillarMode
  reads_messages?: boolean
}

export type PillarErrorCode =
  | 'not_set_up'
  | 'mode_unavailable'
  | 'not_found'
  | 'bad_request'
  | 'unauthorized'
  | 'forbidden'
  | 'network'
  | 'unknown'

export interface PillarErrorInfo {
  code: PillarErrorCode
  message: string
}

/**
 * Whether the connected Prometheus advertised `pillars` in its `subscribed` reply's
 * `server_capabilities`. Fail-closed: missing, empty, or malformed payloads return `false`.
 */
export function advertisesPillars(subscribedPayload: unknown): boolean {
  if (!subscribedPayload || typeof subscribedPayload !== 'object') return false
  const caps = (subscribedPayload as { server_capabilities?: unknown }).server_capabilities
  return Array.isArray(caps) && caps.includes(PILLARS_CAPABILITY)
}

/** Validate a pillar id before building its PUT path. */
export function isValidPillarId(id: string): boolean {
  return typeof id === 'string' && PILLAR_ID_RE.test(id)
}

/** PUT /api/pillars/{id} — rejects unsafe ids so traversal or path injection can never occur. */
export function pillarUpdatePath(id: string): string {
  const clean = typeof id === 'string' ? id.trim() : ''
  if (!isValidPillarId(clean)) throw new Error(`invalid pillar id: ${String(id)}`)
  return `${PILLARS_LIST_PATH}/${encodeURIComponent(clean)}`
}

/**
 * Build the strict PUT body allowed by contract v1: ONLY `mode` and/or `reads_messages`.
 * Never accepts or forwards a program command line or any unknown field.
 */
export function buildPillarPatch(patch: PillarPatch): Record<string, unknown> {
  const body: Record<string, unknown> = {}
  if (patch.mode !== undefined) {
    if (!VALID_MODES.has(patch.mode)) throw new Error(`invalid pillar mode: ${String(patch.mode)}`)
    body.mode = patch.mode
  }
  if (patch.reads_messages !== undefined) {
    if (typeof patch.reads_messages !== 'boolean') {
      throw new Error('reads_messages must be a boolean')
    }
    body.reads_messages = patch.reads_messages
  }
  if (Object.keys(body).length === 0) {
    throw new Error('pillar update requires mode and/or reads_messages')
  }
  return body
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

const asNonNegInt = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : null

const asOptString = (v: unknown): string | null =>
  typeof v === 'string' && v.trim().length > 0 ? v.trim() : null

function parseDecisionStats(raw: unknown): PillarDecisionStats | null {
  if (!isRecord(raw)) return null
  const decisions = asNonNegInt(raw.decisions)
  const picked = asNonNegInt(raw.picked)
  const used = asNonNegInt(raw.used)
  if (decisions === null || picked === null || used === null) return null
  return { decisions, picked, used }
}

function parseGuardStats(raw: unknown): PillarGuardStats | null {
  if (!isRecord(raw)) return null
  const checked = asNonNegInt(raw.checked)
  const flagged = asNonNegInt(raw.flagged)
  if (checked === null || flagged === null) return null
  return { checked, flagged }
}

function parseStats(raw: unknown): PillarStatsDTO | null {
  if (raw === null || raw === undefined) return null
  if (!isRecord(raw)) return null
  const windowDays = asNonNegInt(raw.window_days) ?? 7
  const since = typeof raw.since === 'number' && Number.isFinite(raw.since) ? raw.since : null
  const medianMs =
    typeof raw.median_ms === 'number' && Number.isFinite(raw.median_ms) && raw.median_ms >= 0
      ? Math.round(raw.median_ms)
      : null
  const errors = asNonNegInt(raw.errors) ?? 0
  return {
    window_days: windowDays > 0 ? windowDays : 7,
    since,
    skills: parseDecisionStats(raw.skills),
    tools: parseDecisionStats(raw.tools),
    guard: parseGuardStats(raw.guard),
    median_ms: medianMs,
    errors
  }
}

export function parsePillarItem(raw: unknown): PillarDTO | null {
  if (!isRecord(raw)) return null
  const id = typeof raw.id === 'string' ? raw.id.trim() : ''
  if (!isValidPillarId(id)) return null
  const name = asOptString(raw.name) ?? id
  const mode = typeof raw.mode === 'string' && VALID_MODES.has(raw.mode) ? (raw.mode as PillarMode) : null
  const state = typeof raw.state === 'string' && VALID_STATES.has(raw.state) ? (raw.state as PillarState) : null
  if (!mode || !state) return null
  const rawModes = Array.isArray(raw.modes_available) ? raw.modes_available : []
  const modesAvailable = rawModes.filter(
    (m): m is PillarMode => typeof m === 'string' && VALID_MODES.has(m)
  )
  return {
    id,
    name,
    mode,
    modes_available: modesAvailable.length > 0 ? modesAvailable : ['off'],
    state,
    state_detail: asOptString(raw.state_detail),
    version: asOptString(raw.version),
    model: asOptString(raw.model),
    local_only: raw.local_only === true,
    reads_messages: raw.reads_messages === true,
    applies: asOptString(raw.applies) ?? 'next message',
    stats: parseStats(raw.stats)
  }
}

/** Parse GET /api/pillars (`{ pillars: [...] }`). Invalid rows are dropped fail-closed. */
export function parsePillarsResponse(raw: unknown): PillarDTO[] {
  if (!isRecord(raw) || !Array.isArray(raw.pillars)) return []
  const out: PillarDTO[] = []
  for (const item of raw.pillars) {
    const parsed = parsePillarItem(item)
    if (parsed) out.push(parsed)
  }
  return out
}

/**
 * Parse PUT /api/pillars/{id}. Contract v1 states PUT returns the same object as GET
 * (accepts both the full `{ pillars: [...] }` wrapper and a single pillar object for resilience).
 */
export function parsePillarUpdateResponse(raw: unknown, id: string): PillarDTO | null {
  if (isRecord(raw) && Array.isArray(raw.pillars)) {
    const list = parsePillarsResponse(raw)
    return list.find((p) => p.id === id) ?? null
  }
  const single = parsePillarItem(raw)
  return single && single.id === id ? single : null
}

/** Parse an error thrown by daemon.write/get into a plain-language reason without leaking internals. */
export function parsePillarError(err: unknown): PillarErrorInfo {
  const raw = err instanceof Error ? err.message : String(err ?? '')
  const statusMatch = raw.match(/\bHTTP\s+(\d{3})\b/)
  const status = statusMatch ? Number(statusMatch[1]) : null

  if (status === 409) {
    if (/not_set_up/i.test(raw)) {
      return {
        code: 'not_set_up',
        message: 'This pillar is not set up on Prometheus yet. Configure it in prometheus.yaml first.'
      }
    }
    if (/mode_unavailable/i.test(raw)) {
      return {
        code: 'mode_unavailable',
        message: 'That mode is not available on this Prometheus yet. Needs a newer Prometheus.'
      }
    }
    return { code: 'unknown', message: 'Could not save that change on Prometheus right now.' }
  }
  if (status === 404) {
    return { code: 'not_found', message: 'This pillar was not found on the connected Prometheus.' }
  }
  if (status === 400) {
    return { code: 'bad_request', message: 'Prometheus rejected that setting value.' }
  }
  if (status === 401) {
    return { code: 'unauthorized', message: 'Your Beacon key was not accepted by Prometheus.' }
  }
  if (status === 403) {
    return { code: 'forbidden', message: 'Only the owner of this Prometheus can change Pillars.' }
  }
  if (/timeout|abort|ECONNREFUSED|ENOTFOUND|fetch failed|network/i.test(raw)) {
    return { code: 'network', message: 'Could not reach Prometheus. Your previous setting was kept.' }
  }
  return { code: 'unknown', message: 'Could not save that change. Your previous setting was kept.' }
}

// ── Plain-language copy & state helpers ───────────────────────────────────────

export const PILLARS_COPY = {
  appliesNotice: 'Changes apply from the next message. No restart needed.',
  needsNewerPrometheus: 'Needs a newer Prometheus',
  readsMessagesLabel: 'Can read your messages',
  localOnlyNote: 'Stays on the computer running Prometheus.',
  emptyStats: 'Nothing recorded yet. Send a message.',
  noPillars: 'No pillars are listed by this Prometheus.',
  notSetUpGuide:
    'No program is configured for this pillar yet. Add it in Prometheus’s config file (prometheus.yaml) on the computer running Prometheus.'
} as const

export function pillarDescription(id: string): string {
  if (id === 'instinct') {
    return 'A small local model that suggests which tool or skill fits your message.'
  }
  return 'A local helper model that runs alongside Prometheus.'
}

export function pillarModeLabel(mode: PillarMode): string {
  switch (mode) {
    case 'off':
      return 'Off'
    case 'watch':
      return 'Watch only'
    case 'help':
      return 'Help'
  }
}

export function pillarModeExplanation(mode: PillarMode): string {
  switch (mode) {
    case 'off':
      return 'Off. Does not run or record suggestions.'
    case 'watch':
      return 'Records its suggestions. Changes nothing.'
    case 'help':
      return 'Shows confident suggestions to your model. Your approval rules stay the same.'
  }
}

export type PillarStatusTone = 'ok' | 'warn' | 'err' | 'muted'

export interface PillarStateDisplay {
  label: string
  tone: PillarStatusTone
  banner: string | null
}

export function pillarStateDisplay(pillar: Pick<PillarDTO, 'state' | 'state_detail'>): PillarStateDisplay {
  switch (pillar.state) {
    case 'running':
      return { label: 'Running', tone: 'ok', banner: null }
    case 'idle':
      return {
        label: 'Idle',
        tone: 'ok',
        banner: 'On — loads with the next message.'
      }
    case 'starting':
      return {
        label: 'Starting…',
        tone: 'warn',
        banner: 'Starting up — ready on the next message.'
      }
    case 'off':
      return { label: 'Off', tone: 'muted', banner: null }
    case 'not_set_up':
      return {
        label: 'Not set up',
        tone: 'muted',
        banner: PILLARS_COPY.notSetUpGuide
      }
    case 'stopped_after_errors':
      return {
        label: 'Stopped after errors',
        tone: 'err',
        banner: pillar.state_detail ?? 'Stopped after repeated errors.'
      }
  }
}

export function isPillarModeAvailable(pillar: Pick<PillarDTO, 'modes_available' | 'state'>, mode: PillarMode): boolean {
  if (pillar.state === 'not_set_up') return false
  return pillar.modes_available.includes(mode)
}

function plural(n: number, singular: string, pluralWord: string): string {
  return `${n} ${n === 1 ? singular : pluralWord}`
}

/**
 * Plain-English lines for the "Last 7 days" stats block.
 * Returns `null` when `stats` is null so the caller renders `PILLARS_COPY.emptyStats`.
 */
export function pillarStatsLines(stats: PillarStatsDTO | null): { heading: string; lines: string[] } | null {
  if (!stats) return null
  const heading = `Last ${stats.window_days} ${stats.window_days === 1 ? 'day' : 'days'}`
  const lines: string[] = []
  if (stats.tools) {
    lines.push(
      `Suggested a tool ${plural(stats.tools.picked, 'time', 'times')}. Your model used it ${plural(stats.tools.used, 'time', 'times')}.`
    )
  }
  if (stats.skills) {
    lines.push(
      `Suggested a skill ${plural(stats.skills.picked, 'time', 'times')}. Your model used it ${plural(stats.skills.used, 'time', 'times')}.`
    )
  }
  if (stats.guard) {
    lines.push(`Flagged ${plural(stats.guard.flagged, 'command', 'commands')} (recorded only).`)
  }
  return { heading, lines }
}

/**
 * Pure update-reconciliation helper used by PillarsTab and pinned by pillars-smoke:
 * on success returns the updated pillar list; on failure keeps the exact previous list unchanged.
 */
export function applyPillarUpdate(
  current: readonly PillarDTO[],
  updated: PillarDTO | null
): PillarDTO[] {
  if (!updated) return [...current]
  const exists = current.some((p) => p.id === updated.id)
  if (!exists) return [...current, updated]
  return current.map((p) => (p.id === updated.id ? updated : p))
}
