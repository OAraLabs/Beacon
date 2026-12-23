// Declarative Bots roster, CRUD, runner, and grant run-mode DTOs + pure helpers (WP-X.48 Phase 3).
// Pure TypeScript — no React, no Node/Electron imports — shared by BotsPanel, BotEditorForm, rest.ts, and bots-smoke.

export const BOTS_LIST_PATH = '/api/bots'
export const BOTS_RELOAD_PATH = '/api/bots/reload'

/**
 * Capability names Prometheus lists in the `subscribed` reply's `server_capabilities` when it
 * supports each bots feature. Older daemons (e.g. 0.10.5) omit them, so Beacon hides those
 * controls until advertised while preserving any existing fields already on a bot.
 */
export const BOT_CAPABILITIES = {
  wakeCatchup: 'bot_wake_catchup',
  folderTriggers: 'bot_folder_triggers',
  files: 'bot_files',
  runSummaries: 'bot_run_summaries'
} as const

export interface BotCapabilities {
  wakeCatchup: boolean
  folderTriggers: boolean
  files: boolean
  runSummaries: boolean
}

export const BOT_CAPABILITIES_NONE: BotCapabilities = {
  wakeCatchup: false,
  folderTriggers: false,
  files: false,
  runSummaries: false
}

export function advertisesBotCapabilities(subscribedPayload: unknown): BotCapabilities {
  if (!subscribedPayload || typeof subscribedPayload !== 'object') return { ...BOT_CAPABILITIES_NONE }
  const caps = (subscribedPayload as { server_capabilities?: unknown }).server_capabilities
  if (!Array.isArray(caps)) return { ...BOT_CAPABILITIES_NONE }
  return {
    wakeCatchup: caps.includes(BOT_CAPABILITIES.wakeCatchup),
    folderTriggers: caps.includes(BOT_CAPABILITIES.folderTriggers),
    files: caps.includes(BOT_CAPABILITIES.files),
    runSummaries: caps.includes(BOT_CAPABILITIES.runSummaries)
  }
}

export function botCapabilitiesEqual(
  a: BotCapabilities | null | undefined,
  b: BotCapabilities | null | undefined
): boolean {
  if (a === b) return true
  if (!a || !b) return false
  return (
    a.wakeCatchup === b.wakeCatchup &&
    a.folderTriggers === b.folderTriggers &&
    a.files === b.files &&
    a.runSummaries === b.runSummaries
  )
}

const BOT_ID_RE = /^[a-z0-9](?:[a-z0-9_-]{0,62}[a-z0-9])?$/
const BOT_SKILL_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._ -]{0,127}$/
export const MAX_BOT_SKILLS = 64

export function isValidBotSkillName(name: string): boolean {
  const clean = name.trim()
  if (!clean || clean.includes('..') || clean.includes('/') || clean.includes('\\')) return false
  for (let i = 0; i < clean.length; i++) {
    if (clean.charCodeAt(i) < 32) return false
  }
  return BOT_SKILL_NAME_RE.test(clean)
}

export function normalizeBotSkills(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const out: string[] = []
  for (const item of raw) {
    if (typeof item !== 'string') continue
    const clean = item.trim()
    if (!clean) continue
    const key = clean.toLowerCase()
    if (!seen.has(key)) {
      seen.add(key)
      out.push(clean)
    }
  }
  return out
}

export function mergeBotSkill(existing: readonly string[], skillName: string): string[] {
  const clean = skillName.trim()
  if (!clean || !isValidBotSkillName(clean)) return normalizeBotSkills([...existing])
  return normalizeBotSkills([...existing, clean])
}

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

export function botBrowserSessionPath(botId: string): string {
  return `/api/bots/${normBotId(botId)}/browser-session`
}

export function botBrowserSignInPath(botId: string): string {
  return `/api/bots/${normBotId(botId)}/browser-session/sign-in`
}

function encodeBotRelPath(relPath: string): string {
  const clean = relPath.trim()
  if (!clean) return ''
  // Reject traversal segments, leading slash, backslashes, or NUL by leaving ".." literal so
  // isAllowedDaemonPath always blocks them at the IPC boundary.
  if (clean.startsWith('/') || clean.includes('\\') || clean.includes('\0')) {
    return encodeURIComponent(clean).includes('..') ? encodeURIComponent(clean) : `../${encodeURIComponent(clean)}`
  }
  const segments = clean.split('/').filter((s) => s.length > 0)
  if (segments.some((s) => s === '.' || s === '..')) {
    return encodeURIComponent(clean).includes('..') ? encodeURIComponent(clean) : `../${encodeURIComponent(clean)}`
  }
  // Legitimate filenames containing ".." (e.g. v1..v2.diff) are percent-encoded so they pass
  // isAllowedDaemonPath's `!path.includes('..')` guard while FastAPI decodes the real filename.
  return encodeURIComponent(clean).replace(/\.\./g, '%2E%2E')
}

export function botFilesPath(botId: string, relPath = ''): string {
  const base = `/api/bots/${normBotId(botId)}/files`
  const encoded = encodeBotRelPath(relPath)
  return encoded ? `${base}?path=${encoded}` : base
}

export function botFileReadPath(botId: string, relPath: string): string {
  return `/api/bots/${normBotId(botId)}/files/read?path=${encodeBotRelPath(relPath)}`
}

export const MAX_BOT_WATCH_FOLDERS = 16
export const DEFAULT_WATCH_COOLDOWN_SECONDS = 60
export const MIN_WATCH_COOLDOWN_SECONDS = 10
export const MAX_WATCH_COOLDOWN_SECONDS = 86400
export const DEFAULT_ROUTINE_MISSED_WINDOW_HOURS = 6
export const MAX_ROUTINE_MISSED_WINDOW_HOURS = 72

export function isValidWatchFolderGlob(glob: string): boolean {
  const clean = glob.trim()
  if (!clean || clean.length > 128) return false
  if (clean.includes('/') || clean.includes('\\') || clean.includes('..')) return false
  for (let i = 0; i < clean.length; i++) {
    const code = clean.charCodeAt(i)
    if (code < 32 || code === 127) return false
  }
  return true
}

export function fmtFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  if (bytes < 1024) return `${Math.round(bytes)} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export const MAX_BOT_BROWSER_DOMAINS = 32
const DNS_LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/
const NUMERIC_OR_HEX_LABEL_RE = /^(?:\d+|0x[0-9a-f]+)$/i
const LOCAL_DOMAIN_SUFFIXES = ['.localhost', '.local', '.internal', '.home.arpa', '.localdomain']

export function normalizeBrowserDomain(raw: string): string | null {
  const s = raw.trim().toLowerCase()
  if (!s || s.length > 253) return null
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]
    if (s.charCodeAt(i) <= 32 || '/\\:@?#%[]'.includes(ch)) return null
  }
  const wildcard = s.startsWith('*.')
  const base = wildcard ? s.slice(2) : s
  if (!base || base.includes('*') || base.startsWith('.') || base.endsWith('.') || base.includes('..')) {
    return null
  }
  const labels = base.split('.')
  if (labels.length < 2) return null
  if (labels.some((lbl) => !DNS_LABEL_RE.test(lbl))) return null
  if (NUMERIC_OR_HEX_LABEL_RE.test(labels[labels.length - 1])) return null
  if (labels.every((lbl) => NUMERIC_OR_HEX_LABEL_RE.test(lbl))) return null
  if (base === 'localhost' || LOCAL_DOMAIN_SUFFIXES.some((sfx) => base.endsWith(sfx))) return null
  return wildcard ? `*.${base}` : base
}

export function parseBrowserDomainsText(raw: string): { valid: string[]; invalid: string[] } {
  const seen = new Set<string>()
  const valid: string[] = []
  const invalid: string[] = []
  for (const part of raw.split(/[\s,]+/)) {
    const clean = part.trim()
    if (!clean) continue
    const norm = normalizeBrowserDomain(clean)
    if (!norm) {
      invalid.push(clean)
    } else if (!seen.has(norm)) {
      seen.add(norm)
      valid.push(norm)
    }
  }
  return { valid, invalid }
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

export type BotThreadKind = 'main' | 'routine' | 'trigger' | 'handoff' | 'other'

export interface BotThreadOption {
  sessionId: string
  suffix: string
  kind: BotThreadKind
  label: string
  messageCount: number
  lastActive?: number
  updatedAt?: string
}

/** Parse a daemon bot session id (`bot:<bot_id>:<suffix>`) strictly without matching prefix-colliding bot ids. */
export function parseBotSessionId(sessionId: string): { botId: string; suffix: string } | null {
  if (typeof sessionId !== 'string' || !sessionId.startsWith('bot:')) return null
  const rest = sessionId.slice(4)
  const sep = rest.indexOf(':')
  if (sep <= 0 || sep >= rest.length - 1) return null
  const botId = rest.slice(0, sep).toLowerCase()
  const suffix = rest.slice(sep + 1)
  if (!BOT_ID_RE.test(botId) || !suffix.trim()) return null
  return { botId, suffix }
}

/** Classify a bot session suffix into a user-friendly thread label for the Bots chat switcher. */
export function botThreadKindAndLabel(suffix: string): { kind: BotThreadKind; label: string } {
  const clean = suffix.trim()
  if (!clean || clean === 'main') return { kind: 'main', label: 'Main chat' }
  if (clean.startsWith('routine-') || clean.startsWith('routine:')) {
    const id = clean.slice('routine-'.length).trim()
    return { kind: 'routine', label: id ? `Routine · ${id}` : 'Routine' }
  }
  if (clean.startsWith('trigger-') || clean.startsWith('trigger:')) {
    const id = clean.slice('trigger-'.length).trim()
    return { kind: 'trigger', label: id ? `Trigger · ${id}` : 'Trigger' }
  }
  if (clean.startsWith('handoff-') || clean.startsWith('handoff:')) {
    const id = clean.slice('handoff-'.length).trim()
    return { kind: 'handoff', label: id ? `Handoff · ${id}` : 'Handoff' }
  }
  return { kind: 'other', label: clean }
}

function threadTimestampMs(t: { lastActive?: number; updatedAt?: string }): number {
  if (typeof t.lastActive === 'number' && Number.isFinite(t.lastActive) && t.lastActive > 0) {
    return t.lastActive
  }
  if (typeof t.updatedAt === 'string' && t.updatedAt) {
    const parsed = Date.parse(t.updatedAt)
    if (Number.isFinite(parsed)) return parsed
  }
  return Number.NaN
}

/** Build the ordered thread switcher list for a bot: always `Main chat` first, followed by any routine/trigger/handoff threads sorted by recency. */
export function botThreadsForBot(
  botId: string,
  sessions: readonly { id: string; messageCount?: number; lastActive?: number; updatedAt?: string }[]
): BotThreadOption[] {
  const cleanId = botId.trim().toLowerCase()
  if (!BOT_ID_RE.test(cleanId)) return []
  const mainId = botSessionId(cleanId, 'main')
  let mainEntry: BotThreadOption = {
    sessionId: mainId,
    suffix: 'main',
    kind: 'main',
    label: 'Main chat',
    messageCount: 0
  }
  const others: BotThreadOption[] = []
  const seen = new Set<string>([mainId])

  for (const s of sessions) {
    if (!s || typeof s.id !== 'string') continue
    const parsed = parseBotSessionId(s.id)
    if (!parsed || parsed.botId !== cleanId) continue
    const msgCount = typeof s.messageCount === 'number' && Number.isFinite(s.messageCount) && s.messageCount > 0 ? s.messageCount : 0
    if (s.id === mainId || parsed.suffix === 'main') {
      mainEntry = {
        ...mainEntry,
        messageCount: msgCount,
        lastActive: s.lastActive,
        updatedAt: s.updatedAt
      }
      continue
    }
    if (seen.has(s.id)) continue
    seen.add(s.id)
    const { kind, label } = botThreadKindAndLabel(parsed.suffix)
    others.push({
      sessionId: s.id,
      suffix: parsed.suffix,
      kind,
      label,
      messageCount: msgCount,
      lastActive: s.lastActive,
      updatedAt: s.updatedAt
    })
  }

  others.sort((a, b) => {
    const ta = threadTimestampMs(a)
    const tb = threadTimestampMs(b)
    if (Number.isFinite(ta) && Number.isFinite(tb) && ta !== tb) return tb - ta
    if (Number.isFinite(ta) !== Number.isFinite(tb)) return Number.isFinite(tb) ? 1 : -1
    return a.sessionId.localeCompare(b.sessionId)
  })

  return [mainEntry, ...others]
}

/** Short human summary of a bot's configured model/backend for chat headers and composer readouts. */
export function botModelSummaryLabel(bot: Pick<BotSummaryDTO, 'model'>): string {
  const backend = (bot.model.backend || '').trim()
  const model = (bot.model.model || '').trim()
  if (backend && model) return `${backend} · ${model}`
  if (model) return model
  if (backend) return backend
  return 'local'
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

export type BotRoutineMissedPolicy = 'skip' | 'run_once'

export interface BotRoutineDTO {
  id: string
  schedule: string
  enabled: boolean
  prompt?: string
  missed_policy?: BotRoutineMissedPolicy
  missed_window_hours?: number
}

export interface BotWatchFolderDTO {
  id: string
  path: string
  glob: string
  enabled: boolean
  cooldown_seconds: number
  prompt?: string
}

export interface BotLocalQueueDTO {
  interactive_active: number
  background_active: number
  background_waiting: number
  max_concurrent_bg: number
}

export interface BotRunsSummaryDTO {
  window_hours: number
  total: number
  completed: number
  failed: number
  timed_out: number
  budget_exceeded: number
  cancelled: number
  paused: number
  catch_up: number
  cost_usd: number
}

export interface BotRunHistoryEntryDTO {
  bot_id: string
  routine_id: string | null
  status: string
  started_at: number
  finished_at: number
  run_id?: string
  cost_usd?: number
  error?: string
  catch_up?: boolean
}

export interface BotWorkspaceFileEntryDTO {
  name: string
  type: 'dir' | 'file'
  size: number
  mtime: number
}

export interface BotWorkspaceFilesDTO {
  workspace: string
  path: string
  entries: BotWorkspaceFileEntryDTO[]
  truncated: boolean
}

export interface BotWorkspaceFileReadDTO {
  path: string
  size: number
  truncated: boolean
  binary: boolean
  content: string
}

export interface BotBrowserDTO {
  enabled: boolean
  persistent: boolean
  allowed_domains: string[]
}

export interface BotBrowserSessionStatusDTO {
  bot_id: string
  enabled: boolean
  persistent: boolean
  allowed_domains: string[]
  profile_exists: boolean
  has_session_data: boolean
  playwright_available: boolean
  sign_in_active: boolean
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
  skills: string[]
  browser: BotBrowserDTO
  delegates_to: string[]
  triggers: BotTriggerDTO[]
  extra_critical: BotExtraCriticalDTO
  routines: BotRoutineDTO[]
  watch_folders: BotWatchFolderDTO[]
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
  local_queue?: BotLocalQueueDTO
  runs_summary?: BotRunsSummaryDTO
}

export interface BotDetailDTO {
  bot: BotSummaryDTO
  grants: BotGrantDTO[]
  recent_spend: BotSpendEntryDTO[]
  recent_runs: BotRunHistoryEntryDTO[]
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
  const rawBrowser = isRecord(raw.browser) ? raw.browser : {}
  const browserEnabled = bool(rawBrowser.enabled, false)
  const browserDomains = strList(rawBrowser.allowed_domains)
    .map((d) => normalizeBrowserDomain(d))
    .filter((d): d is string => d !== null)
  const rawRoutines = Array.isArray(raw.routines) ? raw.routines : []
  const routines: BotRoutineDTO[] = rawRoutines
    .filter(isRecord)
    .map((r) => {
      const mp: BotRoutineMissedPolicy = r.missed_policy === 'run_once' ? 'run_once' : 'skip'
      const rawWin = num(r.missed_window_hours, DEFAULT_ROUTINE_MISSED_WINDOW_HOURS)
      const win = Math.max(1, Math.min(MAX_ROUTINE_MISSED_WINDOW_HOURS, Math.round(rawWin)))
      return {
        id: str(r.id),
        schedule: str(r.schedule),
        enabled: bool(r.enabled, true),
        ...(typeof r.prompt === 'string' ? { prompt: r.prompt } : {}),
        missed_policy: mp,
        missed_window_hours: win
      }
    })
    .filter((r) => r.id.length > 0)

  const rawWatchFolders = Array.isArray(raw.watch_folders) ? raw.watch_folders : []
  const watchFolders: BotWatchFolderDTO[] =
    exposure !== 'internal'
      ? []
      : rawWatchFolders
          .filter(isRecord)
          .map((w) => ({
            id: str(w.id).trim(),
            path: str(w.path).trim(),
            glob: str(w.glob, '*').trim() || '*',
            enabled: bool(w.enabled, true),
            cooldown_seconds: Math.max(
              MIN_WATCH_COOLDOWN_SECONDS,
              Math.min(MAX_WATCH_COOLDOWN_SECONDS, Math.round(num(w.cooldown_seconds, DEFAULT_WATCH_COOLDOWN_SECONDS)))
            ),
            ...(typeof w.prompt === 'string' ? { prompt: w.prompt } : {})
          }))
          .filter((w) => w.id.length > 0 && w.path.length > 0)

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
    skills: normalizeBotSkills(raw.skills),
    browser: {
      enabled: browserEnabled,
      persistent: browserEnabled && bool(rawBrowser.persistent, false),
      allowed_domains: Array.from(new Set(browserDomains))
    },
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
    watch_folders: watchFolders,
    ...(typeof raw.soul === 'string' ? { soul: raw.soul } : {}),
    ...(typeof raw.soul_text === 'string' ? { soul_text: raw.soul_text } : {})
  }
}

export function parseBotBrowserSessionStatus(raw: unknown): BotBrowserSessionStatusDTO | null {
  if (!isRecord(raw)) return null
  const botId = str(raw.bot_id).trim()
  if (!botId) return null
  return {
    bot_id: botId,
    enabled: bool(raw.enabled, false),
    persistent: bool(raw.persistent, false),
    allowed_domains: strList(raw.allowed_domains)
      .map((d) => normalizeBrowserDomain(d))
      .filter((d): d is string => d !== null),
    profile_exists: bool(raw.profile_exists, false),
    has_session_data: bool(raw.has_session_data, false),
    playwright_available: bool(raw.playwright_available, false),
    sign_in_active: bool(raw.sign_in_active, false)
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

export function parseBotRunHistoryEntry(raw: unknown): BotRunHistoryEntryDTO | null {
  if (!isRecord(raw)) return null
  const botId = str(raw.bot_id).trim()
  if (!botId) return null
  return {
    bot_id: botId,
    routine_id: typeof raw.routine_id === 'string' && raw.routine_id.trim() ? raw.routine_id.trim() : null,
    status: str(raw.status, 'unknown'),
    started_at: num(raw.started_at, 0),
    finished_at: num(raw.finished_at, num(raw.started_at, 0)),
    ...(typeof raw.run_id === 'string' && raw.run_id ? { run_id: raw.run_id } : {}),
    ...(typeof raw.cost_usd === 'number' && Number.isFinite(raw.cost_usd) ? { cost_usd: Math.max(0, raw.cost_usd) } : {}),
    ...(typeof raw.error === 'string' && raw.error ? { error: raw.error } : {}),
    ...(raw.catch_up === true ? { catch_up: true } : {})
  }
}

export function parseBotWorkspaceFiles(raw: unknown): BotWorkspaceFilesDTO | null {
  if (!isRecord(raw)) return null
  const rawEntries = Array.isArray(raw.entries) ? raw.entries : []
  const entries: BotWorkspaceFileEntryDTO[] = rawEntries
    .filter(isRecord)
    .map((e) => ({
      name: str(e.name),
      type: (e.type === 'dir' ? 'dir' : 'file') as 'dir' | 'file',
      size: Math.max(0, Math.round(num(e.size, 0))),
      mtime: num(e.mtime, 0)
    }))
    .filter(
      (e) =>
        e.name.length > 0 &&
        e.name !== '.' &&
        e.name !== '..' &&
        !e.name.includes('/') &&
        !e.name.includes('\\') &&
        !e.name.includes('\0')
    )
  return {
    workspace: str(raw.workspace),
    path: str(raw.path),
    entries,
    truncated: bool(raw.truncated, false)
  }
}

export function parseBotWorkspaceFileRead(raw: unknown): BotWorkspaceFileReadDTO | null {
  if (!isRecord(raw)) return null
  const path = str(raw.path).trim()
  if (!path) return null
  return {
    path,
    size: Math.max(0, Math.round(num(raw.size, 0))),
    truncated: bool(raw.truncated, false),
    binary: bool(raw.binary, false),
    content: str(raw.content)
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
  const localQueue: BotLocalQueueDTO | undefined = isRecord(raw.local_queue)
    ? {
        interactive_active: Math.max(0, Math.round(num(raw.local_queue.interactive_active, 0))),
        background_active: Math.max(0, Math.round(num(raw.local_queue.background_active, 0))),
        background_waiting: Math.max(0, Math.round(num(raw.local_queue.background_waiting, 0))),
        max_concurrent_bg: Math.max(1, Math.round(num(raw.local_queue.max_concurrent_bg, 1)))
      }
    : undefined
  const runsSummary: BotRunsSummaryDTO | undefined = isRecord(raw.runs_summary)
    ? {
        window_hours: Math.max(0, num(raw.runs_summary.window_hours, 24)),
        total: Math.max(0, Math.round(num(raw.runs_summary.total, 0))),
        completed: Math.max(0, Math.round(num(raw.runs_summary.completed, 0))),
        failed: Math.max(0, Math.round(num(raw.runs_summary.failed, 0))),
        timed_out: Math.max(0, Math.round(num(raw.runs_summary.timed_out, 0))),
        budget_exceeded: Math.max(0, Math.round(num(raw.runs_summary.budget_exceeded, 0))),
        cancelled: Math.max(0, Math.round(num(raw.runs_summary.cancelled, 0))),
        paused: Math.max(0, Math.round(num(raw.runs_summary.paused, 0))),
        catch_up: Math.max(0, Math.round(num(raw.runs_summary.catch_up, 0))),
        cost_usd: Math.max(0, num(raw.runs_summary.cost_usd, 0))
      }
    : undefined
  return {
    bots,
    errors,
    paused: bool(raw.paused, false),
    bots_dir: str(raw.bots_dir),
    ...(localQueue ? { local_queue: localQueue } : {}),
    ...(runsSummary ? { runs_summary: runsSummary } : {})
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
  const recentRuns = Array.isArray(raw.recent_runs)
    ? raw.recent_runs.map(parseBotRunHistoryEntry).filter((r): r is BotRunHistoryEntryDTO => r !== null)
    : []
  return {
    bot,
    grants,
    recent_spend: recentSpend,
    recent_runs: recentRuns,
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
  missedPolicy?: BotRoutineMissedPolicy
  missedWindowHours?: string
}

export interface BotFormWatchFolder {
  id: string
  path: string
  glob: string
  prompt: string
  enabled: boolean
  cooldownSeconds: string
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
  skills: string[]
  browserEnabled: boolean
  browserPersistent: boolean
  browserDomainsText: string
  delegatesTo: string[]
  triggers: BotFormTrigger[]
  extraCriticalToolsText: string
  extraCriticalCommandsText: string
  extraCriticalPathsText: string
  routines: BotFormRoutine[]
  watchFolders: BotFormWatchFolder[]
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
    skills: [],
    browserEnabled: false,
    browserPersistent: false,
    browserDomainsText: '',
    delegatesTo: [],
    triggers: [],
    extraCriticalToolsText: '',
    extraCriticalCommandsText: '',
    extraCriticalPathsText: '',
    routines: [],
    watchFolders: []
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
    skills: normalizeBotSkills(bot.skills),
    browserEnabled: exposure === 'internet-facing' ? false : bot.browser.enabled,
    browserPersistent: exposure === 'internet-facing' ? false : bot.browser.persistent,
    browserDomainsText: exposure === 'internet-facing' ? '' : bot.browser.allowed_domains.join(', '),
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
      enabled: r.enabled,
      missedPolicy: r.missed_policy ?? 'skip',
      missedWindowHours: String(r.missed_window_hours ?? DEFAULT_ROUTINE_MISSED_WINDOW_HOURS)
    })),
    watchFolders:
      exposure === 'internet-facing'
        ? []
        : bot.watch_folders.map((w) => ({
            id: w.id,
            path: w.path,
            glob: w.glob || '*',
            prompt: w.prompt ?? '',
            enabled: w.enabled,
            cooldownSeconds: String(w.cooldown_seconds || DEFAULT_WATCH_COOLDOWN_SECONDS)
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
  if (draft.exposure === 'internet-facing' && draft.browserEnabled) {
    return 'Internet-facing bots cannot enable browser automation or persistent browser profiles.'
  }
  if (draft.browserEnabled) {
    const parsedDomains = parseBrowserDomainsText(draft.browserDomainsText)
    if (parsedDomains.invalid.length > 0) {
      return `Invalid browser domain: "${parsedDomains.invalid[0]}". Use public domains like github.com or *.linear.app.`
    }
    if (parsedDomains.valid.length === 0) {
      return 'Browser automation requires at least one allowed public HTTPS domain (e.g. github.com).'
    }
    if (parsedDomains.valid.length > MAX_BOT_BROWSER_DOMAINS) {
      return `Browser allowed domains may contain at most ${MAX_BOT_BROWSER_DOMAINS} entries.`
    }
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
  const normSkills = normalizeBotSkills(draft.skills)
  if (normSkills.length > MAX_BOT_SKILLS) {
    return `A bot can be assigned at most ${MAX_BOT_SKILLS} skills.`
  }
  for (const sk of normSkills) {
    if (!isValidBotSkillName(sk)) {
      return `Invalid skill name: "${sk}".`
    }
  }
  const routineIds = new Set<string>()
  for (const r of draft.routines) {
    const rid = r.id.trim()
    if (!rid) return 'Every routine requires an ID.'
    if (routineIds.has(rid)) return `Duplicate routine ID: ${rid}`
    routineIds.add(rid)
    if (!r.schedule.trim()) return `Routine "${rid}" requires a cron schedule.`
    if (!r.prompt.trim()) return `Routine "${rid}" requires a prompt.`
    if (r.missedPolicy === 'run_once') {
      const win = Number((r.missedWindowHours ?? String(DEFAULT_ROUTINE_MISSED_WINDOW_HOURS)).trim())
      if (!Number.isInteger(win) || win < 1 || win > MAX_ROUTINE_MISSED_WINDOW_HOURS) {
        return `Routine "${rid}" wake catch-up window must be an integer between 1 and ${MAX_ROUTINE_MISSED_WINDOW_HOURS} hours.`
      }
    }
  }
  const watchFolders = draft.watchFolders ?? []
  if (draft.exposure === 'internet-facing' && watchFolders.length > 0) {
    return 'Internet-facing bots cannot use local folder triggers.'
  }
  if (watchFolders.length > MAX_BOT_WATCH_FOLDERS) {
    return `A bot can watch at most ${MAX_BOT_WATCH_FOLDERS} local folders.`
  }
  const watchIds = new Set<string>()
  for (const w of watchFolders) {
    const wid = w.id.trim()
    if (!wid || !isValidBotId(wid)) return `Folder trigger ID "${wid || '(empty)'}" must be a valid lowercase slug.`
    if (watchIds.has(wid)) return `Duplicate folder trigger ID: ${wid}`
    watchIds.add(wid)
    const p = w.path.trim()
    if (!p || (!p.startsWith('/') && !p.startsWith('~'))) {
      return `Folder trigger "${wid}" path must be an absolute path (or start with ~).`
    }
    const g = w.glob.trim() || '*'
    if (!isValidWatchFolderGlob(g)) {
      return `Folder trigger "${wid}" glob must be a filename-only pattern (e.g. *.pdf).`
    }
    if (!w.prompt.trim()) return `Folder trigger "${wid}" requires a prompt.`
    const cd = Number(w.cooldownSeconds.trim() || String(DEFAULT_WATCH_COOLDOWN_SECONDS))
    if (!Number.isInteger(cd) || cd < MIN_WATCH_COOLDOWN_SECONDS || cd > MAX_WATCH_COOLDOWN_SECONDS) {
      return `Folder trigger "${wid}" cooldown must be an integer between ${MIN_WATCH_COOLDOWN_SECONDS} and ${MAX_WATCH_COOLDOWN_SECONDS} seconds.`
    }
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
    initialSkills?: readonly string[]
    initialBrowserEnabled?: boolean
    initialWatchFoldersCount?: number
    initialDelegatesTo?: readonly string[]
    initialTriggersCount?: number
    wakeCatchupSupported?: boolean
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
    ...((draft.exposure === 'internal' && draft.browserEnabled) ||
    (mode === 'edit' && opts?.initialBrowserEnabled === true)
      ? {
          browser:
            draft.exposure === 'internal' && draft.browserEnabled
              ? {
                  enabled: true,
                  persistent: Boolean(draft.browserPersistent),
                  allowed_domains: parseBrowserDomainsText(draft.browserDomainsText).valid
                }
              : {
                  enabled: false,
                  persistent: false,
                  allowed_domains: []
                }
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
    routines: draft.routines.map((r) => {
      const wakeSupported = opts?.wakeCatchupSupported === true
      const mp: BotRoutineMissedPolicy =
        r.missedPolicy === 'run_once'
          ? 'run_once'
          : r.missedPolicy === 'skip'
            ? 'skip'
            : wakeSupported
              ? 'run_once'
              : 'skip'
      const rawWin = Number((r.missedWindowHours ?? String(DEFAULT_ROUTINE_MISSED_WINDOW_HOURS)).trim())
      const win =
        Number.isInteger(rawWin) && rawWin >= 1 && rawWin <= MAX_ROUTINE_MISSED_WINDOW_HOURS
          ? rawWin
          : DEFAULT_ROUTINE_MISSED_WINDOW_HOURS
      const includeWakeFields = wakeSupported || mp === 'run_once'
      return {
        id: r.id.trim(),
        schedule: r.schedule.trim(),
        prompt: r.prompt.trim(),
        enabled: r.enabled,
        ...(includeWakeFields ? { missed_policy: mp, missed_window_hours: win } : {})
      }
    }),
    ...((draft.exposure === 'internal' && (draft.watchFolders?.length ?? 0) > 0) ||
    (mode === 'edit' && (opts?.initialWatchFoldersCount ?? 0) > 0)
      ? {
          watch_folders:
            draft.exposure === 'internal'
              ? (draft.watchFolders ?? []).map((w) => {
                  const rawCd = Number(w.cooldownSeconds.trim() || String(DEFAULT_WATCH_COOLDOWN_SECONDS))
                  const safeCd = Number.isFinite(rawCd) ? Math.round(rawCd) : DEFAULT_WATCH_COOLDOWN_SECONDS
                  return {
                    id: w.id.trim().toLowerCase(),
                    path: w.path.trim(),
                    glob: w.glob.trim() || '*',
                    prompt: w.prompt.trim(),
                    enabled: w.enabled,
                    cooldown_seconds: Math.max(
                      MIN_WATCH_COOLDOWN_SECONDS,
                      Math.min(MAX_WATCH_COOLDOWN_SECONDS, safeCd)
                    )
                  }
                })
              : []
        }
      : {})
  }
  const normSkills = normalizeBotSkills(draft.skills)
  const hadInitialSkills = mode === 'edit' && (opts?.initialSkills?.length ?? 0) > 0
  if (normSkills.length > 0 || hadInitialSkills) {
    payload.skills = normSkills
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
