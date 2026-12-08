// Declarative Bots roster DTOs and pure helpers (WP-X.48 Phase 3).
// Pure TypeScript — no React, no Node/Electron imports — shared by BotsPanel and bots-smoke.

export const BOTS_LIST_PATH = '/api/bots'
export const BOTS_RELOAD_PATH = '/api/bots/reload'

export function botDetailPath(botId: string): string {
  return `/api/bots/${encodeURIComponent(botId.trim().toLowerCase())}`
}

export function botGrantsPath(botId: string): string {
  return `/api/bots/${encodeURIComponent(botId.trim().toLowerCase())}/grants`
}

export type BotDeployment = 'light' | 'heavy'
export type BotExposure = 'internal' | 'internet-facing' | 'unknown'
export type BotMemoryMode = 'isolated' | 'read_main'
export type BotTone = 'ok' | 'warn' | 'err' | 'muted'

const BOT_ID_RE = /^[a-z0-9](?:[a-z0-9_-]{0,62}[a-z0-9])?$/

export interface BotModelDTO {
  backend: string
  plan: string
  model: string | null
}

export interface BotLimitsDTO {
  spend_daily_usd: number
  max_turns_per_run: number
}

export interface BotExtraCriticalDTO {
  tools: string[]
  commands: string[]
  paths: string[]
}

export interface BotRoutineDTO {
  id: string
  schedule: string
  enabled: boolean
}

export interface BotSummaryDTO {
  id: string
  name: string
  deployment: BotDeployment
  exposure: BotExposure
  memory: BotMemoryMode
  can_read_main_memory: boolean
  can_write_main_memory: boolean
  profile: string
  enabled: boolean
  paused: boolean
  workspace: string
  model: BotModelDTO
  limits: BotLimitsDTO
  spent_today_usd: number
  remaining_usd: number
  grants_count: number
  allowed_tools: string[]
  extra_critical: BotExtraCriticalDTO
  routines: BotRoutineDTO[]
}

export interface BotGrantDTO {
  id: string
  kind: string
  value: string
  tool: string | null
  scope: string
  bot_id: string
  created_at: number | string | null
  request_id: string | null
  describes: string
}

export interface BotsRosterDTO {
  bots: BotSummaryDTO[]
  errors: Record<string, string>
  paused: boolean
  bots_dir: string
}

export interface BotDetailDTO {
  bot: BotSummaryDTO
  grants: BotGrantDTO[]
  paused: boolean
}

export interface BotRevokeGrantsResultDTO {
  ok: boolean
  bot_id: string
  revoked_count: number
  revoked_ids: string[]
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

const str = (v: unknown, fallback = ''): string => (typeof v === 'string' ? v : fallback)
const strNonEmpty = (v: unknown, fallback: string): string =>
  typeof v === 'string' && v.trim().length > 0 ? v : fallback
const num = (v: unknown, fallback = 0): number =>
  typeof v === 'number' && Number.isFinite(v) ? v : fallback
const bool = (v: unknown, fallback = false): boolean => (typeof v === 'boolean' ? v : fallback)
const strList = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []

export function parseBotSummary(raw: unknown): BotSummaryDTO | null {
  if (!isRecord(raw)) return null
  const id = str(raw.id).trim()
  if (!id || !BOT_ID_RE.test(id)) return null
  const deployment: BotDeployment = raw.deployment === 'heavy' ? 'heavy' : 'light'
  const exposure: BotExposure =
    raw.exposure === 'internet-facing'
      ? 'internet-facing'
      : raw.exposure === 'internal'
        ? 'internal'
        : 'unknown'
  const memory: BotMemoryMode = raw.memory === 'read_main' ? 'read_main' : 'isolated'
  const rawModel = isRecord(raw.model) ? raw.model : {}
  const rawLimits = isRecord(raw.limits) ? raw.limits : {}
  const rawExtra = isRecord(raw.extra_critical) ? raw.extra_critical : {}
  const rawRoutines = Array.isArray(raw.routines) ? raw.routines : []
  const routines: BotRoutineDTO[] = rawRoutines
    .filter(isRecord)
    .map((r) => ({
      id: str(r.id),
      schedule: str(r.schedule),
      enabled: bool(r.enabled, true)
    }))
    .filter((r) => r.id.length > 0)

  const cap = Math.max(0, num(rawLimits.spend_daily_usd, 0))
  const spent = Math.max(0, num(raw.spent_today_usd, 0))
  const remaining =
    typeof raw.remaining_usd === 'number' && Number.isFinite(raw.remaining_usd)
      ? Math.max(0, raw.remaining_usd)
      : Math.max(0, cap - spent)

  return {
    id,
    name: strNonEmpty(raw.name, id),
    deployment,
    exposure,
    memory,
    can_read_main_memory: bool(raw.can_read_main_memory, false),
    // Invariant B-3: bots never write main memory.
    can_write_main_memory: bool(raw.can_write_main_memory, false),
    profile: str(raw.profile, 'default'),
    enabled: bool(raw.enabled, true),
    paused: bool(raw.paused, false),
    workspace: str(raw.workspace),
    model: {
      backend: str(rawModel.backend),
      plan: str(rawModel.plan),
      model: typeof rawModel.model === 'string' && rawModel.model.trim() ? rawModel.model : null
    },
    limits: {
      spend_daily_usd: cap,
      max_turns_per_run: Math.max(0, Math.round(num(rawLimits.max_turns_per_run, 0)))
    },
    spent_today_usd: spent,
    remaining_usd: remaining,
    grants_count: Math.max(0, Math.round(num(raw.grants_count, 0))),
    allowed_tools: strList(raw.allowed_tools),
    extra_critical: {
      tools: strList(rawExtra.tools),
      commands: strList(rawExtra.commands),
      paths: strList(rawExtra.paths)
    },
    routines
  }
}

export function parseBotGrant(raw: unknown): BotGrantDTO | null {
  if (!isRecord(raw)) return null
  const id = str(raw.id).trim()
  if (!id) return null
  return {
    id,
    kind: str(raw.kind, 'tool'),
    value: str(raw.value),
    tool: typeof raw.tool === 'string' ? raw.tool : null,
    scope: str(raw.scope, 'session'),
    bot_id: str(raw.bot_id),
    created_at:
      typeof raw.created_at === 'number' || typeof raw.created_at === 'string' ? raw.created_at : null,
    request_id: typeof raw.request_id === 'string' ? raw.request_id : null,
    describes: strNonEmpty(raw.describes, strNonEmpty(raw.value, id))
  }
}

export function parseBotsRoster(raw: unknown): BotsRosterDTO {
  if (!isRecord(raw)) {
    return { bots: [], errors: {}, paused: false, bots_dir: '' }
  }
  const bots = Array.isArray(raw.bots)
    ? raw.bots.map(parseBotSummary).filter((b): b is BotSummaryDTO => b !== null)
    : []
  const errors: Record<string, string> = {}
  if (isRecord(raw.errors)) {
    for (const [k, v] of Object.entries(raw.errors)) {
      if (typeof v === 'string') errors[k] = v
    }
  }
  return {
    bots,
    errors,
    paused: bool(raw.paused, false),
    bots_dir: str(raw.bots_dir)
  }
}

export function parseBotDetail(raw: unknown): BotDetailDTO | null {
  if (!isRecord(raw)) return null
  const bot = parseBotSummary(raw.bot)
  if (!bot) return null
  const grants = Array.isArray(raw.grants)
    ? raw.grants.map(parseBotGrant).filter((g): g is BotGrantDTO => g !== null)
    : []
  return {
    bot,
    grants,
    paused: bool(raw.paused, bot.paused)
  }
}

/** Daily spend percentage (0..100). Returns 100 when cap <= 0 and spend > 0, else 0 when cap <= 0. */
export function botSpendPct(spent: number, cap: number): number {
  if (!Number.isFinite(spent) || spent <= 0) return 0
  if (!Number.isFinite(cap) || cap <= 0) return 100
  return Math.min(100, Math.round((spent / cap) * 100))
}

export function botBudgetTone(spent: number, cap: number): BotTone {
  const pct = botSpendPct(spent, cap)
  if (pct >= 100) return 'err'
  if (pct >= 80) return 'warn'
  return 'ok'
}

export function fmtUsd(amount: number): string {
  if (!Number.isFinite(amount)) return '$0.00'
  return `$${Math.max(0, amount).toFixed(2)}`
}

export function fmtDeploymentBadge(deployment: BotDeployment): { label: string; tone: BotTone } {
  return deployment === 'heavy'
    ? { label: 'Heavy · dedicated', tone: 'warn' }
    : { label: 'Light · shared', tone: 'muted' }
}

export function fmtExposureBadge(exposure: BotExposure): { label: string; tone: BotTone } {
  if (exposure === 'internet-facing') return { label: 'Internet-facing', tone: 'warn' }
  if (exposure === 'internal') return { label: 'Internal', tone: 'ok' }
  return { label: 'Unknown exposure', tone: 'warn' }
}

export function fmtMemoryBadge(
  memory: BotMemoryMode,
  canReadMain: boolean,
  canWriteMain = false
): { label: string; tone: BotTone } {
  if (canWriteMain) {
    return { label: 'Main memory writable', tone: 'err' }
  }
  if (memory === 'read_main' || canReadMain) {
    return { label: 'Reads main · read-only', tone: 'warn' }
  }
  return { label: 'Isolated memory', tone: 'ok' }
}

export function extraCriticalCount(extra: BotExtraCriticalDTO): number {
  return extra.tools.length + extra.commands.length + extra.paths.length
}

export function isBotsRouteMissing(status: number | null): boolean {
  return status === 404
}
