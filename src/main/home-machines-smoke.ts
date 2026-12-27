// Home machines smoke — headless (ELECTRON_RUN_AS_NODE), no real daemon:
//
//   1. Pure model (@shared/home-machines): capability fail-closed, check summary ("vLLM, 2 models, 128k"),
//      name validation & suggestion (`http://gpu-box:8000/v1` → `gpu_box`), internet confirmation copy,
//      plain words for every refusal code, key scrubbing, and generic DAEMON_WRITE key refusal.
//   2. Live loopback stand-in server following CONTRACT.md:
//      - ConnectionManager WS `subscribed` with/without `backend_settings` (and cleared on stop).
//      - Main-process `homeMachinesList/Check/Put/Delete/Test` against real HTTP endpoints:
//        * list (`local` non-editable + saved machine)
//        * check (`http://gpu-box:8000/v1` → vLLM, 2 models, 128k; key scrubbed even if echoed in error)
//        * check internet URL (`place: 'internet'`)
//        * save internet URL without `confirm_internet` → refused with needsInternetConfirm; with it → saved
//        * save new `gpu_box` with api_key → key_set=true, key absent from answer, chat_commands=after_restart
//        * edit keeping key (api_key omitted) and clearing key (api_key: "")
//        * test → answers+tools and answers-without-tools summaries
//        * remove fallback → 409 in_use in plain words
//        * remove non-fallback → chats_moved returned
//        * non-owner (403 operator_only) → plain words
//   3. Source pins: capability gate on ModelKeysTab, `local` non-editable, internet confirmation copy,
//      dedicated main-process IPC channels, and generic DAEMON_WRITE refusal for `api_key`.
//
// Run: npm run build && npm run smoke:home-machines
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { WebSocketServer } from 'ws'
import {
  BACKEND_SETTINGS_CAPABILITY,
  HOME_MACHINES_COPY,
  HOME_MACHINE_ERRORS,
  MODEL_REASON_WORDS,
  advertisesBackendSettings,
  buildMachineSavePayload,
  carriesBackendKey,
  formatCheckSummary,
  formatTestSummary,
  homeMachineErrorWords,
  modelReasonWords,
  parseHomeMachinesList,
  parseMachineCheck,
  parseMachineTest,
  scrubCheckResult,
  scrubMachineKey,
  scrubMachineRow,
  suggestMachineName,
  validateMachineName,
  validateMachineUrl
} from '@shared/home-machines'
import { scrubWriteError } from '@shared/connectors'
import { ConnectionManager } from './connection'
import { RestClient } from './connection/rest'
import {
  homeMachinesCheck,
  homeMachinesDelete,
  homeMachinesList,
  homeMachinesPut,
  homeMachinesTest
} from './home-machines'

let failures = 0
function assert(cond: boolean, what: string): void {
  console.log(`[smoke] ${cond ? 'PASS' : 'FAIL'}  ${what}`)
  if (!cond) failures++
}

const SRC = join(fileURLToPath(import.meta.url), '../../../src')
const read = (rel: string): string => readFileSync(join(SRC, rel), 'utf8')

function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => chunks.push(c))
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>)
      } catch {
        resolve({})
      }
    })
  })
}

async function main(): Promise<void> {
  // ── 1. Pure model ────────────────────────────────────────────────────────────
  assert(
    advertisesBackendSettings({ server_capabilities: ['projects', BACKEND_SETTINGS_CAPABILITY] }) === true &&
      advertisesBackendSettings({ server_capabilities: ['projects', 'pillars'] }) === false &&
      advertisesBackendSettings({}) === false &&
      advertisesBackendSettings(null) === false &&
      advertisesBackendSettings({ server_capabilities: 'backend_settings' }) === false,
    'advertisesBackendSettings is fail-closed and true only when server_capabilities includes backend_settings'
  )

  assert(
    formatCheckSummary('vllm', 'vllm', [
      { id: 'example-7b', window: 131072, usable: true, reason: null },
      { id: 'example-7b-lora', window: 131072, usable: true, reason: null }
    ]) === 'vLLM, 2 models, 128k' &&
      formatCheckSummary('ollama', 'ollama', [{ id: 'example-7b', window: 32768, usable: true, reason: null }]) ===
        'Ollama, 1 model, 32k' &&
      formatTestSummary(true, true, 142.4) === 'Answered and ran a test tool in 142 ms.' &&
      formatTestSummary(true, false, 95) === 'Answered in 95 ms, but did not run a test tool.',
    'check and test summaries read in plain words ("vLLM, 2 models, 128k", test tool outcomes)'
  )

  assert(
    suggestMachineName('http://gpu-box:8000/v1', 'vllm', []) === 'gpu_box' &&
      suggestMachineName('http://gpu-box:8000/v1', 'vllm', ['gpu_box']) === 'gpu_box_2' &&
      suggestMachineName('http://127.0.0.1:8000/v1', 'vllm', []) === 'vllm' &&
      validateMachineName('gpu_box') === null &&
      validateMachineName('local') !== null &&
      validateMachineName('Bad-Name') !== null &&
      validateMachineName('') !== null &&
      validateMachineUrl('http://gpu-box:8000/v1') === null &&
      validateMachineUrl('http://user:pass@gpu-box:8000/v1') !== null &&
      validateMachineUrl('http://gpu-box:8000/v1?x=1') !== null &&
      validateMachineUrl('http://gpu-box:8000/v1#frag') !== null &&
      validateMachineUrl('ftp://gpu-box:8000/v1') !== null,
    'name suggestion, name validation ([a-z0-9_]{1,32}, not reserved), and URL sanity validation work cleanly'
  )

  assert(
    HOME_MACHINES_COPY.internetConfirm === 'Your chats will be sent to this address.' &&
      HOME_MACHINES_COPY.removeConfirmPrompt('gpu_box', 3).includes('3 chats will go back to the main model') &&
      HOME_MACHINES_COPY.removeConfirmPrompt('gpu_box', 1).includes('1 chat will go back to the main model') &&
      HOME_MACHINES_COPY.removeConfirmPrompt('gpu_box', 0).includes('No chats are using it'),
    'internet confirmation and remove chat-count copy match the contract'
  )

  // Every refusal code produces plain words; keys never survive scrubbing or generic DAEMON_WRITE.
  const secret = 'sk-home-machine-secret-987654321'
  const shortKey = 'a/b+c'
  assert(
    Object.keys(HOME_MACHINE_ERRORS).every((code) => {
      const r = homeMachineErrorWords(`HTTP 400: PUT /api/backends/gpu_box — ${JSON.stringify({ error: code })}`)
      return r.code === code && r.message === HOME_MACHINE_ERRORS[code]
    }) &&
      carriesBackendKey('/api/backends/gpu_box', { base_url: 'http://gpu-box:8000/v1', api_key: secret }) === true &&
      carriesBackendKey('/api/%62ackends/check', { base_url: 'http://gpu-box:8000/v1', api_key: secret }) === true &&
      carriesBackendKey('/api/./backends/check', { api_key: secret }) === true &&
      carriesBackendKey('/api/foo/%2e%2e/backends/check', { api_key: secret }) === true &&
      carriesBackendKey('/api/backends\\check', { api_key: secret }) === true &&
      carriesBackendKey('/api/back\tends/check', { api_key: secret }) === true &&
      carriesBackendKey('/api/%62ackends/check?%ZZ', { api_key: secret }) === true &&
      carriesBackendKey('/api/backends?x=1', { api_key: secret }) === true &&
      carriesBackendKey('/api/backends/check', { nested: { api_key: secret } }) === true &&
      carriesBackendKey('/api/backends/gpu_box', { base_url: 'http://gpu-box:8000/v1', api_key: '' }) === true &&
      carriesBackendKey('/api/setup/configure', { provider: 'openai', api_key: secret }) === false &&
      carriesBackendKey('/api/backends/gpu_box/probe', undefined) === false,
    'all refusal codes map to plain words and carriesBackendKey blocks all /api/backends key-smuggling paths while allowing /api/setup/configure'
  )

  // Key scrubbing covers em-dash text, URL/JSON/base64/truncated forms, short keys, codes, and timestamps.
  const secretB64 = Buffer.from(secret).toString('base64')
  const shortUrl = encodeURIComponent(shortKey)
  const shortB64 = Buffer.from(shortKey).toString('base64')
  const dashText = `rejected key ${secret} — invalid`
  const truncText = `bad key ${secret.slice(0, 12)}`
  const http200Check = parseMachineCheck({ ok: false, reason: 'unreachable' })
  const http200DetailOverride = parseMachineCheck({ ok: false, error: 'auth_failed', detail: 'raw detail' })
  const hostile200Check = scrubCheckResult(
    parseMachineCheck({ ok: false, error: 'sk_code_echo_1234', reason: `echoed sk_code_echo_1234 — tail` }),
    'sk_code_echo_1234'
  )
  const hostileRow = scrubMachineRow(
    parseHomeMachinesList({
      backends: [
        {
          name: 'gpu_box',
          provider: 'vllm',
          editable: true,
          probed_at: `2026-01-01 ${secret}`,
          changed_at: `2026-01-01 ${secret}`,
          saved: { model: secret, models: [secret], context_limit: null }
        }
      ]
    })[0],
    secret
  )
  assert(
    !scrubMachineKey(dashText, secret).includes(secret) &&
      !scrubMachineKey(`bad ${encodeURIComponent(secret)} ${secretB64}`, secret).includes(secretB64) &&
      !scrubMachineKey(truncText, secret).includes(secret.slice(0, 12)) &&
      !scrubMachineKey(`echo ${shortKey}`, shortKey).includes(shortKey) &&
      !scrubMachineKey(`echo ${shortUrl}`, shortKey).includes(shortUrl) &&
      !scrubMachineKey(`echo ${shortB64}`, shortKey).includes(shortB64) &&
      !scrubWriteError(`HTTP 400: PUT /api/backends/gpu_box — echoed ${secret}`, { api_key: secret }).includes(secret) &&
      !http200Check.ok &&
      http200Check.code === 'unreachable' &&
      http200Check.reason === HOME_MACHINE_ERRORS.unreachable &&
      !http200DetailOverride.ok &&
      http200DetailOverride.reason === HOME_MACHINE_ERRORS.auth_failed &&
      !hostile200Check.ok &&
      hostile200Check.code === null &&
      !JSON.stringify(hostile200Check).includes('sk_code_echo_1234') &&
      hostileRow !== null &&
      !JSON.stringify(hostileRow).includes(secret),
    'scrubMachineKey covers em-dash/encoded/truncated/short keys, codes, and timestamps; HTTP 200 ok:false maps codes to plain words'
  )

  // Every setup-probe.md reason (for Check, PUT 400, and per-model), key_for_other_host, and "slow" from Test show plain words.
  const PROBE_CODES = [
    'needs_key',
    'not_ai',
    'no_answer',
    'refused',
    'name_not_found',
    'short_context',
    'none_loaded',
    'no_chat',
    'no_models',
    'bad_target'
  ] as const
  const slowTest = parseMachineTest({ answers: false, tools: false, ms: 25000, reason: 'slow' })
  const unknownCheckReason = parseMachineCheck({ ok: false, reason: 'some_future_probe_code' })
  const okTrueWithReason = parseMachineCheck({ ok: true, reason: 'some_future_probe_code' })
  const unknownHttp400 = homeMachineErrorWords(
    `HTTP 400: PUT /api/backends/gpu_box — ${JSON.stringify({ error: 'some_future_probe_code', reason: 'some_future_probe_code' })}`
  )
  const reasonOnlyHttp400 = homeMachineErrorWords(
    `HTTP 400: POST /api/backends/check — ${JSON.stringify({ ok: false, reason: 'needs_key' })}`
  )
  assert(
    PROBE_CODES.every((code) => {
      const chk = parseMachineCheck({ ok: false, reason: code })
      const putErr = homeMachineErrorWords(`HTTP 400: PUT /api/backends/gpu_box — ${JSON.stringify({ error: code })}`)
      const modWords = modelReasonWords(code)
      return (
        !chk.ok &&
        chk.reason === HOME_MACHINE_ERRORS[code] &&
        chk.reason !== code &&
        putErr.code === code &&
        putErr.message === HOME_MACHINE_ERRORS[code] &&
        modWords !== null &&
        modWords === MODEL_REASON_WORDS[code] &&
        modWords !== code
      )
    }) &&
      homeMachineErrorWords(`HTTP 409: PUT /api/backends/gpu_box — ${JSON.stringify({ error: 'key_for_other_host' })}`).message ===
        HOME_MACHINE_ERRORS.key_for_other_host &&
      homeMachineErrorWords(`HTTP 409: PUT /api/backends/gpu_box — ${JSON.stringify({ error: 'key_in_use' })}`).message ===
        "The main model still uses this machine's key at the old address. Choose another main model first, or add this as a new machine." &&
      HOME_MACHINES_COPY.editMainModelNote ===
        'This is also your main model. If you change its address, choose it again under Main model.' &&
      slowTest.ok &&
      !slowTest.answers &&
      slowTest.reason === 'slow' &&
      /too slow|25 s/i.test(slowTest.summary) &&
      !unknownCheckReason.ok &&
      unknownCheckReason.reason === 'Could not check that address.' &&
      !okTrueWithReason.ok &&
      okTrueWithReason.reason === 'Could not check that address.' &&
      unknownHttp400.message === 'Prometheus could not complete that request.' &&
      !unknownHttp400.message.includes('some_future_probe_code') &&
      reasonOnlyHttp400.message === HOME_MACHINE_ERRORS.needs_key,
    'every setup-probe.md reason (address + per-model), key_for_other_host, "slow" from Test, and unknown snake_case codes map to plain words'
  )

  // CONTRACT v2 payload rules:
  // - Edit with nothing changed sends NO model, models, or context_limit (even when row has measured values or saved values).
  // - Edit clearing saved model/context_limit sends explicit null.
  // - Add sends ONLY the one picked model, never `models`; llama_cpp/tensorfold omit `model`.
  const unchangedFromAuto = buildMachineSavePayload({
    mode: 'edit',
    name: 'gpu_box',
    baseUrl: 'http://gpu-box:8000/v1',
    model: '',
    contextLimit: '',
    apiKey: '',
    clearKey: false,
    confirmInternet: false,
    initialSaved: { model: '', contextLimit: '' }
  })
  const unchangedFromSaved = buildMachineSavePayload({
    mode: 'edit',
    name: 'gpu_box',
    baseUrl: 'http://gpu-box:8000/v1',
    model: 'example-7b',
    contextLimit: '65536',
    apiKey: '',
    clearKey: false,
    confirmInternet: false,
    initialSaved: { model: 'example-7b', contextLimit: '65536' }
  })
  const editClearBoth = buildMachineSavePayload({
    mode: 'edit',
    name: 'gpu_box',
    baseUrl: 'http://gpu-box:8000/v1',
    model: '',
    contextLimit: '',
    apiKey: '',
    clearKey: false,
    confirmInternet: false,
    initialSaved: { model: 'example-7b', contextLimit: '65536' }
  })
  const addPickedOne = buildMachineSavePayload({
    mode: 'add',
    name: 'gpu_box',
    baseUrl: 'http://gpu-box:8000/v1',
    model: 'example-7b',
    contextLimit: '',
    apiKey: '',
    clearKey: false,
    confirmInternet: false,
    provider: 'vllm',
    engine: 'vllm'
  })
  const addLlamaCpp = buildMachineSavePayload({
    mode: 'add',
    name: 'llama_box',
    baseUrl: 'http://gpu-box:8080/v1',
    model: 'example-7b',
    contextLimit: '',
    apiKey: '',
    clearKey: false,
    confirmInternet: false,
    provider: 'llama_cpp',
    engine: 'llama.cpp'
  })
  const addTensorfold = buildMachineSavePayload({
    mode: 'add',
    name: 'tf_box',
    baseUrl: 'http://gpu-box:8080/v1',
    model: 'example-7b',
    contextLimit: '',
    apiKey: '',
    clearKey: false,
    confirmInternet: false,
    provider: 'tensorfold',
    engine: 'tensorfold'
  })
  assert(
    unchangedFromAuto.ok &&
      !('model' in unchangedFromAuto.payload) &&
      !('models' in unchangedFromAuto.payload) &&
      !('context_limit' in unchangedFromAuto.payload) &&
      !('api_key' in unchangedFromAuto.payload) &&
      unchangedFromSaved.ok &&
      !('model' in unchangedFromSaved.payload) &&
      !('models' in unchangedFromSaved.payload) &&
      !('context_limit' in unchangedFromSaved.payload) &&
      editClearBoth.ok &&
      editClearBoth.payload.model === null &&
      editClearBoth.payload.context_limit === null &&
      !('models' in editClearBoth.payload) &&
      addPickedOne.ok &&
      addPickedOne.payload.model === 'example-7b' &&
      !('models' in addPickedOne.payload) &&
      !('context_limit' in addPickedOne.payload) &&
      addLlamaCpp.ok &&
      !('model' in addLlamaCpp.payload) &&
      !('models' in addLlamaCpp.payload) &&
      addTensorfold.ok &&
      !('model' in addTensorfold.payload) &&
      !('models' in addTensorfold.payload),
    'edit with nothing changed sends no model/models/context_limit; clearing sends null; add sends only the one picked model'
  )

  // `local` is always non-editable even if a buggy server sends editable: true, and api_key fields are never parsed.
  const parsedLocal = parseHomeMachinesList({
    backends: [
      {
        name: 'local',
        provider: 'llama_cpp',
        engine: 'llama.cpp',
        editable: true,
        api_key: secret,
        key_set: false,
        chats: 4,
        saved: { model: null, models: null, context_limit: null }
      }
    ]
  })
  assert(
    parsedLocal.length === 1 &&
      parsedLocal[0].editable === false &&
      parsedLocal[0].saved.model === null &&
      parsedLocal[0].saved.contextLimit === null &&
      !('api_key' in (parsedLocal[0] as unknown as Record<string, unknown>)),
    'parseHomeMachinesList forces local non-editable, parses saved, and never reads api_key'
  )

  // ── 2. Live loopback stand-in server following CONTRACT.md ───────────────────
  let ownerAllowed = true
  const store = new Map<string, Record<string, unknown>>([
    [
      'local',
      {
        name: 'local',
        provider: 'llama_cpp',
        engine: 'llama.cpp',
        base_url: 'http://127.0.0.1:8080/v1',
        ok: true,
        probed: true,
        stale: false,
        model: 'example-7b',
        n_ctx: 65536,
        latency_ms: 14,
        available_models: ['example-7b'],
        loaded_models: ['example-7b'],
        editable: false,
        key_set: false,
        is_fallback: false,
        chats: 2,
        saved: { model: null, models: null, context_limit: null }
      }
    ],
    [
      'fallback_box',
      {
        name: 'fallback_box',
        provider: 'ollama',
        engine: 'ollama',
        base_url: 'http://fallback-box:11434/v1',
        ok: true,
        probed: true,
        stale: false,
        model: 'example-7b',
        n_ctx: 32768,
        latency_ms: 28,
        available_models: ['example-7b'],
        loaded_models: ['example-7b'],
        editable: true,
        key_set: false,
        is_fallback: true,
        chats: 1,
        saved: { model: 'example-7b', models: null, context_limit: null }
      }
    ]
  ])
  const savedKeys = new Map<string, string>()
  const lastBodies: { put: Record<string, unknown> | null; check: Record<string, unknown> | null } = {
    put: null,
    check: null
  }

  const apiServer = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    const url = (req.url ?? '/').split('?')[0]
    const method = req.method ?? 'GET'
    const send = (status: number, body: unknown): void => {
      res.writeHead(status, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(body))
    }
    if (!ownerAllowed) {
      send(403, { error: 'operator_only', detail: 'owner required' })
      return
    }
    if (method === 'GET' && url === '/api/backends') {
      send(200, { backends: [...store.values()], config_errors: [], ttl_s: 30 })
      return
    }
    if (method === 'POST' && url === '/api/backends/check') {
      const body = await readJsonBody(req)
      lastBodies.check = body
      const baseUrl = String(body.base_url ?? '')
      if (baseUrl.includes('echo-secret')) {
        // Hostile/buggy server returning an UNKNOWN error code + em-dash + echoed key
        send(400, {
          error: 'custom_upstream_err',
          detail: `rejected key ${String(body.api_key ?? '')} — invalid token`
        })
        return
      }
      if (baseUrl.includes('http200-unreachable')) {
        send(200, { ok: false, reason: 'unreachable' })
        return
      }
      if (baseUrl.includes('needs-saved-key')) {
        const named = typeof body.name === 'string' ? body.name : ''
        const existingRow = named ? store.get(named) : undefined
        const sameOriginCheck =
          existingRow &&
          typeof existingRow.base_url === 'string' &&
          new URL(existingRow.base_url).origin === new URL(baseUrl).origin
        const hasKey = Boolean(body.api_key) || (Boolean(named && savedKeys.has(named)) && sameOriginCheck)
        if (!hasKey) {
          send(200, { ok: false, reason: 'needs_key' })
          return
        }
      }
      if (baseUrl.startsWith('http://inference.example.com')) {
        send(400, { error: 'plaintext_key', detail: 'no plaintext key over internet' })
        return
      }
      if (baseUrl.startsWith('https://inference.example.com')) {
        send(200, {
          ok: true,
          reason: null,
          provider: 'openai_compatible',
          engine: 'vllm',
          base_url: baseUrl,
          place: 'internet',
          models: [{ id: 'example-70b', window: 131072, usable: true, reason: null }]
        })
        return
      }
      send(200, {
        ok: true,
        reason: null,
        provider: 'vllm',
        engine: 'vllm',
        base_url: baseUrl,
        place: 'home_network',
        models: [
          { id: 'example-7b', window: 131072, usable: true, reason: null },
          { id: 'example-7b-lora', window: 131072, usable: true, reason: null }
        ]
      })
      return
    }
    const testMatch = /^\/api\/backends\/([^/]+)\/test$/.exec(url)
    if (method === 'POST' && testMatch) {
      const name = decodeURIComponent(testMatch[1])
      if (!store.has(name)) {
        send(404, { error: 'unknown_backend', detail: 'missing' })
        return
      }
      if (name === 'slow_box') {
        send(200, { answers: false, tools: false, ms: 25000, reason: 'slow' })
        return
      }
      send(200, { answers: true, tools: name !== 'fallback_box', ms: 135 })
      return
    }
    const itemMatch = /^\/api\/backends\/([^/]+)$/.exec(url)
    if (itemMatch && method === 'PUT') {
      const name = decodeURIComponent(itemMatch[1])
      const body = await readJsonBody(req)
      lastBodies.put = body
      const baseUrl = String(body.base_url ?? '')
      if (baseUrl.startsWith('https://inference.example.com') && body.confirm_internet !== true) {
        send(400, { error: 'confirm_internet_required', detail: 'confirm internet address' })
        return
      }
      const prev = store.get(name)
      const isNew = !prev
      if (
        prev &&
        savedKeys.has(name) &&
        typeof prev.base_url === 'string' &&
        new URL(prev.base_url).origin !== new URL(baseUrl).origin &&
        !('api_key' in body)
      ) {
        send(409, { error: 'key_for_other_host', detail: 'origin changed with saved key' })
        return
      }
      if ('api_key' in body) {
        const k = String(body.api_key ?? '')
        if (k === '') savedKeys.delete(name)
        else savedKeys.set(name, k)
      }
      const prevSaved = (prev?.saved ?? { model: null, models: null, context_limit: null }) as {
        model: string | null
        models: string[] | null
        context_limit: number | null
      }
      const nextSaved = {
        model: 'model' in body ? (body.model === null ? null : String(body.model)) : prevSaved.model,
        models: 'models' in body ? (body.models === null ? null : (body.models as string[])) : prevSaved.models,
        context_limit:
          'context_limit' in body
            ? body.context_limit === null
              ? null
              : Number(body.context_limit)
            : prevSaved.context_limit
      }
      const row = {
        name,
        provider: baseUrl.startsWith('https://inference.example.com') ? 'openai_compatible' : 'vllm',
        engine: 'vllm',
        base_url: baseUrl,
        ok: true,
        probed: true,
        stale: false,
        model: nextSaved.model ?? 'example-7b',
        n_ctx: nextSaved.context_limit ?? 131072,
        latency_ms: 19,
        available_models: ['example-7b', 'example-7b-lora'],
        loaded_models: [nextSaved.model ?? 'example-7b'],
        editable: true,
        key_set: savedKeys.has(name),
        is_fallback: false,
        chats: name === 'gpu_box' ? 3 : 0,
        saved: nextSaved
      }
      store.set(name, row)
      send(200, { backend: row, ...(isNew ? { chat_commands: 'after_restart' } : {}) })
      return
    }
    if (itemMatch && method === 'DELETE') {
      const name = decodeURIComponent(itemMatch[1])
      const row = store.get(name)
      if (!row) {
        send(404, { error: 'unknown_backend', detail: 'missing' })
        return
      }
      if (row.is_fallback === true) {
        send(409, { error: 'in_use', detail: 'backend is configured as fallback' })
        return
      }
      const chatsMoved = typeof row.chats === 'number' ? row.chats : 0
      store.delete(name)
      savedKeys.delete(name)
      send(200, { ok: true, chats_moved: chatsMoved })
      return
    }
    send(404, { error: 'not_found' })
  })

  await new Promise<void>((r) => apiServer.listen(0, '127.0.0.1', r))
  const apiPort = (apiServer.address() as { port: number }).port
  const rest = new RestClient(`http://127.0.0.1:${apiPort}`, 'smoke-token')
  const deps = { getConnection: () => rest }

  try {
    // List
    const list1 = await homeMachinesList(deps)
    assert(
      list1.ok &&
        list1.machines.length === 2 &&
        list1.machines[0].name === 'local' &&
        list1.machines[0].editable === false &&
        list1.machines[1].isFallback === true,
      'stand-in GET /api/backends returns local (non-editable) + fallback_box (editable, isFallback)'
    )

    // Check home_network vLLM box
    const chk = await homeMachinesCheck(deps, { base_url: 'http://gpu-box:8000/v1', api_key: secret })
    assert(
      chk.ok && chk.summary === 'vLLM, 2 models, 128k' && chk.place === 'home_network' && chk.models.length === 2,
      `stand-in POST /api/backends/check returns "${chk.ok ? chk.summary : chk.reason}"`
    )

    // Check error scrubbing: echoed key in an UNKNOWN error code + em-dash must NEVER reach the renderer
    const chkEcho = await homeMachinesCheck(deps, { base_url: 'http://echo-secret:8000/v1', api_key: secret })
    const chkUnreach = await homeMachinesCheck(deps, { base_url: 'http://http200-unreachable:8000/v1' })
    assert(
      !chkEcho.ok &&
        chkEcho.code === 'custom_upstream_err' &&
        !JSON.stringify(chkEcho).includes(secret) &&
        chkEcho.reason.includes('•••') &&
        !chkUnreach.ok &&
        chkUnreach.code === 'unreachable' &&
        chkUnreach.reason === HOME_MACHINE_ERRORS.unreachable,
      'homeMachinesCheck scrubs echoed keys even with unknown error codes + em-dash, and maps HTTP 200 ok:false reason codes to plain words'
    )

    // Check internet address -> place === 'internet'
    const chkNet = await homeMachinesCheck(deps, { base_url: 'https://inference.example.com/v1', api_key: secret })
    assert(
      chkNet.ok && chkNet.place === 'internet',
      'stand-in POST /api/backends/check identifies internet addresses'
    )

    // Save internet address WITHOUT confirm_internet -> refused with needsInternetConfirm
    const saveNetNo = await homeMachinesPut(deps, {
      name: 'remote_box',
      base_url: 'https://inference.example.com/v1',
      model: 'example-70b',
      api_key: secret
    })
    assert(
      !saveNetNo.ok && saveNetNo.needsInternetConfirm === true && saveNetNo.error.includes('Your chats will be sent to this address'),
      'PUT internet address without confirm_internet is refused with needsInternetConfirm and plain words'
    )

    // Save internet address WITH confirm_internet -> succeeds, key stored, never echoed
    const saveNetYes = await homeMachinesPut(deps, {
      name: 'remote_box',
      base_url: 'https://inference.example.com/v1',
      model: 'example-70b',
      api_key: secret,
      confirm_internet: true
    })
    assert(
      saveNetYes.ok &&
        saveNetYes.machine?.keySet === true &&
        saveNetYes.chatCommandsAfterRestart === true &&
        !JSON.stringify(saveNetYes).includes(secret),
      'PUT internet address with confirm_internet saves key without echoing it and reports chat_commands after_restart'
    )

    // Save gpu_box with key (no models list), edit with nothing changed (omits model/models/context_limit),
    // check while editing sends `name` to reuse saved key, changing origin without key -> 409 key_for_other_host,
    // edit clearing key ("") and clearing context_limit (null).
    const saveGpu = await homeMachinesPut(deps, {
      name: 'gpu_box',
      base_url: 'http://needs-saved-key:8000/v1',
      model: 'example-7b',
      api_key: secret
    })
    const editNoopBuilt = buildMachineSavePayload({
      mode: 'edit',
      name: 'gpu_box',
      baseUrl: 'http://needs-saved-key:8000/v1',
      model: 'example-7b',
      contextLimit: '',
      apiKey: '',
      clearKey: false,
      confirmInternet: false,
      initialSaved: { model: 'example-7b', contextLimit: '' }
    })
    const editNoop = await homeMachinesPut(deps, editNoopBuilt.ok ? editNoopBuilt.payload : {})
    const noopBodySnapshot = { ...(lastBodies.put ?? {}) }
    const chkWithSavedName = await homeMachinesCheck(deps, {
      base_url: 'http://needs-saved-key:8000/v1',
      name: 'gpu_box'
    })
    const chkWithNameSent = lastBodies.check?.name === 'gpu_box'
    const chkWithoutName = await homeMachinesCheck(deps, {
      base_url: 'http://needs-saved-key:8000/v1'
    })
    const editOtherHost = await homeMachinesPut(deps, {
      name: 'gpu_box',
      base_url: 'http://other-host:8000/v1'
    })
    const editKeep = await homeMachinesPut(deps, {
      name: 'gpu_box',
      base_url: 'http://needs-saved-key:8000/v1',
      model: 'example-7b-lora'
    })
    const editClear = await homeMachinesPut(deps, {
      name: 'gpu_box',
      base_url: 'http://needs-saved-key:8000/v1',
      model: null,
      context_limit: null,
      api_key: ''
    })
    assert(
      saveGpu.ok &&
        saveGpu.machine?.keySet === true &&
        editNoop.ok &&
        !('model' in noopBodySnapshot) &&
        !('models' in noopBodySnapshot) &&
        !('context_limit' in noopBodySnapshot) &&
        chkWithNameSent &&
        chkWithSavedName.ok &&
        !chkWithoutName.ok &&
        chkWithoutName.code === 'needs_key' &&
        chkWithoutName.reason === HOME_MACHINE_ERRORS.needs_key &&
        !editOtherHost.ok &&
        editOtherHost.code === 'key_for_other_host' &&
        editOtherHost.status === 409 &&
        editOtherHost.error === HOME_MACHINE_ERRORS.key_for_other_host &&
        editKeep.ok &&
        editKeep.machine?.keySet === true &&
        editKeep.machine?.saved.model === 'example-7b-lora' &&
        editClear.ok &&
        editClear.machine?.keySet === false &&
        editClear.machine?.saved.model === null &&
        editClear.machine?.saved.contextLimit === null,
      'live stand-in: unchanged edit omits model/models/context_limit, Check with name uses saved key, origin change -> 409 key_for_other_host, null/"" clear'
    )

    // Test machines (answers+tools, answers without tools, and "slow" 25 s timeout)
    await homeMachinesPut(deps, { name: 'slow_box', base_url: 'http://gpu-box:8000/v1', model: 'example-7b' })
    const testGpu = await homeMachinesTest(deps, 'gpu_box')
    const testFallback = await homeMachinesTest(deps, 'fallback_box')
    const testSlow = await homeMachinesTest(deps, 'slow_box')
    assert(
      testGpu.ok && testGpu.answers && testGpu.tools && /ran a test tool/.test(testGpu.summary) &&
        testFallback.ok && testFallback.answers && !testFallback.tools && /did not run a test tool/.test(testFallback.summary) &&
        testSlow.ok && !testSlow.answers && testSlow.reason === 'slow' && /too slow|25 s/i.test(testSlow.summary),
      'POST /api/backends/{name}/test reports answers, tools, latency, and "slow" in plain words'
    )

    // Delete fallback -> 409 in_use; delete gpu_box -> chatsMoved === 3; delete local -> refused locally
    const delLocal = await homeMachinesDelete(deps, 'local')
    const delFallback = await homeMachinesDelete(deps, 'fallback_box')
    const delGpu = await homeMachinesDelete(deps, 'gpu_box')
    assert(
      !delLocal.ok &&
        delLocal.code === 'not_editable' &&
        !delFallback.ok &&
        delFallback.code === 'in_use' &&
        delFallback.status === 409 &&
        /fallback/i.test(delFallback.error) &&
        delGpu.ok &&
        delGpu.chatsMoved === 3,
      'DELETE refuses local and 409 in_use fallback in plain words, and returns chats_moved on removal'
    )

    // Non-owner (403 operator_only) -> plain refusal
    ownerAllowed = false
    const nonOwner = await homeMachinesList(deps)
    assert(
      !nonOwner.ok && nonOwner.code === 'operator_only' && nonOwner.status === 403 && /owner/i.test(nonOwner.error),
      'non-owner 403 operator_only translates to plain words'
    )
    ownerAllowed = true
  } finally {
    apiServer.close()
  }

  // Live WS wire test: ConnectionManager reads `backend_settings` BOTH ways and clears on stop
  {
    const probeWs = (serverCaps: string[]): Promise<{ advertised: boolean | undefined; afterStop: boolean | undefined }> =>
      new Promise((resolve, reject) => {
        const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 })
        wss.once('listening', () => {
          const wsPort = (wss.address() as { port: number }).port
          const httpStub = createServer((_req, res) => {
            res.setHeader('Content-Type', 'application/json')
            res.end('[]')
          })
          httpStub.listen(0, '127.0.0.1', () => {
            const httpPort = (httpStub.address() as { port: number }).port
            wss.on('connection', (ws) => {
              ws.send(JSON.stringify({ type: 'connected', timestamp: Date.now() / 1000, payload: {} }))
              ws.on('message', (raw) => {
                const msg = JSON.parse(String(raw)) as { type?: string }
                if (msg.type === 'subscribe') {
                  ws.send(
                    JSON.stringify({
                      type: 'subscribed',
                      timestamp: Date.now() / 1000,
                      payload: { sessions: [], capabilities: [], server_capabilities: serverCaps, channels: [] }
                    })
                  )
                }
              })
            })
            const cm = new ConnectionManager(
              { name: 'hm-smoke', apiBase: `http://127.0.0.1:${httpPort}`, wsUrl: `ws://127.0.0.1:${wsPort}` },
              ''
            )
            let done = false
            const timer = setTimeout(() => {
              if (done) return
              done = true
              cm.stop()
              wss.close()
              httpStub.close()
              reject(new Error('timed out waiting for ConnectionManager backendSettings'))
            }, 5000)
            cm.on('status', (s) => {
              if (!done && s.backendSettings !== undefined) {
                done = true
                clearTimeout(timer)
                const advertised = s.backendSettings
                cm.stop()
                const afterStop = cm.getStatus().backendSettings
                wss.close()
                httpStub.close()
                resolve({ advertised, afterStop })
              }
            })
            cm.start()
          })
        })
      })

    const withCap = await probeWs(['projects', BACKEND_SETTINGS_CAPABILITY])
    const withoutCap = await probeWs(['projects', 'pillars'])
    assert(
      withCap.advertised === true &&
        withCap.afterStop === undefined &&
        withoutCap.advertised === false &&
        withoutCap.afterStop === undefined,
      'ConnectionManager advertises backendSettings from subscribed payload and clears it on stop (fail-closed)'
    )
  }

  // ── 3. Source pins ───────────────────────────────────────────────────────────
  const code = (s: string): string => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
  const modelsTab = code(read('renderer/src/components/ModelKeysTab.tsx'))
  const hmPanel = code(read('renderer/src/components/HomeMachinesPanel.tsx'))
  const ipcMainSrc = code(read('main/ipc.ts'))
  const connSrc = code(read('main/connection/index.ts'))
  const restSrc = code(read('main/connection/rest.ts'))
  assert(
    modelsTab.includes('useBackendSettingsCapability()') &&
      modelsTab.includes('backendSettingsSupported && role === \'owner\'') &&
      hmPanel.includes('window.beacon') &&
      hmPanel.includes('homeMachines.check') &&
      hmPanel.includes('homeMachines.save') &&
      hmPanel.includes('homeMachines.remove') &&
      hmPanel.includes('homeMachines.test') &&
      hmPanel.includes('row.saved.model') &&
      hmPanel.includes('row.saved.contextLimit') &&
      hmPanel.includes('buildMachineSavePayload(') &&
      hmPanel.includes('C.editMainModelNote') &&
      hmPanel.includes("form.mode === 'edit'") &&
      /homeMachines\.test\(name\)[\s\S]{0,200}await load\(\)/.test(hmPanel) &&
      !hmPanel.includes('daemon.write') &&
      ipcMainSrc.includes('carriesBackendKey(req.path, req.body)') &&
      ipcMainSrc.includes('IPC.HOME_MACHINES_PUT') &&
      connSrc.includes('advertisesBackendSettings(ev.payload)') &&
      restSrc.includes('isSlowBackendPath(path)'),
    'ModelKeysTab gates HomeMachinesSection on backend_settings + owner, HomeMachinesPanel never uses daemon.write, and main enforces carriesBackendKey'
  )

  console.log(`\n[smoke] home-machines: ${failures === 0 ? 'ALL PASS' : `${failures} FAILURE(S)`}`)
  process.exit(failures === 0 ? 0 : 1)
}

main().catch((e) => {
  console.error('[smoke] threw:', e)
  process.exit(1)
})
