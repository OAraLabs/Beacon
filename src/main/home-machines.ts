// Main-process bridge for Home Machines (Config → Models → "Your own hardware", capability `backend_settings`).
// No Electron import so headless smoke tests drive every handler directly against a real loopback stand-in server.
//
// THE KEY RULE: an `api_key` travels renderer → this handler → Prometheus once, is never logged or
// persisted in Beacon, is never read back from any response, and is scrubbed from every returned
// string and error before anything reaches the renderer (same pattern as src/main/speech-voice.ts).
import { httpStatusFromError } from '@shared/daemon-api'
import type { DaemonWriteMethod } from '@shared/ipc'
import {
  BACKENDS_CHECK_PATH,
  BACKENDS_PATH,
  INTERNET_CONFIRM_CODES,
  MACHINE_NAME_RE,
  STRUCTURAL_RESERVED_NAMES,
  backendDeletePath,
  backendPutPath,
  backendTestPath,
  homeMachineErrorWords,
  parseHomeMachineRow,
  parseHomeMachinesList,
  parseMachineCheck,
  parseMachineTest,
  scrubCheckResult,
  scrubErrorCode,
  scrubMachineKey,
  scrubMachineRow,
  validateMachineUrl,
  type HomeMachinesListResult,
  type MachineCheckResult,
  type MachineDeleteResult,
  type MachineSaveResult,
  type MachineTestResult
} from '@shared/home-machines'

export interface HomeMachinesConnection {
  getDaemon(path: string): Promise<unknown>
  writeDaemon(path: string, body?: unknown, method?: DaemonWriteMethod): Promise<unknown>
}

export interface HomeMachinesDeps {
  getConnection: () => HomeMachinesConnection | null
}

function connOrFail(deps: HomeMachinesDeps): HomeMachinesConnection {
  const conn = deps.getConnection()
  if (!conn) throw new Error('not connected to Prometheus')
  return conn
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** GET /api/backends — returns today's rows plus editable, engine, key_set, is_fallback, chats. */
export async function homeMachinesList(deps: HomeMachinesDeps): Promise<HomeMachinesListResult> {
  try {
    const raw = await connOrFail(deps).getDaemon(BACKENDS_PATH)
    return { ok: true, machines: parseHomeMachinesList(raw) }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    const { message, code } = homeMachineErrorWords(msg)
    return { ok: false, error: message, code, status: httpStatusFromError(msg) }
  }
}

/** POST /api/backends/check — probes an address with an optional key; saves nothing. */
export async function homeMachinesCheck(deps: HomeMachinesDeps, args: unknown): Promise<MachineCheckResult> {
  const a = isObj(args) ? args : {}
  const baseUrl = typeof a.base_url === 'string' ? a.base_url.trim() : ''
  const urlErr = validateMachineUrl(baseUrl)
  if (urlErr) return { ok: false, reason: urlErr, code: 'bad_url', status: null }

  const key = typeof a.api_key === 'string' ? a.api_key.trim() : ''
  if (key.length > 4096) {
    return { ok: false, reason: 'That key is too long.', code: 'bad_key', status: null }
  }
  const body: Record<string, unknown> = { base_url: baseUrl }
  if (key) body.api_key = key
  if (typeof a.name === 'string' && a.name.trim()) {
    const checkName = a.name.trim()
    if (!MACHINE_NAME_RE.test(checkName) || STRUCTURAL_RESERVED_NAMES.has(checkName)) {
      return { ok: false, reason: 'Use 1 to 32 lowercase letters, numbers, or underscores.', code: 'bad_name', status: null }
    }
    body.name = checkName
  }

  try {
    const raw = await connOrFail(deps).writeDaemon(BACKENDS_CHECK_PATH, body, 'POST')
    return scrubCheckResult(parseMachineCheck(raw), key)
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    const { message, code } = homeMachineErrorWords(msg)
    return {
      ok: false,
      reason: scrubMachineKey(message, key),
      code: scrubErrorCode(code, key),
      status: httpStatusFromError(msg)
    }
  }
}

/** PUT /api/backends/{name} — add or replace a home machine. Key omitted keeps saved key; `""` removes it. */
export async function homeMachinesPut(deps: HomeMachinesDeps, args: unknown): Promise<MachineSaveResult> {
  const a = isObj(args) ? args : {}
  const name = typeof a.name === 'string' ? a.name.trim() : ''
  if (!MACHINE_NAME_RE.test(name)) {
    return {
      ok: false,
      error: 'Use 1 to 32 lowercase letters, numbers, or underscores.',
      code: 'bad_name',
      needsInternetConfirm: false,
      status: null
    }
  }
  if (STRUCTURAL_RESERVED_NAMES.has(name)) {
    return {
      ok: false,
      error: name === 'local' ? 'The main local model cannot be edited or removed here.' : `"${name}" is reserved by Prometheus. Pick another name.`,
      code: name === 'local' ? 'not_editable' : 'reserved_name',
      needsInternetConfirm: false,
      status: null
    }
  }

  const baseUrl = typeof a.base_url === 'string' ? a.base_url.trim() : ''
  const urlErr = validateMachineUrl(baseUrl)
  if (urlErr) {
    return { ok: false, error: urlErr, code: 'bad_url', needsInternetConfirm: false, status: null }
  }

  const body: Record<string, unknown> = { base_url: baseUrl }
  if ('model' in a && a.model !== undefined) {
    if (a.model === null) {
      body.model = null
    } else if (typeof a.model === 'string' && a.model.trim()) {
      body.model = a.model.trim().slice(0, 256)
    }
  }
  if ('models' in a && a.models !== undefined) {
    if (a.models === null) {
      body.models = null
    } else if (Array.isArray(a.models)) {
      const cleanModels = a.models
        .filter((m): m is string => typeof m === 'string' && m.trim().length > 0)
        .map((m) => m.trim().slice(0, 256))
        .slice(0, 128)
      if (cleanModels.length > 0) body.models = cleanModels
    }
  }
  if ('context_limit' in a && a.context_limit !== undefined) {
    if (a.context_limit === null) {
      body.context_limit = null
    } else if (typeof a.context_limit === 'number' && Number.isInteger(a.context_limit) && a.context_limit > 0) {
      body.context_limit = a.context_limit
    } else {
      return {
        ok: false,
        error: 'Context limit must be a positive whole number.',
        code: 'bad_context_limit',
        needsInternetConfirm: false,
        status: null
      }
    }
  }
  if (a.confirm_internet === true) {
    body.confirm_internet = true
  }

  let sentKey = ''
  if ('api_key' in a && a.api_key !== undefined) {
    if (typeof a.api_key !== 'string' || a.api_key.length > 4096) {
      return {
        ok: false,
        error: 'Prometheus would not accept that key.',
        code: 'bad_key',
        needsInternetConfirm: false,
        status: null
      }
    }
    sentKey = a.api_key.trim()
    // Empty string explicitly clears a saved key; omitted keeps it.
    body.api_key = sentKey
  }

  try {
    const raw = await connOrFail(deps).writeDaemon(backendPutPath(name), body, 'PUT')
    const rec = isObj(raw) ? raw : {}
    const row = parseHomeMachineRow(isObj(rec.backend) ? rec.backend : rec)
    const chatCommandsAfterRestart = rec.chat_commands === 'after_restart'
    return {
      ok: true,
      machine: scrubMachineRow(row, sentKey),
      chatCommandsAfterRestart
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    const { message, code } = homeMachineErrorWords(msg)
    const safeCode = scrubErrorCode(code, sentKey)
    return {
      ok: false,
      error: scrubMachineKey(message, sentKey),
      code: safeCode,
      needsInternetConfirm: safeCode !== null && INTERNET_CONFIRM_CODES.has(safeCode),
      status: httpStatusFromError(msg)
    }
  }
}

/** DELETE /api/backends/{name} — remove a saved machine; 409 in_use if it is the fallback. */
export async function homeMachinesDelete(deps: HomeMachinesDeps, nameRaw: unknown): Promise<MachineDeleteResult> {
  const name = typeof nameRaw === 'string' ? nameRaw.trim() : ''
  if (!MACHINE_NAME_RE.test(name) || name === 'local') {
    return {
      ok: false,
      error: name === 'local' ? 'The main local model cannot be edited or removed here.' : 'Invalid machine name.',
      code: name === 'local' ? 'not_editable' : 'bad_name',
      status: null
    }
  }
  try {
    const raw = await connOrFail(deps).writeDaemon(backendDeletePath(name), undefined, 'DELETE')
    const moved = isObj(raw) && typeof raw.chats_moved === 'number' && Number.isFinite(raw.chats_moved)
      ? Math.max(0, Math.floor(raw.chats_moved))
      : 0
    return { ok: true, chatsMoved: moved }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    const { message, code } = homeMachineErrorWords(msg)
    return { ok: false, error: message, code, status: httpStatusFromError(msg) }
  }
}

/** POST /api/backends/{name}/test — one small made-up tool request: `{answers, tools, ms}`. */
export async function homeMachinesTest(deps: HomeMachinesDeps, nameRaw: unknown): Promise<MachineTestResult> {
  const name = typeof nameRaw === 'string' ? nameRaw.trim() : ''
  if (!MACHINE_NAME_RE.test(name)) {
    return { ok: false, error: 'Invalid machine name.', code: 'bad_name', status: null }
  }
  try {
    const raw = await connOrFail(deps).writeDaemon(backendTestPath(name), undefined, 'POST')
    return parseMachineTest(raw)
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    const { message, code } = homeMachineErrorWords(msg)
    return { ok: false, error: message, code, status: httpStatusFromError(msg) }
  }
}
