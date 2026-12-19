// MCP OAuth 2.1 browser sign-in — main-process coordinator.
//
// Security invariants:
// 1. Loopback listener binds 127.0.0.1 only, on an ephemeral port (0).
// 2. Accepts at most ONE callback matching the expected `state` (constant-time compare),
//    then closes immediately; bounded by a 10-minute maximum timeout.
// 3. Only https:// authorize URLs are ever opened, in the system browser (`openExternal`).
// 4. Two-phase flow (`prepare` -> user confirms issuer host -> `confirm`): the browser is never
//    opened before the user confirms the sign-in host (`issuer` from `/oauth/start`).
// 5. Neither `code` nor `state` is ever logged or returned to the renderer; `code` goes straight
//    from the loopback callback to `POST /api/mcp/servers/{name}/oauth/complete` and is scrubbed
//    from any refusal text.

import { randomBytes, timingSafeEqual } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import {
  MCP_OAUTH_CALLBACK_PATH,
  MCP_OAUTH_WAIT_MS,
  MCP_SERVER_NAME_RE,
  MCP_SERVERS_PATH,
  parseMcpOAuth,
  parseOAuthCallbackUrl,
  parseOAuthStartResponse,
  validateOAuthHttpsUrl,
  writeFailure,
  type McpOAuthConfirmResult,
  type McpOAuthPrepareOptions,
  type McpOAuthPrepareResult
} from '@shared/connectors'
import type { DaemonWriteMethod } from '@shared/ipc'

export interface McpOAuthDeps {
  isConnected: () => boolean
  writeDaemon: (path: string, body?: unknown, method?: DaemonWriteMethod) => Promise<unknown>
  openExternal: (url: string) => Promise<void>
  /** Upper bound for the callback listener lifetime (always clamped to <= 10 minutes). */
  maxWaitMs?: number
}

interface ActiveFlow {
  flowId: string
  serverName: string
  authorizeUrl: string
  state: string
  server: Server
  port: number
  timer: ReturnType<typeof setTimeout>
  confirmed: boolean
  done: boolean
  resolve: ((res: McpOAuthConfirmResult) => void) | null
}

const STATIC_PAGE = (line: string): string =>
  `<!doctype html><meta charset="utf-8"><title>Beacon</title><body style="font:16px -apple-system,system-ui,sans-serif;margin:3em;color:#222"><p>${line}</p></body>`

function sendStatic(res: ServerResponse, status: number, line: string): void {
  res.writeHead(status, {
    'content-type': 'text/html; charset=utf-8',
    'content-security-policy': "default-src 'none'",
    'cache-control': 'no-store',
    connection: 'close'
  })
  res.end(STATIC_PAGE(line))
}

function timingSafeStringEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a, 'utf8')
  const bb = Buffer.from(b, 'utf8')
  if (ba.length !== bb.length) return false
  return timingSafeEqual(ba, bb)
}

function closeServer(server: Server): void {
  try {
    server.closeAllConnections()
  } catch {
    /* ignore */
  }
  try {
    server.close()
  } catch {
    /* ignore */
  }
}

export class McpOAuthFlowManager {
  private active: ActiveFlow | null = null
  private generation = 0
  private readonly maxWaitMs: number

  constructor(private readonly deps: McpOAuthDeps) {
    const requested = deps.maxWaitMs ?? MCP_OAUTH_WAIT_MS
    this.maxWaitMs = Math.max(50, Math.min(MCP_OAUTH_WAIT_MS, requested))
  }

  /** Listening loopback port while a flow is active, else null (for tests/diagnostics). */
  get port(): number | null {
    return this.active ? this.active.port : null
  }

  /** Phase 1: bind a 127.0.0.1 ephemeral listener, call `/oauth/start`, and return the issuer host
   *  for explicit user confirmation. Never opens the browser and never returns `state` or `authorize_url`. */
  async prepare(serverName: string, options?: McpOAuthPrepareOptions): Promise<McpOAuthPrepareResult> {
    const name = typeof serverName === 'string' ? serverName.trim() : ''
    if (!MCP_SERVER_NAME_RE.test(name)) {
      return { ok: false, kind: 'refused', detail: 'Invalid connector server name.' }
    }
    const ctrl = /[\r\n\0-\x1f\x7f]/
    if (options !== undefined && options !== null && (typeof options !== 'object' || Array.isArray(options))) {
      return { ok: false, kind: 'refused', detail: 'Invalid OAuth sign-in options.' }
    }
    if (options?.clientId !== undefined && typeof options.clientId !== 'string') {
      return { ok: false, kind: 'refused', detail: 'Invalid OAuth Client ID.' }
    }
    if (options?.clientSecret !== undefined && typeof options.clientSecret !== 'string') {
      return { ok: false, kind: 'refused', detail: 'Invalid OAuth Client Secret.' }
    }
    if (options?.scopes !== undefined && (!Array.isArray(options.scopes) || options.scopes.some((s) => typeof s !== 'string'))) {
      return { ok: false, kind: 'refused', detail: 'Invalid OAuth scopes.' }
    }
    const rawClientId = options?.clientId ?? ''
    const rawClientSecret = options?.clientSecret ?? ''
    if (rawClientId.length > 512 || ctrl.test(rawClientId)) {
      return { ok: false, kind: 'refused', detail: 'Invalid OAuth Client ID.' }
    }
    if (rawClientSecret.length > 1024 || ctrl.test(rawClientSecret)) {
      return { ok: false, kind: 'refused', detail: 'Invalid OAuth Client Secret.' }
    }
    const clientId = rawClientId.trim()
    const clientSecret = rawClientSecret.trim()
    if (clientId && /\s/.test(clientId)) {
      return { ok: false, kind: 'refused', detail: 'Invalid OAuth Client ID.' }
    }
    if (clientSecret && !clientId) {
      return { ok: false, kind: 'refused', detail: 'An OAuth Client ID is required when a Client Secret is provided.' }
    }
    const rawScopes = options?.scopes ?? []
    if (rawScopes.length > 64 || rawScopes.some((s) => s.length > 256 || ctrl.test(s))) {
      return { ok: false, kind: 'refused', detail: 'Invalid OAuth scopes.' }
    }
    const scopes = rawScopes.map((s) => s.trim()).filter(Boolean)
    if (scopes.some((s) => /\s/.test(s))) {
      return { ok: false, kind: 'refused', detail: 'Invalid OAuth scopes.' }
    }
    if (!this.deps.isConnected()) {
      return { ok: false, kind: 'not-connected', detail: 'Beacon is not connected to Prometheus.' }
    }

    this.cancel()
    const gen = ++this.generation

    let flowRef: ActiveFlow | null = null
    const server = createServer((req, res) => this.handleRequest(flowRef, req, res))

    let port: number
    let serverFailed = false
    try {
      port = await new Promise<number>((resolve, reject) => {
        const onErr = (err: Error): void => reject(err)
        server.once('error', onErr)
        server.listen(0, '127.0.0.1', () => {
          server.removeListener('error', onErr)
          // Attach persistent error handler immediately so no unhandled error can occur during /oauth/start.
          server.on('error', () => {
            serverFailed = true
            if (flowRef) {
              this.finishFlow(flowRef, {
                ok: false,
                kind: 'canceled',
                detail: 'The local sign-in callback listener closed unexpectedly.'
              })
            } else {
              closeServer(server)
            }
          })
          const addr = server.address() as AddressInfo | null
          if (!addr || addr.address !== '127.0.0.1' || !addr.port) {
            reject(new Error('loopback bind failed'))
            return
          }
          resolve(addr.port)
        })
      })
    } catch {
      closeServer(server)
      return { ok: false, kind: 'listener-failed', detail: 'Beacon could not open a local 127.0.0.1 callback listener.' }
    }

    if (this.generation !== gen || serverFailed) {
      closeServer(server)
      return { ok: false, kind: 'refused', detail: 'Sign-in was canceled before it began.' }
    }

    const redirectUri = `http://127.0.0.1:${port}${MCP_OAUTH_CALLBACK_PATH}`
    const startPath = `${MCP_SERVERS_PATH}/${encodeURIComponent(name)}/oauth/start`
    const startBody: Record<string, unknown> = { redirect_uri: redirectUri }
    if (clientId) startBody.client_id = clientId
    if (clientSecret) startBody.client_secret = clientSecret
    if (scopes.length > 0) startBody.scopes = scopes

    let rawStart: unknown
    try {
      rawStart = await this.deps.writeDaemon(startPath, startBody, 'POST')
    } catch (err) {
      closeServer(server)
      const msg = err instanceof Error ? err.message : String(err)
      const failure = writeFailure(msg, startBody)
      if (failure.kind === 'main-key') {
        return { ok: false, kind: 'main-key', detail: failure.words }
      }
      if (/HTTP 404\b/.test(msg) && !/unknown server/i.test(msg)) {
        return {
          ok: false,
          kind: 'unsupported',
          detail: 'This Prometheus version does not support MCP OAuth sign-in yet. Update Prometheus to enable browser sign-in.'
        }
      }
      return { ok: false, kind: 'refused', detail: failure.words }
    }

    if (this.generation !== gen || serverFailed) {
      closeServer(server)
      return { ok: false, kind: 'refused', detail: 'Sign-in was canceled before it began.' }
    }

    const parsed = parseOAuthStartResponse(rawStart)
    if (!parsed.ok) {
      closeServer(server)
      return { ok: false, kind: 'invalid-response', detail: parsed.detail }
    }

    const flowId = randomBytes(16).toString('hex')
    const waitMs = Math.min(this.maxWaitMs, parsed.start.expiresIn * 1000)

    const flow: ActiveFlow = {
      flowId,
      serverName: name,
      authorizeUrl: parsed.start.authorizeUrl,
      state: parsed.start.state,
      server,
      port,
      timer: setTimeout(() => {
        this.finishFlow(flow, {
          ok: false,
          kind: 'timed-out',
          detail: 'Sign-in timed out after waiting for the browser callback.'
        })
      }, waitMs),
      confirmed: false,
      done: false,
      resolve: null
    }
    flowRef = flow
    this.active = flow

    return {
      ok: true,
      flowId,
      serverName: name,
      issuer: parsed.start.issuer,
      issuerHost: parsed.start.issuerHost,
      authorizeHost: parsed.start.authorizeHost
    }
  }

  /** Phase 2: after the user confirms the issuer host, open the verified https:// authorize URL
   *  in the system browser and wait for the single state-verified callback. */
  async confirm(flowId: string): Promise<McpOAuthConfirmResult> {
    const flow = this.active
    if (!flow || flow.flowId !== flowId || flow.confirmed || flow.done) {
      return { ok: false, kind: 'no-flow', detail: 'No pending sign-in matches this request. Start sign-in again.' }
    }

    const urlCheck = validateOAuthHttpsUrl(flow.authorizeUrl, 'authorization URL')
    if (!urlCheck.ok) {
      this.finishFlow(flow, { ok: false, kind: 'browser-failed', detail: urlCheck.detail })
      return { ok: false, kind: 'browser-failed', detail: urlCheck.detail }
    }

    flow.confirmed = true

    const completion = new Promise<McpOAuthConfirmResult>((resolve) => {
      flow.resolve = resolve
    })

    try {
      await this.deps.openExternal(urlCheck.url)
    } catch {
      this.finishFlow(flow, {
        ok: false,
        kind: 'browser-failed',
        detail: 'Beacon could not open the system browser for sign-in.'
      })
    }

    return completion
  }

  /** Abort any active or pending sign-in and immediately close its loopback listener. */
  cancel(): void {
    this.generation++
    const flow = this.active
    if (!flow) return
    this.finishFlow(flow, { ok: false, kind: 'canceled', detail: 'Sign-in was canceled.' })
  }

  private finishFlow(flow: ActiveFlow, result: McpOAuthConfirmResult): void {
    if (flow.done) return
    flow.done = true
    clearTimeout(flow.timer)
    closeServer(flow.server)
    if (this.active === flow) this.active = null
    const resolve = flow.resolve
    flow.resolve = null
    if (resolve) resolve(result)
  }

  private handleRequest(flow: ActiveFlow | null, req: IncomingMessage, res: ServerResponse): void {
    if (!flow || !flow.confirmed || flow.done || req.method !== 'GET') {
      sendStatic(res, 404, 'Not found.')
      return
    }

    const seen = parseOAuthCallbackUrl(req.url ?? '', flow.state, timingSafeStringEqual)
    if (seen.kind === 'not-ours') {
      sendStatic(res, 404, 'Not found.')
      return
    }

    if (seen.kind === 'declined') {
      flow.done = true
      clearTimeout(flow.timer)
      if (this.active === flow) this.active = null
      this.closeAfterResponse(flow.server, res)
      sendStatic(res, 200, 'Sign-in was canceled. You can close this tab and return to Beacon.')
      const resolve = flow.resolve
      flow.resolve = null
      if (resolve) resolve({ ok: false, kind: 'declined', detail: `Sign-in was declined (${seen.detail}).` })
      return
    }

    // One matching callback accepted: stop accepting new connections immediately, flush the static
    // page, close all connections, and forward {code, state} straight to /oauth/complete.
    flow.done = true
    clearTimeout(flow.timer)
    if (this.active === flow) this.active = null
    this.closeAfterResponse(flow.server, res)
    sendStatic(res, 200, 'Signed in. You can close this tab and return to Beacon.')

    void this.completeExchange(flow, seen.code, seen.state, seen.iss)
  }

  private closeAfterResponse(server: Server, res: ServerResponse): void {
    // Unbind the listening socket immediately so no new connections can arrive.
    try {
      server.close()
    } catch {
      /* ignore */
    }
    let closed = false
    const tearDown = (): void => {
      if (closed) return
      closed = true
      clearTimeout(fallback)
      closeServer(server)
    }
    const fallback = setTimeout(tearDown, 250)
    fallback.unref()
    res.once('close', tearDown)
  }

  private async completeExchange(flow: ActiveFlow, code: string, state: string, iss?: string): Promise<void> {
    const resolve = flow.resolve
    flow.resolve = null
    const deliver = (r: McpOAuthConfirmResult): void => {
      if (resolve) resolve(r)
    }

    if (!this.deps.isConnected()) {
      deliver({ ok: false, kind: 'not-connected', detail: 'Beacon disconnected from Prometheus before sign-in finished.' })
      return
    }

    const completePath = `${MCP_SERVERS_PATH}/${encodeURIComponent(flow.serverName)}/oauth/complete`
    const payload = iss !== undefined ? { code, state, iss } : { code, state }
    try {
      const raw = (await this.deps.writeDaemon(completePath, payload, 'POST')) as Record<string, unknown> | null
      if (raw && typeof raw.error === 'string') {
        const failure = writeFailure(`HTTP 200: POST ${completePath} — ${raw.error}`, payload)
        deliver({ ok: false, kind: 'exchange-failed', detail: failure.words })
        return
      }
      const applies = raw && typeof raw.applies === 'string' ? raw.applies : 'live'
      const oauth = raw ? parseMcpOAuth(raw.oauth) : undefined
      deliver({ ok: true, applies, ...(oauth ? { oauth } : {}) })
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      const failure = writeFailure(msg, payload)
      deliver({ ok: false, kind: 'exchange-failed', detail: failure.words })
    }
  }
}
