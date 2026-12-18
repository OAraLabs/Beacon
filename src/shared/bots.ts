// Declarative Bots roster, CRUD, runner, and grant run-mode DTOs + pure helpers (WP-X.48 Phase 3).
// Pure TypeScript — no React, no Node/Electron imports — shared by BotsPanel, BotEditorForm, rest.ts, and bots-smoke.

export const BOTS_LIST_PATH = '/api/bots'
export const BOTS_RELOAD_PATH = '/api/bots/reload'

const BOT_ID_RE = /^[a-z0-9](?:[a-z0-9_-]{0,62}[a-z0-9])?$/

export const INTERNET_FACING_ALLOWED_PROFILES = ['minimal', 'research', 'coder'] as const
export const BOT_PROFILE_SUGGESTIONS = ['minimal', 'research', 'coder', 'assistant', 'full'] as const
export const UNGROUPED_FILTER = '__ungrouped__'

function normBotId(botId: string): string {
  return encodeURIComponent(botId.trim().toLowerCase())
}

export function isValidBotId(botId: string): boolean {
  return BOT_ID_RE.test(botId.trim())
}

export function botDetailPath(botId: string): string {
  return `/api/bots/${normBotId(botId)}`
}

export function botEnablePath(botId: string): string {
  return `/api/bots/${normBotId(botId)}/enable`
}

export function botDisablePath(botId: string): string {
  return `/api/bots/${normBotId(botId)}/disable`
}

export function botRunPath(botId: string): string {
  return `/api/bots/${normBotId(botId)}/run`
}

export function botGrantsPath(botId: string): string {
  return `/api/bots/${normBotId(botId)}/grants`
}

export function botGrantRunModePath(botId: string, grantId: string): string {
  return `/api/bots/${normBotId(botId)}/grants/${encodeURIComponent(grantId.trim())}/run-mode`
}

export function botTriggersPath(botId: string): string {
  return `/api/bots/${normBotId(botId)}/triggers`
}

export const MAX_BOT_TRIGGERS = 16
export const MAX_BOT_DELEGATES = 8
const TRIGGER_ID_RE = /^[a-z0-9](?:[a-z0-9_-]{0,62}[a-z0-9])?$/
const SECRET_ENV_RE = /^[A-Z][A-Z0-9_]{1,63}$/
const SIGNATURE_HEADER_RE = /^[A-Za-z0-9-]{3,64}$/
const FORBIDDEN_SECRET_ENVS = new Set([
  'PROMETHEUS_API_TOKEN',
  'PROMETHEUS_TELEGRAM_TOKEN',
  'PROMETHEUS_SLACK_BOT_TOKEN',
  'PROMETHEUS_SLACK_APP_TOKEN',
  'PROMETHEUS_DISCORD_TOKEN',
  'ANTHROPIC_API_KEY',
  'OPENAI_API_KEY',
  'GEMINI_API_KEY',
  'GOOGLE_API_KEY',
  'XAI_API_KEY',
  'DEEPSEEK_API_KEY',
  'OPENROUTER_API_KEY',
  'MOONSHOT_API_KEY',
  'ZAI_API_KEY',
  'MIMO_API_KEY',
  'QWEN_API_KEY',
  'DASHSCOPE_API_KEY',
  'TELEGRAM_BOT_TOKEN',
  'SLACK_BOT_TOKEN',
  'SLACK_APP_TOKEN',
  'DISCORD_BOT_TOKEN'
])
const FORBIDDEN_SIG_HEADERS = new Set(['authorization', 'cookie', 'host', 'content-type', 'content-length'])
export const BOT_TRIGGER_PLATFORMS = ['slack', 'telegram', 'discord'] as const

export function botSessionId(botId: string, suffix = 'main'): string {
  const cleanId = botId.trim().toLowerCase()
  const cleanSuffix = suffix.trim() || 'main'
  return `bot:${cleanId}:${cleanSuffix}`
}

/** True for POST /api/bots/{id}/run (which executes a live bot turn and may take minutes). */
export function isBotRunPath(path: string): boolean {
  return /^\/api\/bots\/[^/?#]+\/run$/.test(path)
}

/** True for /api/bots routes that can return a 409 confirmation challenge with confirm_token + reasons. */
export function isBotsConfirmablePath(path: string): boolean {
  return (
    /^\/api\/bots\/[^/?#]+$/.test(path) ||
    /^\/api\/bots\/[^/?#]+\/enable$/.test(path) ||
    /^\/api\/bots\/[^/?#]+\/grants\/[^/?#]+\/run-mode$/.test(path)
  )
}

/** True for any /api/bots* route. */
export function isBotsApiPath(path: string): boolean {
  return path === BOTS_LIST_PATH || path.startsWith(`${BOTS_LIST_PATH}/`)
}

export type BotDeployment = 'light' | 'heavy'
export type BotExposure = 'internal' | 'internet-facing' | 'unknown'
export type BotMemoryMode = 'isolated' | 'read_main'
export type BotApprovalMode = 'fail' | 'ask'
export type BotGrantRunMode = 'attended' | 'unattended'
export type BotTone = 'ok' | 'warn' | 'err' | 'muted'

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
  prompt?: string
}

export type BotTriggerKind = 'webhook' | 'channel'
export type BotTriggerPlatform = 'slack' | 'telegram' | 'discord'

export interface BotTriggerDTO {
  id: string
  kind: BotTriggerKind
  enabled: boolean
  prompt_template: string
  rate_limit_per_minute: number
  secret_env?: string
  signature_header?: string
  replay_window_seconds?: number
  require_timestamp?: boolean
  allowed_events?: string[]
  webhook_path?: string
  secret_configured?: boolean
  platform?: BotTriggerPlatform
  channel_id?: string
  sender_allowlist?: string[]
  mention_only?: boolean
  prefix?: string
}

export interface BotTriggerDispatchDTO {
  event_id: string
  bot_id: string
  trigger_id: string
  kind: string
  event_type: string
  ts: number
  status: string
}

export interface BotTriggersStatusDTO {
  bot_id: string
  triggers: BotTriggerDTO[]
  recent: BotTriggerDispatchDTO[]
}

export interface BotSummaryDTO {
  id: string
  name: string
  deployment: BotDeployment
  exposure: BotExposure
  memory: BotMemoryMode
  approval_mode: BotApprovalMode
  can_read_main_memory: boolean
  can_write_main_memory: boolean
  profile: string
  enabled: boolean
  paused: boolean
  group: string | null
  tags: string[]
  workspace: string
  model: BotModelDTO
  limits: BotLimitsDTO
  spent_today_usd: number
  remaining_usd: number
  grants_count: number
  pending_approvals_count: number
  allowed_tools: string[]
  mcp_tools: string[]
  delegates_to: string[]
  triggers: BotTriggerDTO[]
  extra_critical: BotExtraCriticalDTO
  routines: BotRoutineDTO[]
  soul?: string
  soul_text?: string
}

export interface BotGrantDTO {
  id: string
  kind: string
  value: string
  tool: string | null
  scope: string
  bot_id: string
  run_mode: BotGrantRunMode
  applies_to_unattended: boolean
  created_at: number | string | null
  request_id: string | null
  describes: string
}

export interface BotSpendEntryDTO {
  utc_day: string
  usd: number
  provider: string
  plan: string
  model: string
  input_tokens: number
  output_tokens: number
  billing_mode: string
  run_id: string
  ts: number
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
  recent_spend: BotSpendEntryDTO[]
  paused: boolean
}

export interface BotRevokeGrantsResultDTO {
  ok: boolean
  bot_id: string
  revoked_count: number
  revoked_ids: string[]
}

export interface BotRunResultDTO {
  ok: boolean
  run_id: string
  bot_id: string
  session_id: string
  reply: string
  model: string
  provider: string
  plan: string
  input_tokens: number
  output_tokens: number
  cost_usd: number
  spent_today_usd: number
  remaining_usd: number
  routine_id: string | null
  status: string
}

export interface BotDeleteResultDTO {
  ok: boolean
  bot_id: string
  revoked_count: number
  revoked_ids: string[]
  purged: boolean
  data_preserved: boolean
  cancelled_runs: number
}

export interface BotConfirmChallengeDTO {
  code: string
  error: string
  reasons: string[]
  confirm_token: string | null
  confirm_expires_in_seconds: number | null
}

const CONFIRM_CODES = new Set([
  'power_widening_requires_confirm',
  'enable_requires_confirm',
  'purge_requires_confirm',
  'grant_unattended_requires_confirm'
])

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

export function parseBotTrigger(raw: unknown): BotTriggerDTO | null {
  if (!isRecord(raw)) return null
  const id = str(raw.id).trim()
  if (!id || !TRIGGER_ID_RE.test(id)) return null
  const kind: BotTriggerKind | null =
    raw.kind === 'webhook' ? 'webhook' : raw.kind === 'channel' ? 'channel' : null
  if (!kind) return null
  const base: BotTriggerDTO = {
    id,
    kind,
    enabled: bool(raw.enabled, true),
    prompt_template: str(raw.prompt_template),
    rate_limit_per_minute: Math.max(1, Math.min(60, Math.round(num(raw.rate_limit_per_minute, 10))))
  }
  if (kind === 'webhook') {
    const secretEnv = str(raw.secret_env).trim()
    const sigHdr = str(raw.signature_header, 'X-Prometheus-Signature-256').trim()
    const events = strList(raw.allowed_events)
    return {
      ...base,
      ...(secretEnv ? { secret_env: secretEnv } : {}),
      signature_header: sigHdr || 'X-Prometheus-Signature-256',
      replay_window_seconds: Math.max(30, Math.min(3600, Math.round(num(raw.replay_window_seconds, 300)))),
      require_timestamp: bool(raw.require_timestamp, false),
      ...(events.length > 0 ? { allowed_events: events } : {}),
      ...(typeof raw.webhook_path === 'string' && raw.webhook_path.trim()
        ? { webhook_path: raw.webhook_path.trim() }
        : {}),
      ...(typeof raw.secret_configured === 'boolean' ? { secret_configured: raw.secret_configured } : {})
    }
  }
  const platRaw = str(raw.platform).trim().toLowerCase()
  const platform: BotTriggerPlatform | undefined =
    platRaw === 'slack' || platRaw === 'telegram' || platRaw === 'discord' ? platRaw : undefined
  const channelId = str(raw.channel_id).trim()
  const senders = strList(raw.sender_allowlist)
  const prefix = str(raw.prefix).trim()
  return {
    ...base,
    ...(platform ? { platform } : {}),
    ...(channelId ? { channel_id: channelId } : {}),
    mention_only: bool(raw.mention_only, true),
    ...(senders.length > 0 ? { sender_allowlist: senders } : {}),
    ...(prefix ? { prefix } : {})
  }
}

export function parseBotTriggersStatus(raw: unknown): BotTriggersStatusDTO | null {
  if (!isRecord(raw)) return null
  const botId = str(raw.bot_id).trim()
  if (!botId || !BOT_ID_RE.test(botId)) return null
  const triggers = Array.isArray(raw.triggers)
    ? raw.triggers.map(parseBotTrigger).filter((t): t is BotTriggerDTO => t !== null)
    : []
  const recent: BotTriggerDispatchDTO[] = Array.isArray(raw.recent)
    ? raw.recent
        .filter(isRecord)
        .map((r) => ({
          event_id: str(r.event_id),
          bot_id: str(r.bot_id, botId),
          trigger_id: str(r.trigger_id),
          kind: str(r.kind),
          event_type: str(r.event_type),
          ts: num(r.ts, 0),
          status: str(r.status)
        }))
        .filter((r) => r.event_id.length > 0)
    : []
  return { bot_id: botId, triggers, recent }
}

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
  const approvalMode: BotApprovalMode =
    exposure === 'internal' && raw.approval_mode === 'ask' ? 'ask' : 'fail'
  const rawModel = isRecord(raw.model) ? raw.model : {}
  const rawLimits = isRecord(raw.limits) ? raw.limits : {}
  const rawExtra = isRecord(raw.extra_critical) ? raw.extra_critical : {}
  const rawRoutines = Array.isArray(raw.routines) ? raw.routines : []
  const routines: BotRoutineDTO[] = rawRoutines
    .filter(isRecord)
    .map((r) => ({
      id: str(r.id),
      schedule: str(r.schedule),
      enabled: bool(r.enabled, true),
      ...(typeof r.prompt === 'string' ? { prompt: r.prompt } : {})
    }))
    .filter((r) => r.id.length > 0)

  const cap = Math.max(0, num(rawLimits.spend_daily_usd, 0))
  const spent = Math.max(0, num(raw.spent_today_usd, 0))
  const remaining =
    typeof raw.remaining_usd === 'number' && Number.isFinite(raw.remaining_usd)
      ? Math.max(0, raw.remaining_usd)
      : Math.max(0, cap - spent)

  const groupRaw = typeof raw.group === 'string' ? raw.group.trim() : ''
  const tags = strList(raw.tags)
    .map((t) => t.trim())
    .filter((t) => t.length > 0)

  return {
    id,
    name: strNonEmpty(raw.name, id),
    deployment,
    exposure,
    memory,
    approval_mode: approvalMode,
    can_read_main_memory: bool(raw.can_read_main_memory, false),
    // Invariant B-3: bots never write main memory.
    can_write_main_memory: bool(raw.can_write_main_memory, false),
    profile: str(raw.profile, 'default'),
    enabled: bool(raw.enabled, true),
    paused: bool(raw.paused, false),
    group: groupRaw || null,
    tags,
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
    pending_approvals_count: Math.max(0, Math.round(num(raw.pending_approvals_count, 0))),
    allowed_tools: strList(raw.allowed_tools),
    mcp_tools: strList(raw.mcp_tools),
    delegates_to: strList(raw.delegates_to)
      .map((d) => d.trim().toLowerCase())
      .filter((d) => BOT_ID_RE.test(d) && d !== id),
    triggers: Array.isArray(raw.triggers)
      ? raw.triggers.map(parseBotTrigger).filter((t): t is BotTriggerDTO => t !== null)
      : [],
    extra_critical: {
      tools: strList(rawExtra.tools),
      commands: strList(rawExtra.commands),
      paths: strList(rawExtra.paths)
    },
    routines,
    ...(typeof raw.soul === 'string' ? { soul: raw.soul } : {}),
    ...(typeof raw.soul_text === 'string' ? { soul_text: raw.soul_text } : {})
  }
}

export function parseBotGrant(raw: unknown): BotGrantDTO | null {
  if (!isRecord(raw)) return null
  const id = str(raw.id).trim()
  if (!id) return null
  // Fail closed: any missing or unexpected run_mode counts as attended-only.
  const runMode: BotGrantRunMode = raw.run_mode === 'unattended' ? 'unattended' : 'attended'
  const appliesToUnattended =
    typeof raw.applies_to_unattended === 'boolean'
      ? raw.applies_to_unattended && runMode === 'unattended'
      : runMode === 'unattended'
  return {
    id,
    kind: str(raw.kind, 'tool'),
    value: str(raw.value),
    tool: typeof raw.tool === 'string' ? raw.tool : null,
    scope: str(raw.scope, 'session'),
    bot_id: str(raw.bot_id),
    run_mode: runMode,
    applies_to_unattended: appliesToUnattended,
    created_at:
      typeof raw.created_at === 'number' || typeof raw.created_at === 'string' ? raw.created_at : null,
    request_id: typeof raw.request_id === 'string' ? raw.request_id : null,
    describes: strNonEmpty(raw.describes, strNonEmpty(raw.value, id))
  }
}

export function parseBotSpendEntry(raw: unknown): BotSpendEntryDTO | null {
  if (!isRecord(raw)) return null
  const utcDay = str(raw.utc_day).trim()
  if (!utcDay) return null
  return {
    utc_day: utcDay,
    usd: Math.max(0, num(raw.usd, 0)),
    provider: str(raw.provider),
    plan: str(raw.plan),
    model: str(raw.model),
    input_tokens: Math.max(0, Math.round(num(raw.input_tokens, 0))),
    output_tokens: Math.max(0, Math.round(num(raw.output_tokens, 0))),
    billing_mode: str(raw.billing_mode),
    run_id: str(raw.run_id),
    ts: num(raw.ts, 0)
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
  const recentSpend = Array.isArray(raw.recent_spend)
    ? raw.recent_spend.map(parseBotSpendEntry).filter((e): e is BotSpendEntryDTO => e !== null)
    : []
  return {
    bot,
    grants,
    recent_spend: recentSpend,
    paused: bool(raw.paused, bot.paused)
  }
}

export function parseBotRunResult(raw: unknown): BotRunResultDTO | null {
  if (!isRecord(raw)) return null
  const botId = str(raw.bot_id).trim()
  if (!botId) return null
  return {
    ok: bool(raw.ok, true),
    run_id: str(raw.run_id),
    bot_id: botId,
    session_id: str(raw.session_id),
    reply: str(raw.reply),
    model: str(raw.model),
    provider: str(raw.provider),
    plan: str(raw.plan),
    input_tokens: Math.max(0, Math.round(num(raw.input_tokens, 0))),
    output_tokens: Math.max(0, Math.round(num(raw.output_tokens, 0))),
    cost_usd: Math.max(0, num(raw.cost_usd, 0)),
    spent_today_usd: Math.max(0, num(raw.spent_today_usd, 0)),
    remaining_usd: Math.max(0, num(raw.remaining_usd, 0)),
    routine_id: typeof raw.routine_id === 'string' && raw.routine_id.trim() ? raw.routine_id.trim() : null,
    status: str(raw.status, 'ok')
  }
}

export function parseBotGrantRunModeResult(
  raw: unknown
): { ok: boolean; bot_id: string; grant: BotGrantDTO | null } | null {
  if (!isRecord(raw)) return null
  const botId = str(raw.bot_id).trim()
  if (!botId) return null
  return {
    ok: bool(raw.ok, false),
    bot_id: botId,
    grant: parseBotGrant(raw.grant)
  }
}

/** Extract the JSON body following ` — ` from an IPC-wrapped or raw daemon HTTP error. */
function parseErrorJsonBody(err: unknown): { status: number | null; body: Record<string, unknown> | null } {
  const msg = err instanceof Error ? err.message : String(err)
  const statusMatch = msg.match(/HTTP (\d{3})/)
  const status = statusMatch ? Number(statusMatch[1]) : null
  const cut = msg.indexOf(' — ')
  if (cut < 0) return { status, body: null }
  const rawBody = msg.slice(cut + 3).trim()
  if (!rawBody.startsWith('{')) return { status, body: null }
  try {
    const parsed: unknown = JSON.parse(rawBody)
    return { status, body: isRecord(parsed) ? parsed : null }
  } catch {
    return { status, body: null }
  }
}

/**
 * Parse a Prometheus HTTP 409 confirmation challenge (power widening, enable, purge, or
 * unattended grant promotion). Returns null for non-409 errors or other 409s (e.g. already_exists).
 */
export function parseBotConfirmChallenge(err: unknown): BotConfirmChallengeDTO | null {
  const { status, body } = parseErrorJsonBody(err)
  if (status !== 409 || !body) return null
  const code = str(body.code).trim()
  if (!CONFIRM_CODES.has(code) && !code.endsWith('_requires_confirm')) return null
  const reasons = strList(body.reasons).map((r) => r.trim()).filter((r) => r.length > 0)
  if (reasons.length === 0) return null
  const tok = typeof body.confirm_token === 'string' && body.confirm_token.trim() ? body.confirm_token.trim() : null
  const ttl =
    typeof body.confirm_expires_in_seconds === 'number' && Number.isFinite(body.confirm_expires_in_seconds)
      ? Math.max(1, Math.round(body.confirm_expires_in_seconds))
      : null
  return {
    code,
    error: strNonEmpty(body.error, reasons.join('; ')),
    reasons,
    confirm_token: tok,
    confirm_expires_in_seconds: ttl
  }
}

/** Human-readable error message from a daemon /api/bots call (prefers daemon's detail/error prose). */
export function parseBotErrorMessage(err: unknown): string {
  const { body } = parseErrorJsonBody(err)
  if (body) {
    const detail = typeof body.detail === 'string' && body.detail.trim() ? body.detail.trim() : ''
    const error = typeof body.error === 'string' && body.error.trim() ? body.error.trim() : ''
    if (detail) return detail
    if (error) return error
  }
  const msg = err instanceof Error ? err.message : String(err)
  return msg.replace(/^Error invoking remote method '[^']+':\s*Error:\s*/i, '').trim() || 'Request failed'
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

export function fmtUsdPrecise(amount: number): string {
  if (!Number.isFinite(amount)) return '$0.0000'
  const v = Math.max(0, amount)
  return v > 0 && v < 0.01 ? `$${v.toFixed(4)}` : `$${v.toFixed(2)}`
}

export function fmtDeploymentBadge(deployment: BotDeployment): { label: string; tone: BotTone } {
  return deployment === 'heavy'
    ? { label: 'Heavy · dedicated', tone: 'warn' }
    : { label: 'Light · shared', tone: 'muted' }
}

export function fmtApprovalModeBadge(mode: BotApprovalMode): { label: string; tone: BotTone } {
  return mode === 'ask'
    ? { label: 'Unattended: Pause & ask', tone: 'ok' }
    : { label: 'Unattended: Fail closed', tone: 'muted' }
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

export function fmtGrantRunModeBadge(runMode: BotGrantRunMode): { label: string; tone: BotTone } {
  return runMode === 'unattended'
    ? { label: 'Scheduled & unattended', tone: 'warn' }
    : { label: 'Attended chat only', tone: 'muted' }
}

export function extraCriticalCount(extra: BotExtraCriticalDTO): number {
  return extra.tools.length + extra.commands.length + extra.paths.length
}

export function isBotsRouteMissing(status: number | null): boolean {
  return status === 404
}

// ── Mini-Armilla Visual Identity (display-only tags; zero security meaning) ───

export type BotArmillaPigment = 'aureum' | 'sanguine' | 'viridis' | 'caerula' | 'amethyst' | 'argent'
export type BotArmillaGeometry = 'santucci' | 'keplerian' | 'astrolabe'

export interface BotArmillaPigmentMeta {
  id: BotArmillaPigment
  label: string
  cssVar: string
  note: string
}

export interface BotArmillaGeometryMeta {
  id: BotArmillaGeometry
  label: string
  note: string
}

export const BOT_ARMILLA_PIGMENTS: readonly BotArmillaPigmentMeta[] = [
  { id: 'aureum', label: 'Aureum', cssVar: '--armilla-pigment-aureum', note: 'Antique gold' },
  { id: 'sanguine', label: 'Sanguine', cssVar: '--armilla-pigment-sanguine', note: 'Red chalk' },
  { id: 'viridis', label: 'Viridis', cssVar: '--armilla-pigment-viridis', note: 'Verdigris jade' },
  { id: 'caerula', label: 'Caerula', cssVar: '--armilla-pigment-caerula', note: 'Lapis blue' },
  { id: 'amethyst', label: 'Amethyst', cssVar: '--armilla-pigment-amethyst', note: 'Twilight violet' },
  { id: 'argent', label: 'Argent', cssVar: '--armilla-pigment-argent', note: 'Silverpoint' }
] as const

export const BOT_ARMILLA_GEOMETRIES: readonly BotArmillaGeometryMeta[] = [
  { id: 'santucci', label: 'Santucci', note: 'Double-rail ecliptic + meridian' },
  { id: 'keplerian', label: 'Keplerian', note: 'Nested harmonic gimbals' },
  { id: 'astrolabe', label: 'Astrolabe', note: 'Graduated horizon rete' }
] as const

// Bot manifest tag namespaces for visual-only Armilla appearance (not Beacon SQLite settings keys).
const VISUAL_TAG_PIGMENT_NS = 'armilla:'
const VISUAL_TAG_RING_NS = 'ring:'

const VALID_PIGMENTS = new Set<string>(BOT_ARMILLA_PIGMENTS.map((p) => p.id))
const VALID_GEOMETRIES = new Set<string>(BOT_ARMILLA_GEOMETRIES.map((g) => g.id))

export function isBotVisualTag(tag: string): boolean {
  const clean = tag.trim().toLowerCase()
  if (clean.startsWith(VISUAL_TAG_PIGMENT_NS)) {
    return VALID_PIGMENTS.has(clean.slice(VISUAL_TAG_PIGMENT_NS.length))
  }
  if (clean.startsWith(VISUAL_TAG_RING_NS)) {
    return VALID_GEOMETRIES.has(clean.slice(VISUAL_TAG_RING_NS.length))
  }
  return false
}

export function parseBotVisualsFromTags(tags: readonly string[]): {
  pigment: BotArmillaPigment | null
  geometry: BotArmillaGeometry | null
  userTags: string[]
} {
  let pigment: BotArmillaPigment | null = null
  let geometry: BotArmillaGeometry | null = null
  const userTags: string[] = []
  for (const raw of tags) {
    const clean = raw.trim()
    if (!clean) continue
    const lower = clean.toLowerCase()
    if (lower.startsWith(VISUAL_TAG_PIGMENT_NS)) {
      const val = lower.slice(VISUAL_TAG_PIGMENT_NS.length)
      if (VALID_PIGMENTS.has(val)) {
        pigment = val as BotArmillaPigment
        continue
      }
    }
    if (lower.startsWith(VISUAL_TAG_RING_NS)) {
      const val = lower.slice(VISUAL_TAG_RING_NS.length)
      if (VALID_GEOMETRIES.has(val)) {
        geometry = val as BotArmillaGeometry
        continue
      }
    }
    userTags.push(clean)
  }
  return { pigment, geometry, userTags }
}

export function mergeBotVisualTags(
  userTags: readonly string[],
  pigment: BotArmillaPigment | null,
  geometry: BotArmillaGeometry | null
): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const raw of userTags) {
    const clean = raw.trim()
    if (!clean || isBotVisualTag(clean) || seen.has(clean)) continue
    seen.add(clean)
    out.push(clean)
  }
  if (pigment && VALID_PIGMENTS.has(pigment)) {
    const t = `${VISUAL_TAG_PIGMENT_NS}${pigment}`
    if (!seen.has(t)) {
      seen.add(t)
      out.push(t)
    }
  }
  if (geometry && VALID_GEOMETRIES.has(geometry)) {
    const t = `${VISUAL_TAG_RING_NS}${geometry}`
    if (!seen.has(t)) {
      seen.add(t)
      out.push(t)
    }
  }
  return out
}

export function effectiveBotPigment(bot: Pick<BotSummaryDTO, 'tags' | 'exposure'>): BotArmillaPigment {
  const parsed = parseBotVisualsFromTags(bot.tags)
  if (parsed.pigment) return parsed.pigment
  return bot.exposure === 'internet-facing' ? 'sanguine' : 'aureum'
}

export function effectiveBotGeometry(bot: Pick<BotSummaryDTO, 'tags'>): BotArmillaGeometry {
  return parseBotVisualsFromTags(bot.tags).geometry ?? 'santucci'
}

// ── Local vs. Metered API Backend Classification ──────────────────────────────

const LOCAL_BOT_BACKENDS = new Set<string>([
  'local',
  'local_default',
  'llama_cpp',
  'llama-cpp',
  'llama.cpp',
  'llamacpp',
  'ollama',
  'vllm',
  'lmstudio',
  'lm-studio',
  'mlx',
  'mlx_lm',
  'stub'
])

const CLOUD_BOT_BACKENDS = new Set<string>([
  'anthropic',
  'claude',
  'openai',
  'gpt',
  'qwen',
  'dashscope',
  'alibaba',
  'glm',
  'zhipu',
  'zai',
  'openrouter',
  'xai',
  'grok',
  'google',
  'gemini',
  'deepseek',
  'mistral',
  'groq',
  'together',
  'fireworks',
  'bedrock',
  'azure',
  'cohere',
  'perplexity',
  'moonshot',
  'kimi',
  'minimax'
])

/**
 * Returns true when the bot's declared backend/plan runs on local hardware (free, no API spend).
 * Returns false for cloud/API providers that require a daily USD spend cap.
 */
export function isLocalBotBackend(backend: string, plan?: string | null): boolean {
  const b = backend.trim().toLowerCase()
  const p = (plan ?? '').trim().toLowerCase()
  if (!b) return p !== 'api' && p !== 'metered'
  if (LOCAL_BOT_BACKENDS.has(b) || b.startsWith('local:') || b.startsWith('ollama:') || b.startsWith('llama')) {
    return true
  }
  if (CLOUD_BOT_BACKENDS.has(b)) return false
  if (p === 'local') return true
  if (p === 'api' || p === 'metered') return false
  return false
}

export function isLocalBot(bot: Pick<BotSummaryDTO, 'model'>): boolean {
  return isLocalBotBackend(bot.model.backend, bot.model.plan)
}

/** Generate a valid lowercase Prometheus bot ID slug from a display name. */
export function slugifyBotId(displayName: string): string {
  const normalized = displayName
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-_]+|[-_]+$/g, '')
    .slice(0, 64)
  if (!normalized) return ''
  if (!/^[a-z0-9]/.test(normalized)) return `bot-${normalized}`.slice(0, 64)
  return normalized
}

// ── Organization: Groups & Tags (display-only, no security meaning) ───────────

export function botGroupsList(bots: readonly BotSummaryDTO[]): string[] {
  const seen = new Set<string>()
  for (const b of bots) {
    if (b.group && b.group.trim()) seen.add(b.group.trim())
  }
  return [...seen].sort((a, z) => a.localeCompare(z))
}

export function botTagsList(bots: readonly BotSummaryDTO[]): string[] {
  const seen = new Set<string>()
  for (const b of bots) {
    for (const t of b.tags) {
      const clean = t.trim()
      if (clean && !isBotVisualTag(clean)) seen.add(clean)
    }
  }
  return [...seen].sort((a, z) => a.localeCompare(z))
}

export function filterBots(
  bots: readonly BotSummaryDTO[],
  opts: { query?: string; group?: string | null; tag?: string | null }
): BotSummaryDTO[] {
  const q = (opts.query ?? '').trim().toLowerCase()
  const group = opts.group ?? null
  const tag = opts.tag ?? null
  return bots.filter((b) => {
    if (group === UNGROUPED_FILTER) {
      if (b.group) return false
    } else if (group) {
      if (b.group !== group) return false
    }
    if (tag && !b.tags.includes(tag)) return false
    if (!q) return true
    const hay = [b.id, b.name, b.group ?? '', ...b.tags].join(' ').toLowerCase()
    return hay.includes(q)
  })
}

export interface BotRosterGroup {
  group: string | null
  label: string
  bots: BotSummaryDTO[]
}

export function groupBotsByGroup(bots: readonly BotSummaryDTO[]): BotRosterGroup[] {
  const buckets = new Map<string, BotSummaryDTO[]>()
  const ungrouped: BotSummaryDTO[] = []
  for (const b of bots) {
    if (b.group && b.group.trim()) {
      const key = b.group.trim()
      const list = buckets.get(key)
      if (list) list.push(b)
      else buckets.set(key, [b])
    } else {
      ungrouped.push(b)
    }
  }
  const out: BotRosterGroup[] = [...buckets.entries()]
    .sort(([a], [z]) => a.localeCompare(z))
    .map(([group, items]) => ({ group, label: group, bots: items }))
  if (ungrouped.length > 0) {
    out.push({ group: null, label: 'Ungrouped', bots: ungrouped })
  }
  return out
}

// ── Create / Edit Form Draft & Payload Helpers ────────────────────────────────

export interface BotFormRoutine {
  id: string
  schedule: string
  prompt: string
  enabled: boolean
}

export interface BotFormTrigger {
  id: string
  kind: BotTriggerKind
  enabled: boolean
  promptTemplate: string
  rateLimitPerMinute: string
  // Webhook fields
  secretEnv: string
  signatureHeader: string
  replayWindowSeconds: string
  requireTimestamp: boolean
  allowedEventsText: string
  // Channel fields
  platform: BotTriggerPlatform
  channelId: string
  senderAllowlistText: string
  mentionOnly: boolean
  prefix: string
}

export interface BotFormDraft {
  id: string
  name: string
  group: string
  tagsText: string
  armillaPigment: BotArmillaPigment | null
  armillaGeometry: BotArmillaGeometry | null
  soulText: string
  deployment: BotDeployment
  exposure: 'internal' | 'internet-facing'
  memory: BotMemoryMode
  approvalMode: BotApprovalMode
  profile: string
  enabled: boolean
  modelBackend: string
  modelPlan: string
  modelName: string
  spendDailyUsd: string
  maxTurnsPerRun: string
  allowedToolsText: string
  mcpTools: string[]
  delegatesTo: string[]
  triggers: BotFormTrigger[]
  extraCriticalToolsText: string
  extraCriticalCommandsText: string
  extraCriticalPathsText: string
  routines: BotFormRoutine[]
}

export interface BotStarterArchetype {
  key: string
  title: string
  subtitle: string
  name: string
  id: string
  group: string
  tags: readonly string[]
  pigment: BotArmillaPigment
  geometry: BotArmillaGeometry
  profile: string
  soulText: string
  maxTurnsPerRun: number
}

export const BOT_STARTER_ARCHETYPES: readonly BotStarterArchetype[] = [
  {
    key: 'inbox-triage',
    title: 'Inbox Triage',
    subtitle: 'Sorts urgent threads & drafts replies for approval',
    name: 'Inbox Triage',
    id: 'inbox-triage',
    group: 'Comms',
    tags: ['triage', 'email'],
    pigment: 'sanguine',
    geometry: 'santucci',
    profile: 'minimal',
    soulText:
      'Triage incoming messages by urgency, summarize key asks in crisp bullet points, and draft concise replies. Never send external messages without explicit owner approval.',
    maxTurnsPerRun: 12
  },
  {
    key: 'ci-guardian',
    title: 'CI Guardian',
    subtitle: 'Watches failing checks & isolates root causes',
    name: 'CI Guardian',
    id: 'ci-guardian',
    group: 'Engineering',
    tags: ['ci', 'builds'],
    pigment: 'caerula',
    geometry: 'keplerian',
    profile: 'minimal',
    soulText:
      'Inspect failing test runs and build logs, isolate the exact root cause with file paths and line numbers, and propose minimal targeted fixes. Never push or merge without approval.',
    maxTurnsPerRun: 16
  },
  {
    key: 'research-scout',
    title: 'Research Scout',
    subtitle: 'Monitors sources & synthesizes structured notes',
    name: 'Research Scout',
    id: 'research-scout',
    group: 'Research',
    tags: ['research', 'notes'],
    pigment: 'viridis',
    geometry: 'astrolabe',
    profile: 'research',
    soulText:
      'Gather primary sources, verify dates and figures, and write structured briefs with inline citations. Separate verified facts from open questions.',
    maxTurnsPerRun: 16
  },
  {
    key: 'daily-digest',
    title: 'Daily Digest',
    subtitle: 'Compiles a calm morning briefing of priorities',
    name: 'Daily Digest',
    id: 'daily-digest',
    group: 'Briefings',
    tags: ['daily', 'briefing'],
    pigment: 'aureum',
    geometry: 'santucci',
    profile: 'minimal',
    soulText:
      'Compile a concise morning digest highlighting top priorities, pending blockers, and upcoming deadlines. Keep every item scannable in under two minutes.',
    maxTurnsPerRun: 10
  }
] as const

export const BOT_SOUL_BOUNDARY_CHIPS: readonly { label: string; snippet: string }[] = [
  { label: 'Ask before sending', snippet: 'Never send external messages or make changes without explicit owner approval.' },
  { label: 'Concise bullets', snippet: 'Keep summaries concise, scannable, and structured in short bullet points.' },
  { label: 'Cite paths & sources', snippet: 'Always cite exact file paths, line numbers, or source links for claims.' },
  { label: 'Read-only analysis', snippet: 'Inspect and report findings only; do not modify files unless explicitly asked.' }
] as const

export function emptyBotFormDraft(): BotFormDraft {
  return {
    id: '',
    name: '',
    group: '',
    tagsText: '',
    armillaPigment: null,
    armillaGeometry: null,
    soulText: '',
    deployment: 'light',
    exposure: 'internal',
    memory: 'isolated',
    approvalMode: 'fail',
    profile: 'minimal',
    enabled: true,
    modelBackend: 'local',
    modelPlan: 'local',
    modelName: '',
    spendDailyUsd: '5.00',
    maxTurnsPerRun: '12',
    allowedToolsText: '',
    mcpTools: [],
    delegatesTo: [],
    triggers: [],
    extraCriticalToolsText: '',
    extraCriticalCommandsText: '',
    extraCriticalPathsText: '',
    routines: []
  }
}

export function botDraftFromArchetype(archetype: BotStarterArchetype): BotFormDraft {
  return {
    ...emptyBotFormDraft(),
    id: archetype.id,
    name: archetype.name,
    group: archetype.group,
    tagsText: archetype.tags.join(', '),
    armillaPigment: archetype.pigment,
    armillaGeometry: archetype.geometry,
    soulText: archetype.soulText,
    profile: archetype.profile,
    maxTurnsPerRun: String(archetype.maxTurnsPerRun)
  }
}

export function botFormDraftFromSummary(bot: BotSummaryDTO): BotFormDraft {
  const exposure: 'internal' | 'internet-facing' =
    bot.exposure === 'internet-facing' ? 'internet-facing' : 'internal'
  const visuals = parseBotVisualsFromTags(bot.tags)
  return {
    id: bot.id,
    name: bot.name,
    group: bot.group ?? '',
    tagsText: visuals.userTags.join(', '),
    armillaPigment: visuals.pigment,
    armillaGeometry: visuals.geometry,
    soulText: bot.soul_text ?? '',
    deployment: bot.deployment,
    exposure,
    memory: exposure === 'internet-facing' ? 'isolated' : bot.memory,
    approvalMode: exposure === 'internet-facing' ? 'fail' : bot.approval_mode,
    profile: bot.profile || 'minimal',
    enabled: bot.enabled,
    modelBackend: bot.model.backend || 'local',
    modelPlan: bot.model.plan || '',
    modelName: bot.model.model ?? '',
    spendDailyUsd: String(bot.limits.spend_daily_usd),
    maxTurnsPerRun: String(bot.limits.max_turns_per_run || 12),
    allowedToolsText: bot.allowed_tools.join(', '),
    mcpTools: [...bot.mcp_tools],
    delegatesTo: exposure === 'internet-facing' ? [] : [...bot.delegates_to],
    triggers: bot.triggers.map((t) => ({
      id: t.id,
      kind: t.kind,
      enabled: t.enabled,
      promptTemplate: t.prompt_template,
      rateLimitPerMinute: String(t.rate_limit_per_minute || 10),
      secretEnv: t.secret_env ?? '',
      signatureHeader: t.signature_header ?? 'X-Prometheus-Signature-256',
      replayWindowSeconds: String(t.replay_window_seconds ?? 300),
      requireTimestamp: Boolean(t.require_timestamp),
      allowedEventsText: (t.allowed_events ?? []).join(', '),
      platform: t.platform ?? 'slack',
      channelId: t.channel_id ?? '',
      senderAllowlistText: (t.sender_allowlist ?? []).join(', '),
      mentionOnly: t.mention_only ?? true,
      prefix: t.prefix ?? ''
    })),
    extraCriticalToolsText: bot.extra_critical.tools.join(', '),
    extraCriticalCommandsText: bot.extra_critical.commands.join(', '),
    extraCriticalPathsText: bot.extra_critical.paths.join(', '),
    routines: bot.routines.map((r) => ({
      id: r.id,
      schedule: r.schedule,
      prompt: r.prompt ?? '',
      enabled: r.enabled
    }))
  }
}

export function parseCsvList(raw: string): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const part of raw.split(',')) {
    const clean = part.trim()
    if (clean && !seen.has(clean)) {
      seen.add(clean)
      out.push(clean)
    }
  }
  return out
}

export function validateBotFormDraft(
  draft: BotFormDraft,
  mode: 'create' | 'edit',
  opts?: { initialSoulText?: string }
): string | null {
  if (mode === 'create' && !isValidBotId(draft.id)) {
    return 'Bot ID must be a lowercase slug (letters, digits, hyphens, or underscores; 1–64 chars).'
  }
  if (!draft.name.trim()) {
    return 'Bot name is required.'
  }
  if (mode === 'create' && !draft.soulText.trim()) {
    return 'Soul / persona instructions are required.'
  }
  if (mode === 'edit' && (opts?.initialSoulText ?? '').trim().length > 0 && !draft.soulText.trim()) {
    return 'Soul / persona instructions cannot be blank.'
  }
  if (draft.exposure === 'internet-facing' && draft.memory === 'read_main') {
    return 'Internet-facing bots must use isolated memory.'
  }
  if (draft.exposure === 'internet-facing' && draft.approvalMode === 'ask') {
    return 'Internet-facing bots must fail closed on unattended approvals.'
  }
  if (
    draft.exposure === 'internet-facing' &&
    !(INTERNET_FACING_ALLOWED_PROFILES as readonly string[]).includes(draft.profile.trim())
  ) {
    return `Internet-facing bots require a restricted profile (${INTERNET_FACING_ALLOWED_PROFILES.join(', ')}).`
  }
  if (draft.exposure === 'internet-facing' && draft.mcpTools.length > 0) {
    return 'Internet-facing bots cannot use MCP connector tools.'
  }
  if (draft.exposure === 'internet-facing' && draft.delegatesTo.length > 0) {
    return 'Internet-facing bots cannot delegate to other bots.'
  }
  const selfId = draft.id.trim().toLowerCase()
  if (draft.delegatesTo.length > MAX_BOT_DELEGATES) {
    return `A bot can delegate to at most ${MAX_BOT_DELEGATES} peer bots.`
  }
  for (const target of draft.delegatesTo) {
    const cleanTarget = target.trim().toLowerCase()
    if (!BOT_ID_RE.test(cleanTarget)) {
      return `Invalid delegation target bot ID: ${target}`
    }
    if (selfId && cleanTarget === selfId) {
      return 'A bot cannot delegate to itself.'
    }
  }
  if (draft.triggers.length > MAX_BOT_TRIGGERS) {
    return `A bot can define at most ${MAX_BOT_TRIGGERS} triggers.`
  }
  const triggerIds = new Set<string>()
  for (const t of draft.triggers) {
    const tid = t.id.trim().toLowerCase()
    if (!tid || !TRIGGER_ID_RE.test(tid)) {
      return `Trigger ID "${t.id || '(blank)'}" must be a lowercase slug (letters, digits, hyphens, or underscores).`
    }
    if (triggerIds.has(tid)) return `Duplicate trigger ID: ${tid}`
    triggerIds.add(tid)
    if (!t.promptTemplate.trim()) return `Trigger "${tid}" requires prompt instructions.`
    const rpm = Number(t.rateLimitPerMinute)
    if (!Number.isInteger(rpm) || rpm < 1 || rpm > 60) {
      return `Trigger "${tid}" rate limit must be an integer between 1 and 60 per minute.`
    }
    if (t.kind === 'webhook') {
      const envName = t.secretEnv.trim()
      if (!SECRET_ENV_RE.test(envName)) {
        return `Webhook trigger "${tid}" requires an uppercase env var name (e.g. GITHUB_WEBHOOK_SECRET) — never paste a raw secret.`
      }
      if (FORBIDDEN_SECRET_ENVS.has(envName)) {
        return `Webhook trigger "${tid}" cannot reuse core/provider credential ${envName}.`
      }
      const hdr = t.signatureHeader.trim() || 'X-Prometheus-Signature-256'
      if (!SIGNATURE_HEADER_RE.test(hdr) || FORBIDDEN_SIG_HEADERS.has(hdr.toLowerCase())) {
        return `Webhook trigger "${tid}" has an invalid signature header name.`
      }
      const win = Number(t.replayWindowSeconds)
      if (!Number.isInteger(win) || win < 30 || win > 3600) {
        return `Webhook trigger "${tid}" replay window must be between 30 and 3600 seconds.`
      }
    } else {
      if (!(BOT_TRIGGER_PLATFORMS as readonly string[]).includes(t.platform)) {
        return `Channel trigger "${tid}" must use slack, telegram, or discord.`
      }
      const ch = t.channelId.trim()
      if (!ch || ch.length > 128 || /\s/.test(ch)) {
        return `Channel trigger "${tid}" requires a channel/chat ID without spaces.`
      }
    }
  }
  if (!draft.modelBackend.trim()) {
    return 'Model backend is required (e.g. local, anthropic, openai).'
  }
  if (!draft.spendDailyUsd.trim()) {
    return 'Daily spend cap is required.'
  }
  const spend = Number(draft.spendDailyUsd)
  const localBackend = isLocalBotBackend(draft.modelBackend, draft.modelPlan)
  if (!Number.isFinite(spend) || spend < 0) {
    return 'Daily spend cap must be a non-negative number.'
  }
  if (!localBackend && spend <= 0) {
    return 'API bots require a positive daily spend cap (USD).'
  }
  if (!draft.maxTurnsPerRun.trim()) {
    return 'Max turns per run is required.'
  }
  const turns = Number(draft.maxTurnsPerRun)
  if (!Number.isInteger(turns) || turns < 1) {
    return 'Max turns per run must be a positive integer.'
  }
  const routineIds = new Set<string>()
  for (const r of draft.routines) {
    const rid = r.id.trim()
    if (!rid) return 'Every routine requires an ID.'
    if (routineIds.has(rid)) return `Duplicate routine ID: ${rid}`
    routineIds.add(rid)
    if (!r.schedule.trim()) return `Routine "${rid}" requires a cron schedule.`
    if (!r.prompt.trim()) return `Routine "${rid}" requires a prompt.`
  }
  return null
}

export function buildBotPayload(
  draft: BotFormDraft,
  mode: 'create' | 'edit',
  opts?: {
    initialSoulText?: string
    initialApprovalMode?: BotApprovalMode
    initialMcpTools?: readonly string[]
    initialDelegatesTo?: readonly string[]
    initialTriggersCount?: number
  }
): Record<string, unknown> {
  const memory: BotMemoryMode = draft.exposure === 'internet-facing' ? 'isolated' : draft.memory
  const groupClean = draft.group.trim()
  const modelObj: Record<string, unknown> = {
    backend: draft.modelBackend.trim(),
    plan: draft.modelPlan.trim(),
    ...(draft.modelName.trim() ? { model: draft.modelName.trim() } : { model: null })
  }
  const cleanDelegates =
    draft.exposure === 'internal'
      ? Array.from(
          new Set(
            draft.delegatesTo
              .map((d) => d.trim().toLowerCase())
              .filter((d) => BOT_ID_RE.test(d) && d !== draft.id.trim().toLowerCase())
          )
        )
      : []
  const builtTriggers = draft.triggers.map((t) => {
    const base: Record<string, unknown> = {
      id: t.id.trim().toLowerCase(),
      kind: t.kind,
      enabled: t.enabled,
      prompt_template: t.promptTemplate.trim(),
      rate_limit_per_minute: Number(t.rateLimitPerMinute) || 10
    }
    if (t.kind === 'webhook') {
      const events = parseCsvList(t.allowedEventsText)
      return {
        ...base,
        secret_env: t.secretEnv.trim(),
        signature_header: t.signatureHeader.trim() || 'X-Prometheus-Signature-256',
        replay_window_seconds: Number(t.replayWindowSeconds) || 300,
        require_timestamp: t.requireTimestamp,
        ...(events.length > 0 ? { allowed_events: events } : {})
      }
    }
    const senders = parseCsvList(t.senderAllowlistText)
    const pfx = t.prefix.trim()
    return {
      ...base,
      platform: t.platform,
      channel_id: t.channelId.trim(),
      mention_only: t.mentionOnly,
      ...(senders.length > 0 ? { sender_allowlist: senders } : {}),
      ...(pfx ? { prefix: pfx } : {})
    }
  })
  const payload: Record<string, unknown> = {
    ...(mode === 'create' ? { id: draft.id.trim().toLowerCase() } : {}),
    name: draft.name.trim(),
    group: groupClean || null,
    tags: mergeBotVisualTags(parseCsvList(draft.tagsText), draft.armillaPigment, draft.armillaGeometry),
    deployment: draft.deployment,
    exposure: draft.exposure,
    memory,
    ...((draft.exposure === 'internal' && draft.approvalMode === 'ask') ||
    (mode === 'edit' && opts?.initialApprovalMode === 'ask')
      ? { approval_mode: draft.exposure === 'internal' ? draft.approvalMode : 'fail' }
      : {}),
    profile: draft.profile.trim() || 'minimal',
    enabled: draft.enabled,
    model: modelObj,
    limits: {
      spend_daily_usd:
        isLocalBotBackend(draft.modelBackend, draft.modelPlan) &&
        (!Number.isFinite(Number(draft.spendDailyUsd)) || Number(draft.spendDailyUsd) <= 0)
          ? 5.0
          : Number(draft.spendDailyUsd),
      max_turns_per_run: Number(draft.maxTurnsPerRun)
    },
    allowed_tools: parseCsvList(draft.allowedToolsText),
    ...((draft.exposure === 'internal' && draft.mcpTools.length > 0) ||
    (mode === 'edit' && (opts?.initialMcpTools?.length ?? 0) > 0)
      ? {
          mcp_tools:
            draft.exposure === 'internal'
              ? Array.from(new Set(draft.mcpTools.map((t) => t.trim()).filter(Boolean)))
              : []
        }
      : {}),
    ...(cleanDelegates.length > 0 || (mode === 'edit' && (opts?.initialDelegatesTo?.length ?? 0) > 0)
      ? { delegates_to: cleanDelegates }
      : {}),
    ...(builtTriggers.length > 0 || (mode === 'edit' && (opts?.initialTriggersCount ?? 0) > 0)
      ? { triggers: builtTriggers }
      : {}),
    extra_critical: {
      tools: parseCsvList(draft.extraCriticalToolsText),
      commands: parseCsvList(draft.extraCriticalCommandsText),
      paths: parseCsvList(draft.extraCriticalPathsText)
    },
    routines: draft.routines.map((r) => ({
      id: r.id.trim(),
      schedule: r.schedule.trim(),
      prompt: r.prompt.trim(),
      enabled: r.enabled
    }))
  }
  const trimmedSoul = draft.soulText.trim()
  const soulUnchanged =
    mode === 'edit' &&
    opts?.initialSoulText !== undefined &&
    trimmedSoul === opts.initialSoulText.trim()
  if (trimmedSoul && !soulUnchanged) {
    payload.soul_text = trimmedSoul
  }
  return payload
}
