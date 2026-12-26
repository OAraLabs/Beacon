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
  advertisesBackendSettings,
  carriesBackendKey,
  formatCheckSummary,
  formatTestSummary,
  homeMachineErrorWords,
  parseHomeMachinesList,
  parseMachineCheck,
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
          changed_at: `2026-01-01 ${secret}`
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

  // `local` is always non-editable even if a buggy server sends editable: true, and api_key fields are never parsed.
  const parsedLocal = parseHomeMachinesList({
    backends: [
      { name: 'local', provider: 'llama_cpp', engine: 'llama.cpp', editable: true, api_key: secret, key_set: false, chats: 4 }
    ]
  })
  assert(
    parsedLocal.length === 1 &&
      parsedLocal[0].editable === false &&
      !('api_key' in (parsedLocal[0] as unknown as Record<string, unknown>)),
    'parseHomeMachinesList forces local non-editable and never reads api_key'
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
        chats: 2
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
        chats: 1
      }
    ]
  ])
  const savedKeys = new Map<string, string>()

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
      send(200, { answers: true, tools: name !== 'fallback_box', ms: 135 })
      return
    }
    const itemMatch = /^\/api\/backends\/([^/]+)$/.exec(url)
    if (itemMatch && method === 'PUT') {
      const name = decodeURIComponent(itemMatch[1])
      const body = await readJsonBody(req)
      const baseUrl = String(body.base_url ?? '')
      if (baseUrl.startsWith('https://inference.example.com') && body.confirm_internet !== true) {
        send(400, { error: 'confirm_internet_required', detail: 'confirm internet address' })
        return
      }
      const isNew = !store.has(name)
      if ('api_key' in body) {
        const k = String(body.api_key ?? '')
        if (k === '') savedKeys.delete(name)
        else savedKeys.set(name, k)
      }
      const row = {
        name,
        provider: baseUrl.startsWith('https://inference.example.com') ? 'openai_compatible' : 'vllm',
        engine: 'vllm',
        base_url: baseUrl,
        ok: true,
        probed: true,
        stale: false,
        model: String(body.model ?? 'example-7b'),
        n_ctx: typeof body.context_limit === 'number' ? body.context_limit : 131072,
        latency_ms: 19,
        available_models: Array.isArray(body.models) ? body.models : ['example-7b', 'example-7b-lora'],
        loaded_models: [String(body.model ?? 'example-7b')],
        editable: true,
        key_set: savedKeys.has(name),
        is_fallback: false,
        chats: name === 'gpu_box' ? 3 : 0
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

    // Save gpu_box with key, then edit keeping key (omitted), then edit clearing key ("")
    const saveGpu = await homeMachinesPut(deps, {
      name: 'gpu_box',
      base_url: 'http://gpu-box:8000/v1',
      model: 'example-7b',
      context_limit: 131072,
      api_key: secret
    })
    const editKeep = await homeMachinesPut(deps, {
      name: 'gpu_box',
      base_url: 'http://gpu-box:8000/v1',
      model: 'example-7b-lora'
    })
    const editClear = await homeMachinesPut(deps, {
      name: 'gpu_box',
      base_url: 'http://gpu-box:8000/v1',
      model: 'example-7b-lora',
      api_key: ''
    })
    assert(
      saveGpu.ok &&
        saveGpu.machine?.keySet === true &&
        editKeep.ok &&
        editKeep.machine?.keySet === true &&
        editKeep.machine?.model === 'example-7b-lora' &&
        editClear.ok &&
        editClear.machine?.keySet === false,
      'PUT add with key, edit omitting api_key keeps saved key, edit with api_key:"" removes saved key'
    )

    // Test both machines (answers+tools vs answers without tools)
    const testGpu = await homeMachinesTest(deps, 'gpu_box')
    const testFallback = await homeMachinesTest(deps, 'fallback_box')
    assert(
      testGpu.ok && testGpu.answers && testGpu.tools && /ran a test tool/.test(testGpu.summary) &&
        testFallback.ok && testFallback.answers && !testFallback.tools && /did not run a test tool/.test(testFallback.summary),
      'POST /api/backends/{name}/test reports answers, tools, and latency in plain words'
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
