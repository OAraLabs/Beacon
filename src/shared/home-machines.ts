// Config → Models → "Your own hardware" (home machines contract: Prometheus PR 2 `backend_settings`).
// Pure model (no Electron, no Node I/O): capability check, route helpers, strict parsers that
// never read any key field, name validation & suggestion, internet confirmation rules, refusal copy
// in plain words, and key scrubbing / generic-write refusal.
//
// In the repo: no private names, addresses, or model names. Examples use `gpu_box` and
// `http://gpu-box:8000/v1`.

export const BACKEND_SETTINGS_CAPABILITY = 'backend_settings'

export const BACKENDS_PATH = '/api/backends'
export const BACKENDS_CHECK_PATH = '/api/backends/check'
export const backendPutPath = (name: string): string => `/api/backends/${encodeURIComponent(name)}`
export const backendDeletePath = (name: string): string => `/api/backends/${encodeURIComponent(name)}`
export const backendTestPath = (name: string): string => `/api/backends/${encodeURIComponent(name)}/test`

/** Paths where Prometheus probes a home server or sends a small tool test before answering,
 *  so they need a longer HTTP timeout than the default 8 s. */
export function isSlowBackendPath(path: string): boolean {
  return path === BACKENDS_CHECK_PATH || path.startsWith('/api/backends/')
}

/** Fail-closed capability check from the WS `subscribed` payload. */
export function advertisesBackendSettings(subscribedPayload: unknown): boolean {
  if (!subscribedPayload || typeof subscribedPayload !== 'object' || Array.isArray(subscribedPayload)) return false
  const caps = (subscribedPayload as { server_capabilities?: unknown }).server_capabilities
  return Array.isArray(caps) && caps.includes(BACKEND_SETTINGS_CAPABILITY)
}

export type MachinePlace = 'this_computer' | 'home_network' | 'tailnet' | 'internet'

export interface HomeMachineSaved {
  model: string | null
  models: string[] | null
  contextLimit: number | null
}

/** One row returned by `GET /api/backends` when `backend_settings` is enabled.
 *  Deliberately NEVER carries an API key or env variable name; only `keySet`.
 *  `saved` is what `prometheus.yaml` actually sets (null where omitted), distinct from
 *  measured/detected `model` and `nCtx`. */
export interface HomeMachineRow {
  name: string
  provider: string
  engine: string | null
  baseUrl: string | null
  ok: boolean
  probed: boolean
  stale: boolean
  model: string | null
  modelPath: string | null
  nCtx: number | null
  latencyMs: number | null
  probedAt: string | null
  error: string | null
  changedAt: string | null
  loadedModels: string[]
  availableModels: string[]
  /** False for `local` (and any non-editable entry). */
  editable: boolean
  keySet: boolean
  isFallback: boolean
  chats: number
  saved: HomeMachineSaved
}

export interface CheckedModel {
  id: string
  window: number | null
  usable: boolean
  reason: string | null
}

export interface MachineCheckRequest {
  base_url: string
  api_key?: string
  /** Optional saved machine name when re-checking during Edit, so Prometheus reuses its saved key
   *  for the same scheme, host, and port. */
  name?: string
}

export type MachineCheckResult =
  | {
      ok: true
      provider: string
      engine: string
      baseUrl: string
      place: MachinePlace
      models: CheckedModel[]
      /** Plain-language summary, e.g. "vLLM, 2 models, 128k". */
      summary: string
    }
  | {
      ok: false
      reason: string
      code: string | null
      status: number | null
    }

export interface MachineSaveRequest {
  name: string
  base_url: string
  /** Omitted on Edit keeps current value; `null` clears; non-empty string sets. */
  model?: string | null
  /** Omitted keeps current value; `null` clears. Never populated with the server's whole list. */
  models?: string[] | null
  /** Omitted on Edit keeps current value; `null` clears; positive integer sets. */
  context_limit?: number | null
  /** Omitted → keep saved key; `""` → remove saved key; non-empty → set/replace key. */
  api_key?: string
  confirm_internet?: boolean
}

export type MachineSaveResult =
  | {
      ok: true
      machine: HomeMachineRow | null
      chatCommandsAfterRestart: boolean
    }
  | {
      ok: false
      error: string
      code: string | null
      needsInternetConfirm: boolean
      status: number | null
    }

export type MachineDeleteResult =
  | { ok: true; chatsMoved: number }
  | { ok: false; error: string; code: string | null; status: number | null }

export type MachineTestResult =
  | { ok: true; answers: boolean; tools: boolean; ms: number | null; reason: string | null; summary: string }
  | { ok: false; error: string; code: string | null; status: number | null }

export type HomeMachinesListResult =
  | { ok: true; machines: HomeMachineRow[] }
  | { ok: false; error: string; code: string | null; status: number | null }

export const MACHINE_NAME_RE = /^[a-z0-9_]{1,32}$/
/** Names that collide with route structure (`/api/backends/check`) or the built-in non-editable
 *  `local` entry and must never be targeted by PUT/DELETE. */
export const STRUCTURAL_RESERVED_NAMES = new Set(['local', 'check'])
export const RESERVED_MACHINE_NAMES = new Set([
  'local',
  'check',
  'default',
  'all',
  'cloud',
  'main',
  'auto',
  'none',
  'probe',
  'test'
])

export const HOME_MACHINES_COPY = {
  addMachine: '+ Add a machine',
  internetConfirm: 'Your chats will be sent to this address.',
  urlPlaceholder: 'http://gpu-box:8000/v1',
  keyPlaceholderAdd: 'Optional — saved on the Prometheus computer, never shown again',
  keyPlaceholderKeep: 'Leave blank to keep the saved key',
  afterRestartNote: (name: string): string =>
    `Saved ${name}. Available in Beacon now; Telegram, Slack, and Discord pick up /${name} after a restart.`,
  savedNote: (name: string): string => `Saved ${name}.`,
  removedNote: (name: string, chatsMoved: number): string =>
    chatsMoved === 0
      ? `Removed ${name}.`
      : chatsMoved === 1
        ? `Removed ${name}. 1 chat went back to the main model.`
        : `Removed ${name}. ${chatsMoved} chats went back to the main model.`,
  removeConfirmPrompt: (name: string, chats: number): string =>
    chats === 0
      ? `Remove ${name}? No chats are using it right now.`
      : chats === 1
        ? `Remove ${name}? 1 chat will go back to the main model.`
        : `Remove ${name}? ${chats} chats will go back to the main model.`,
  fallbackNote: 'This machine is the fallback, so it cannot be removed while it is in use.',
  editMainModelNote: 'This is also your main model. If you change its address, choose it again under Main model.',
  placeLabel: {
    this_computer: 'this computer',
    home_network: 'home network',
    tailnet: 'tailnet',
    internet: 'internet'
  } satisfies Record<MachinePlace, string>
} as const

const ENGINE_LABELS: Record<string, string> = {
  vllm: 'vLLM',
  ollama: 'Ollama',
  llama_cpp: 'llama.cpp',
  'llama.cpp': 'llama.cpp',
  lm_studio: 'LM Studio',
  lmstudio: 'LM Studio',
  tensorfold: 'TensorFold',
  openai_compatible: 'OpenAI-compatible'
}

export function displayEngineName(engine: string | null | undefined, provider?: string | null): string {
  const raw = (engine ?? '').trim() || (provider ?? '').trim()
  if (!raw) return 'Model server'
  const low = raw.toLowerCase()
  return Object.hasOwn(ENGINE_LABELS, low) ? ENGINE_LABELS[low] : raw
}

/** Format a context window (tokens) cleanly for plain prose ("128k", "32k", "4096"). */
export function formatWindowTokens(tokens: number | null | undefined): string | null {
  if (typeof tokens !== 'number' || !Number.isFinite(tokens) || tokens <= 0) return null
  if (tokens >= 1024 && tokens % 1024 === 0) return `${tokens / 1024}k`
  if (tokens >= 1000) return `${Math.round(tokens / 1024)}k`
  return String(Math.round(tokens))
}

/** Plain-language summary of a `POST /api/backends/check` answer, e.g. `"vLLM, 2 models, 128k"`. */
export function formatCheckSummary(
  engine: string | null | undefined,
  provider: string | null | undefined,
  models: readonly CheckedModel[]
): string {
  const parts: string[] = [displayEngineName(engine, provider)]
  const count = models.length
  parts.push(count === 1 ? '1 model' : `${count} models`)
  let maxWin = 0
  for (const m of models) {
    if (typeof m.window === 'number' && Number.isFinite(m.window) && m.window > maxWin) {
      maxWin = m.window
    }
  }
  const winLabel = formatWindowTokens(maxWin > 0 ? maxWin : null)
  if (winLabel) parts.push(winLabel)
  return parts.join(', ')
}

/** Engines that serve a single model and name it themselves (`model`/`models` are never saved). */
export const SINGLE_MODEL_PROVIDERS = new Set(['llama_cpp', 'tensorfold'])

export function isSingleModelProvider(provider: string | null | undefined, engine?: string | null): boolean {
  const p = (provider ?? '').trim().toLowerCase()
  const e = (engine ?? '').trim().toLowerCase()
  return SINGLE_MODEL_PROVIDERS.has(p) || p === 'llama.cpp' || SINGLE_MODEL_PROVIDERS.has(e) || e === 'llama.cpp'
}

export interface BuildMachineSaveInput {
  mode: 'add' | 'edit'
  name: string
  baseUrl: string
  model: string
  contextLimit: string
  apiKey: string
  clearKey: boolean
  confirmInternet: boolean
  /** Detected provider/engine (on Add, llama_cpp and tensorfold omit `model`). */
  provider?: string | null
  engine?: string | null
  /** On Edit, the row's `saved` values before any user edits. Only changed fields are sent. */
  initialSaved?: {
    model: string
    contextLimit: string
  }
}

/** Build the exact `PUT /api/backends/{name}` payload following CONTRACT v2:
 *  - Add sends the one picked model (never the server's whole `models` list; omitted for llama.cpp/TensorFold).
 *  - Edit starts from `saved` and sends ONLY what the person changed (`null` clears a previously saved value;
 *    unchanged fields are omitted so measured windows/models are never saved). */
export function buildMachineSavePayload(
  input: BuildMachineSaveInput
): { ok: true; payload: MachineSaveRequest } | { ok: false; error: string } {
  const name = input.name.trim()
  const baseUrl = input.baseUrl.trim()
  const model = input.model.trim()
  const ctxStr = input.contextLimit.trim()

  let parsedCtx: number | undefined
  if (ctxStr) {
    const n = Number(ctxStr)
    if (!Number.isInteger(n) || n <= 0) {
      return { ok: false, error: 'Context limit must be a positive whole number.' }
    }
    parsedCtx = n
  }

  const payload: MachineSaveRequest = { name, base_url: baseUrl }

  if (input.mode === 'add') {
    if (model && !isSingleModelProvider(input.provider, input.engine)) {
      payload.model = model
    }
    if (parsedCtx !== undefined) {
      payload.context_limit = parsedCtx
    }
  } else {
    const prevModel = (input.initialSaved?.model ?? '').trim()
    const prevCtx = (input.initialSaved?.contextLimit ?? '').trim()
    if (model !== prevModel) {
      payload.model = model ? model : null
    }
    if (ctxStr !== prevCtx) {
      payload.context_limit = parsedCtx !== undefined ? parsedCtx : null
    }
  }

  const keyTrimmed = input.apiKey.trim()
  if (input.mode === 'edit' && input.clearKey) {
    payload.api_key = ''
  } else if (keyTrimmed) {
    payload.api_key = keyTrimmed
  }

  if (input.confirmInternet) {
    payload.confirm_internet = true
  }

  return { ok: true, payload }
}

/** Plain-language summary of `POST /api/backends/{name}/test`. */
export function formatTestSummary(
  answers: boolean,
  tools: boolean,
  ms: number | null,
  reason?: string | null
): string {
  const timing = typeof ms === 'number' && Number.isFinite(ms) ? ` in ${Math.round(ms)} ms` : ''
  if (answers && tools) return `Answered and ran a test tool${timing}.`
  if (answers && !tools) return `Answered${timing}, but did not run a test tool.`
  const r = (reason ?? '').trim()
  if (r === 'slow') return 'The machine was too slow to answer (gave up after 25 s).'
  if (r && Object.hasOwn(HOME_MACHINE_ERRORS, r)) return HOME_MACHINE_ERRORS[r]
  if (r && !SAFE_ERROR_CODE_RE.test(r)) return r
  return `Did not answer the test request${timing}.`
}

/** Validate a machine name locally before sending: `[a-z0-9_]{1,32}`, not reserved. */
export function validateMachineName(raw: string): string | null {
  const name = raw.trim()
  if (!name) return 'Give this machine a short name (letters, numbers, or underscores).'
  if (!MACHINE_NAME_RE.test(name)) {
    return 'Use 1 to 32 lowercase letters, numbers, or underscores.'
  }
  if (RESERVED_MACHINE_NAMES.has(name)) {
    return `"${name}" is reserved by Prometheus. Pick another name.`
  }
  return null
}

/** Basic URL sanity check before sending to main/daemon (daemon enforces the full address rules). */
export function validateMachineUrl(raw: string): string | null {
  const s = raw.trim()
  if (!s) return 'Enter the machine address, like http://gpu-box:8000/v1.'
  if (s.length > 512) return 'That address is too long.'
  try {
    const u = new URL(s)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') {
      return 'The address must start with http:// or https://.'
    }
    if (u.username || u.password) {
      return 'Remove the username and password from the address and use the key field instead.'
    }
    if (u.search || u.hash || s.includes('?') || s.includes('#')) {
      return 'Remove any query string or #fragment from the address.'
    }
    if (!u.hostname) return 'Enter a host name or IP address.'
    return null
  } catch {
    return 'Enter an http:// or https:// address, like http://gpu-box:8000/v1.'
  }
}

/** Suggest a valid `[a-z0-9_]{1,32}` machine name from its address (e.g. `http://gpu-box:8000/v1` → `gpu_box`). */
export function suggestMachineName(
  baseUrl: string,
  engine?: string | null,
  existingNames: readonly string[] = []
): string {
  const taken = new Set(existingNames.map((n) => n.toLowerCase()))
  let base = ''
  try {
    const u = new URL(baseUrl.trim())
    const host = u.hostname.replace(/^\[|\]$/g, '').toLowerCase()
    const isIp = /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(':')
    if (host && host !== 'localhost' && !isIp) {
      const label = host.split('.')[0] ?? ''
      base = label.replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '')
    }
  } catch {
    /* fall back to engine */
  }
  if (!base || RESERVED_MACHINE_NAMES.has(base)) {
    const eng = (engine ?? '').toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '')
    base = eng && !RESERVED_MACHINE_NAMES.has(eng) ? eng : 'machine'
  }
  base = base.slice(0, 28)
  if (!base || !MACHINE_NAME_RE.test(base) || RESERVED_MACHINE_NAMES.has(base)) base = 'machine'
  if (!taken.has(base) && !RESERVED_MACHINE_NAMES.has(base)) return base
  for (let n = 2; n < 100; n++) {
    const cand = `${base.slice(0, 32 - String(n).length - 1)}_${n}`
    if (!taken.has(cand) && !RESERVED_MACHINE_NAMES.has(cand)) return cand
  }
  return 'machine_2'
}

// ── Strict parsers (never read any key field) ────────────────────────────────────────────────────

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null)
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const strList = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.trim().length > 0).map((x) => x.trim()) : []

function parsePlace(v: unknown): MachinePlace {
  if (v === 'this_computer' || v === 'home_network' || v === 'tailnet' || v === 'internet') return v
  // Fail safe to 'internet' if an unknown place value arrives, so confirmation is required.
  return 'internet'
}

function parseSavedConfig(raw: unknown): HomeMachineSaved {
  if (!isObj(raw)) return { model: null, models: null, contextLimit: null }
  const ctx = num(raw.context_limit)
  return {
    model: str(raw.model),
    models: Array.isArray(raw.models) ? strList(raw.models) : null,
    contextLimit: ctx !== null && ctx > 0 ? Math.floor(ctx) : null
  }
}

export function parseHomeMachineRow(raw: unknown): HomeMachineRow | null {
  if (!isObj(raw)) return null
  const name = str(raw.name)
  if (!name) return null
  const editable = name !== 'local' && raw.editable === true
  const chatsRaw = num(raw.chats)
  // Deliberately NOT reading any `api_key` or `api_key_env` field.
  return {
    name,
    provider: str(raw.provider) ?? 'unknown',
    engine: str(raw.engine),
    baseUrl: str(raw.base_url),
    ok: raw.ok === true,
    probed: raw.probed === true,
    stale: raw.stale === true,
    model: str(raw.model),
    modelPath: str(raw.model_path),
    nCtx: num(raw.n_ctx),
    latencyMs: num(raw.latency_ms),
    probedAt: str(raw.probed_at),
    error: str(raw.error),
    changedAt: str(raw.changed_at),
    loadedModels: strList(raw.loaded_models),
    availableModels: strList(raw.available_models),
    editable,
    keySet: raw.key_set === true,
    isFallback: raw.is_fallback === true,
    chats: chatsRaw !== null && chatsRaw >= 0 ? Math.floor(chatsRaw) : 0,
    saved: parseSavedConfig(raw.saved)
  }
}

export function parseHomeMachinesList(raw: unknown): HomeMachineRow[] {
  const list = Array.isArray(raw)
    ? raw
    : isObj(raw) && Array.isArray(raw.backends)
      ? raw.backends
      : isObj(raw) && isObj(raw.backends)
        ? Object.entries(raw.backends).map(([k, v]) => (isObj(v) ? { ...v, name: v.name ?? k } : v))
        : []
  const out: HomeMachineRow[] = []
  for (const item of list) {
    const row = parseHomeMachineRow(item)
    if (row) out.push(row)
  }
  return out
}

const SAFE_ERROR_CODE_RE = /^[a-z0-9_]{1,48}$/
const safeErrorCode = (v: unknown): string | null =>
  typeof v === 'string' && SAFE_ERROR_CODE_RE.test(v) ? v : null

export function parseMachineCheck(raw: unknown): MachineCheckResult {
  if (!isObj(raw)) {
    return { ok: false, reason: 'Prometheus returned an answer Beacon could not read.', code: null, status: null }
  }
  if (raw.ok !== true || str(raw.reason) !== null) {
    const rawReason = str(raw.reason)
    const rawDetail = str(raw.detail)
    const code = safeErrorCode(raw.error) ?? safeErrorCode(rawReason)
    let reason: string
    if (code && Object.hasOwn(HOME_MACHINE_ERRORS, code)) {
      reason = HOME_MACHINE_ERRORS[code]
    } else if (rawReason && !SAFE_ERROR_CODE_RE.test(rawReason)) {
      reason = rawReason
    } else if (rawDetail && !SAFE_ERROR_CODE_RE.test(rawDetail)) {
      reason = rawDetail
    } else {
      // setup-probe.md: an unknown reason is read as "could not check", never as found.
      reason = 'Could not check that address.'
    }
    return { ok: false, reason, code, status: null }
  }
  const provider = str(raw.provider) ?? 'openai_compatible'
  const engine = str(raw.engine) ?? provider
  const baseUrl = str(raw.base_url) ?? ''
  const place = parsePlace(raw.place)
  const rawModels = Array.isArray(raw.models) ? raw.models : []
  const models: CheckedModel[] = []
  for (const item of rawModels) {
    if (!isObj(item)) continue
    const id = str(item.id)
    if (!id) continue
    const w = num(item.window)
    models.push({
      id,
      window: w !== null && w > 0 ? Math.round(w) : null,
      usable: item.usable !== false,
      reason: str(item.reason)
    })
  }
  return {
    ok: true,
    provider,
    engine,
    baseUrl,
    place,
    models,
    summary: formatCheckSummary(engine, provider, models)
  }
}

export function parseMachineTest(raw: unknown): MachineTestResult {
  if (!isObj(raw)) {
    return { ok: false, error: 'Prometheus returned a test answer Beacon could not read.', code: null, status: null }
  }
  if (typeof raw.answers !== 'boolean') {
    const code = safeErrorCode(raw.error)
    return {
      ok: false,
      error: (code && Object.hasOwn(HOME_MACHINE_ERRORS, code) ? HOME_MACHINE_ERRORS[code] : null) ?? str(raw.detail) ?? 'The test did not return a usable answer.',
      code,
      status: null
    }
  }
  const answers = raw.answers
  const tools = raw.tools === true
  const ms = num(raw.ms)
  const reason = str(raw.reason)
  return {
    ok: true,
    answers,
    tools,
    ms,
    reason,
    summary: formatTestSummary(answers, tools, ms, reason)
  }
}

// ── Plain-language refusal codes & key protection ────────────────────────────────────────────────

export const INTERNET_CONFIRM_CODES = new Set([
  'confirm_internet',
  'confirm_internet_required',
  'internet_confirm_required',
  'internet_backend',
  'remote_backend'
])

export const HOME_MACHINE_ERRORS: Record<string, string> = {
  operator_only: 'Only the owner of this Prometheus can change its home machines.',
  invalid_body: 'Prometheus could not read that change.',
  unknown_field: 'Prometheus did not recognise part of that change (it may need a newer Beacon).',
  bad_name: 'Use 1 to 32 lowercase letters, numbers, or underscores.',
  reserved_name: 'That name is reserved by Prometheus. Pick another name.',
  not_editable: 'The main local model cannot be edited or removed here.',
  local_not_editable: 'The main local model cannot be edited or removed here.',
  read_only: 'This machine cannot be changed from Beacon.',
  unknown_backend: 'That machine is no longer saved (another device may have changed the list). The list has been refreshed.',
  in_use: 'This machine is set as the fallback, so it cannot be removed while it is in use.',
  bad_url: 'Enter an http:// or https:// address without a login, query string, or fragment.',
  url_credentials: 'Remove the username and password from the address and use the key field instead.',
  blocked_address: 'That address is blocked (link-local and cloud metadata addresses are not allowed).',
  plaintext_key: 'A key can only be sent over https:// to an internet address.',
  confirm_internet: 'Your chats will be sent to this address. Confirm before saving.',
  confirm_internet_required: 'Your chats will be sent to this address. Confirm before saving.',
  internet_confirm_required: 'Your chats will be sent to this address. Confirm before saving.',
  internet_backend: 'Your chats will be sent to this address. Confirm before saving.',
  remote_backend: 'Your chats will be sent to this address. Confirm before saving.',
  bad_key: 'Prometheus would not accept that key (it is too long or contains unsupported characters).',
  key_for_other_host: 'The address changed, so enter a new API key or remove the saved key before saving.',
  key_in_use: "The main model still uses this machine's key at the old address. Choose another main model first, or add this as a new machine.",
  bad_model: 'Prometheus did not accept that model name.',
  bad_context_limit: 'Context limit must be a positive whole number.',
  config_changed: 'prometheus.yaml changed while this was being saved, so nothing was saved. Refresh and try again.',
  no_config_file: 'Prometheus was started without a settings file, so machines cannot be saved here.',
  save_failed: 'Prometheus could not save the change; nothing was changed.',
  unreachable: 'Could not reach a model server at that address.',
  check_failed: 'That address did not answer like a supported model server.',
  probe_failed: 'That address did not answer like a supported model server.',
  auth_failed: 'The server refused the key (or needs one).',
  unauthorized: 'The server refused the key (or needs one).',
  // setup-probe.md reasons (for Check, PUT 400 refusals, and per-model reasons)
  needs_key: 'This server needs an API key (it refused the check without one).',
  not_ai: 'Something answered at that address, but it does not look like a supported model server.',
  no_answer: 'Nothing answered at that address in time.',
  refused: 'That address refused the connection (nothing is listening on that port).',
  name_not_found: 'Could not find a computer with that name on the network.',
  short_context: 'The model context window is too small for Prometheus (needs at least 24k).',
  none_loaded: 'No model is loaded in that server right now. Load a model there and check again.',
  no_chat: 'That server only serves models that cannot chat (such as embeddings).',
  no_models: 'That server answered, but it has no models available.',
  bad_target: 'Enter a valid http:// or https:// address for the model server.',
  slow: 'The machine was too slow to answer (gave up after 25 s).',
  too_large: 'The server answered with too much data to read.',
  too_many: 'Too many machines are already saved.',
  registry_unavailable: 'Prometheus started without a backend registry.'
}

/** Short plain-language labels for per-model `reason` codes from `POST /api/backends/check`. */
export const MODEL_REASON_WORDS: Record<string, string> = {
  short_context: 'context window too small',
  none_loaded: 'not loaded',
  no_chat: 'cannot chat',
  no_models: 'no models available',
  needs_key: 'needs an API key',
  not_ai: 'not a supported model server',
  no_answer: 'did not answer in time',
  refused: 'connection refused',
  name_not_found: 'host name not found',
  bad_target: 'invalid address'
}

/** Translate a per-model `reason` code from `POST /api/backends/check` into plain words. */
export function modelReasonWords(reason: string | null | undefined): string | null {
  const r = (reason ?? '').trim()
  if (!r) return null
  if (Object.hasOwn(MODEL_REASON_WORDS, r)) return MODEL_REASON_WORDS[r]
  if (Object.hasOwn(HOME_MACHINE_ERRORS, r)) return HOME_MACHINE_ERRORS[r]
  if (SAFE_ERROR_CODE_RE.test(r)) return 'not usable'
  return r
}

/** Pull the JSON error body out of RestClient's `"HTTP nnn: METHOD path — <body>"` message. */
export function extractErrorBody(msg: string): string {
  const cut = msg.indexOf(' — ')
  return cut >= 0 ? msg.slice(cut + 3).trim() : msg.trim()
}

export function extractErrorCode(rawBody: string): string | null {
  try {
    const parsed: unknown = JSON.parse(rawBody)
    if (isObj(parsed) && typeof parsed.error === 'string' && /^[a-z0-9_]{1,48}$/.test(parsed.error)) {
      return parsed.error
    }
  } catch {
    /* non-JSON body */
  }
  return null
}

/** Translate a daemon refusal body/message into plain Beacon words + safe machine code. */
export function homeMachineErrorWords(rawMsg: string): { message: string; code: string | null } {
  const body = extractErrorBody(rawMsg)
  let code: string | null = null
  let reasonCode: string | null = null
  let detail: string | null = null
  try {
    const parsed: unknown = JSON.parse(body)
    if (isObj(parsed)) {
      code = safeErrorCode(parsed.error)
      reasonCode = safeErrorCode(parsed.reason)
      const rawDetail = str(parsed.detail)
      const rawReason = str(parsed.reason)
      if (rawDetail && !SAFE_ERROR_CODE_RE.test(rawDetail)) {
        detail = rawDetail.slice(0, 240)
      } else if (rawReason && !SAFE_ERROR_CODE_RE.test(rawReason)) {
        detail = rawReason.slice(0, 240)
      }
    }
  } catch {
    /* non-JSON error */
  }
  if (code && Object.hasOwn(HOME_MACHINE_ERRORS, code)) {
    return { message: HOME_MACHINE_ERRORS[code], code }
  }
  if (reasonCode && Object.hasOwn(HOME_MACHINE_ERRORS, reasonCode)) {
    return { message: HOME_MACHINE_ERRORS[reasonCode], code: code ?? reasonCode }
  }
  if (detail) return { message: detail, code: code ?? reasonCode }
  if (/timeout|aborted/i.test(rawMsg)) {
    return { message: 'The request timed out before the server answered.', code: 'timeout' }
  }
  if (/not connected|ECONNREFUSED|fetch failed/i.test(rawMsg)) {
    return { message: 'Beacon is not connected to Prometheus right now.', code: 'not_connected' }
  }
  return { message: 'Prometheus could not complete that request.', code: code ?? reasonCode }
}

function bodyHasApiKey(value: unknown, depth = 0): boolean {
  if (depth > 16) return true // fail closed on deeply nested payloads
  if (Array.isArray(value)) {
    for (const item of value) {
      if (bodyHasApiKey(item, depth + 1)) return true
    }
    return false
  }
  if (!isObj(value)) return false
  for (const [k, v] of Object.entries(value)) {
    if (k === 'api_key') return true
    if (bodyHasApiKey(v, depth + 1)) return true
  }
  return false
}

/** Whether a generic `IPC.DAEMON_WRITE` call is trying to carry an `api_key` to `/api/backends/...`.
 *  Home machine keys must travel ONLY through the dedicated `HOME_MACHINES_CHECK` / `HOME_MACHINES_PUT`
 *  main-process channels, which scrub every answer and refusal.
 *  Normalizes paths the same way WHATWG URL / fetch does (dot segments, backslashes, ASCII tab/CR/LF,
 *  percent-encoding, query/hash) and fails closed on malformed URLs or percent sequences. */
export function carriesBackendKey(path: string, body: unknown): boolean {
  if (!bodyHasApiKey(body)) return false
  let pathname: string
  try {
    pathname = new URL(path, 'http://local').pathname
  } catch {
    return true // fail closed
  }
  let decoded = pathname
  for (let i = 0; i < 3; i++) {
    let next: string
    try {
      next = decodeURIComponent(decoded)
    } catch {
      return true // malformed % escape in path — fail closed
    }
    if (next === decoded) break
    decoded = next
  }
  let resolved: string
  try {
    resolved = new URL(decoded, 'http://local').pathname
  } catch {
    return true // fail closed
  }
  const normalized = resolved.replace(/\/+/g, '/').toLowerCase()
  return normalized === BACKENDS_PATH || normalized.startsWith(`${BACKENDS_PATH}/`)
}

function utf8Base64(s: string): string {
  const bytes = new TextEncoder().encode(s)
  let bin = ''
  for (const b of bytes) bin += String.fromCharCode(b)
  return btoa(bin)
}

function keyVariants(k: string): string[] {
  const set = new Set<string>()
  const add = (v: string): void => {
    if (v.length > 0) set.add(v)
  }
  add(k)
  add(JSON.stringify(k).slice(1, -1))
  add(encodeURIComponent(k))
  const b64 = utf8Base64(k)
  add(b64)
  const b64NoPad = b64.replace(/=+$/, '')
  if (b64NoPad.length >= 4) add(b64NoPad)
  return [...set].sort((a, z) => z.length - a.length)
}

const SHORT_KEY_WITHHELD = 'The server answer was withheld because it may contain the key.'

/** Scrub a key (and its JSON-escaped, URL-encoded, base64, and end-truncated forms) out of the
 *  ENTIRE returned string — never skipping text before `" — "`. Short keys (< 8 chars) withhold
 *  the whole text if any encoded variant appears. */
export function scrubMachineKey(text: string, key: string): string {
  const k = key.trim()
  if (!k || !text) return text
  const variants = keyVariants(k)
  if (k.length < 8) {
    for (const f of variants) {
      if (text.includes(f)) return SHORT_KEY_WITHHELD
      if (f.length >= 4) {
        for (let n = f.length - 1; n >= 4; n--) {
          if (text.endsWith(f.slice(0, n))) return SHORT_KEY_WITHHELD
        }
      }
    }
    return text
  }
  let out = text
  for (const f of variants) {
    if (f.length >= 4 && out.includes(f)) {
      out = out.split(f).join('•••')
    }
  }
  for (const f of variants) {
    if (f.length < 4) continue
    for (let n = f.length - 1; n >= 4; n--) {
      if (out.endsWith(f.slice(0, n))) {
        out = `${out.slice(0, out.length - n)}•••`
        break
      }
    }
  }
  return out
}

/** Drop a refusal `code` if scrubbing the submitted key would modify it. */
export function scrubErrorCode(code: string | null, key: string): string | null {
  if (!code) return null
  if (!SAFE_ERROR_CODE_RE.test(code)) return null
  const k = key.trim()
  if (!k) return code
  return scrubMachineKey(code, k) === code ? code : null
}

export function scrubCheckResult(res: MachineCheckResult, key: string): MachineCheckResult {
  const k = key.trim()
  if (!k) return res
  if (!res.ok) {
    return {
      ...res,
      reason: scrubMachineKey(res.reason, k),
      code: scrubErrorCode(res.code, k)
    }
  }
  return {
    ...res,
    provider: scrubMachineKey(res.provider, k),
    engine: scrubMachineKey(res.engine, k),
    baseUrl: scrubMachineKey(res.baseUrl, k),
    summary: scrubMachineKey(res.summary, k),
    models: res.models.map((m) => ({
      ...m,
      id: scrubMachineKey(m.id, k),
      reason: m.reason === null ? null : scrubMachineKey(m.reason, k)
    }))
  }
}

export function scrubMachineRow(row: HomeMachineRow | null, key: string): HomeMachineRow | null {
  const k = key.trim()
  if (!row || !k) return row
  const s = (x: string | null): string | null => (x === null ? null : scrubMachineKey(x, k))
  return {
    ...row,
    name: scrubMachineKey(row.name, k),
    provider: scrubMachineKey(row.provider, k),
    engine: s(row.engine),
    baseUrl: s(row.baseUrl),
    model: s(row.model),
    modelPath: s(row.modelPath),
    probedAt: s(row.probedAt),
    error: s(row.error),
    changedAt: s(row.changedAt),
    loadedModels: row.loadedModels.map((x) => scrubMachineKey(x, k)),
    availableModels: row.availableModels.map((x) => scrubMachineKey(x, k)),
    saved: {
      model: s(row.saved.model),
      models: row.saved.models ? row.saved.models.map((x) => scrubMachineKey(x, k)) : null,
      contextLimit: row.saved.contextLimit
    }
  }
}
