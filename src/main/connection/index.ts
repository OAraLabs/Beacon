import { advertisesGitStatus } from '@shared/git-daemon'
import { advertisesBotCapabilities, botCapabilitiesEqual, type BotCapabilities } from '@shared/bots'
import { advertisesPillars } from '@shared/pillars'
import { advertisesBackendSettings } from '@shared/home-machines'
import { advertisesApprovalCritical, rawToApproval, type RawApprovalPush } from '@shared/approval-push'
import { argumentsIncomplete } from '@shared/approval-arguments'
import { APPROVAL_CRITICAL_WAIT_MS, CAP_INITIAL, approveRefusal, capStep, isApprovalAnswerPath, noteArgumentsCut, noteCritical, type ApprovalSurface, type CapEvent, type CapState } from '@shared/approval-critical'
import { MCP_SERVERS_PATH } from '@shared/connectors'
import { notEncrypted } from '@shared/plain-lan'
import { DEVICES_PATH, roleFromDevices, type DeviceRole } from '@shared/device-role'
import { EventEmitter } from 'node:events'
import { randomUUID } from 'node:crypto'
import type {
  ApprovalDecision,
  ApprovalRequest,
  ArtifactEntry,
  ChatInterruptResult,
  ChatSendRequest,
  ChatSendResult,
  ChatStreamFrame,
  ChatUploadRequest,
  ComputerTaskStopResult,
  ConnectionState,
  ConnectionStatus,
  DaemonWriteMethod,
  SessionSummary
} from '@shared/ipc'
import type { EventRow, GatewayEvent } from '@shared/gateway-events'
import { isAuthError, httpStatusFromError, isExtensionProxyPath } from '@shared/daemon-api'
import type { BindingWire, DoorOutcome } from '@shared/computer-door'
import { resolveGateway, type GatewayConfig } from './config'
import { RestClient, type DaemonHistory } from './rest'
import { GatewaySocket } from './ws'
import type { SocketEvent } from '@shared/socket-log'
import type { IdentityNotice } from '@shared/identity-challenge'
import type { ProofControl } from '../identity'

/**
 * Owns the live link to one Prometheus gateway: REST (`:8005`) for reads/sends and the
 * direct WS (`:8010`) for streaming deltas. Single home for connection status. Lives in the
 * main process so it survives the renderer window closing (spec §3.2).
 *
 * Events:
 *   'status' (ConnectionStatus) — state transitions
 *   'stream' (ChatStreamFrame)  — normalized chat deltas, all sessions (filter by sessionId)
 */

export class ConnectionManager extends EventEmitter {
  private readonly apiBase: string
  private readonly rest: RestClient
  private readonly socket: GatewaySocket
  private status: ConnectionStatus
  private restAuth: 'unknown' | 'ok' | 'unauthorized' = 'unknown'
  private wsAuth: 'unknown' | 'ok' | 'unauthorized' = 'unknown'
  private wrongKey: ConnectionStatus['wrongKey'] | null = null
  /** Plain to the home network (a connection saved before that was refused): the one-line notice. */
  private readonly plainHome: boolean
  /** Owner or approved device (ConnectionStatus.role): the last answer for this address and key until GET /api/devices answers. */
  private role: DeviceRole | null
  private roleAsked = 0
  /** stop() was called: a gate that answers later starts nothing. */
  private halted = false
  /** The gate refused this address (ConnectionStatus.refused). */
  private refused: string | null = null
  /** What the identity challenge found, for ConnectionStatus.identity. */
  private identity: IdentityNotice | null = null

  constructor(
    cfg: GatewayConfig = resolveGateway(),
    token: string | null = null,
    _wsAuth = false,
    /**
     * Durable socket-lifecycle sink. Defaults to a no-op so every existing
     * call site (four smokes) keeps working unchanged; the app supplies one
     * backed by the cache repo. Passed straight through — the manager holds no
     * database and should not learn about one.
     */
    onSocketLifecycle: (e: SocketEvent) => void = () => {},
    /** Where the role is remembered between connections (the app keys it by address and key). Defaults to nowhere. */
    private readonly roles: RoleMemory = { recall: () => null, remember: () => undefined },
    /** Whether this address may be used at all (src/main/plain-public.ts): the words to refuse with, or null. Nothing is sent, REST
     *  or socket, until it answers; refused, nothing is sent at all and the status carries the words. */
    private readonly gate: Promise<string | null> = Promise.resolve(null),
    /** Proof of who answers at this address, asked before the key goes out (docs/MULTI-PROMETHEUS.md §8): null to go ahead, or the
     *  words to refuse with. Asked after the gate, on every start and reconnect; REST and the socket wait for the latest answer.
     *  Defaults to asking nothing. */
    private readonly prove: (control: ProofControl) => Promise<string | null> = () => Promise.resolve(null)
  ) {
    super()
    // The bearer token goes on BOTH transports now: REST as the Authorization header, and the WS
    // (:8010) as a first-frame auth message — the daemon (>= dbcce28) requires it on the socket
    // whenever a token is configured. No token => WS auth is off daemon-side, so we send none.
    // (The legacy `_wsAuth` capability flag is no longer a gate; kept only for call-site compat.)
    this.apiBase = cfg.apiBase
    this.rest = new RestClient(cfg.apiBase, token, () => this.clearance())
    this.plainHome = notEncrypted(cfg.apiBase, cfg.wsUrl)
    this.role = roles.recall()
    this.status = { state: 'idle', gateway: gatewayLabel(cfg), ...(this.plainHome ? { notEncrypted: true } : {}), ...(this.role ? { role: this.role } : {}) }
    this.socket = new GatewaySocket(
      cfg.wsUrl,
      {
        onState: (state, meta) => this.setState(state, meta),
        onFrame: (frame: ChatStreamFrame) => this.emit('stream', frame),
        onGatewayEvent: (ev: GatewayEvent) => {
          // The reply to each subscribe says what THIS daemon does. Read every time, on or off: the
          // Prometheus at an address can be upgraded, or rolled back, between two connections.
          if (ev.type === 'subscribed') {
            this.capEvent({ said: advertisesApprovalCritical(ev.payload) })
            this.setGitStatus(advertisesGitStatus(ev.payload))
            this.setBotCapabilities(advertisesBotCapabilities(ev.payload))
            this.setPillars(advertisesPillars(ev.payload))
            this.setBackendSettings(advertisesBackendSettings(ev.payload))
          }
          // What each request said about being critical, kept for the answer (resolveApproval).
          // A request that is answered is done: its id is not held against a later request that happens to reuse it.
          if (ev.type === 'approval_resolved') {
            const rid = (ev.payload as { request_id?: unknown } | undefined)?.request_id
            if (typeof rid === 'string') this.cutBook.delete(rid)
          }
          if (ev.type === 'approval_pending') {
            const a = rawToApproval(ev.payload as RawApprovalPush)
            if (a) {
              noteCritical(this.criticalBook, a.requestId, a.critical)
              noteArgumentsCut(this.cutBook, a.requestId, argumentsIncomplete(a.arguments, a.argumentsCut))
            }
          }
          this.emit('gatewayEvent', ev)
        },
        onAuthFailure: () => this.setWsAuth('unauthorized'),
        // A redial is a new connect: whoever answers now proves who it is first, and REST waits for the same answer.
        beforeRedial: async () => {
          this.capEvent('dial') // whoever answers the next dial says for itself
          this.cleared = null
          const clearance = this.clearance()
          const ask = this.asking
          const refused = await clearance
          if (this.halted || ask !== this.asking) return false
          if (refused) {
            this.socket.stop()
            this.refuse(refused)
            return false
          }
          return true
        }
      },
      token ?? null,
      onSocketLifecycle
    )
  }

  /** The gate's answer and then the proof's, once per start: what every REST call and the socket wait for. */
  private cleared: Promise<string | null> | null = null
  private started = false
  /** Which ask is the current one: a new start (Try again) or redial supersedes an older ask still retrying, which then stops asking
   *  and, when it does get an answer, starts nothing (the socket would otherwise be started once per ask). */
  private asking = 0

  private clearance(): Promise<string | null> {
    if (this.cleared) return this.cleared
    const ask = ++this.asking
    this.cleared = this.gate.then(
      (refused) =>
        refused ??
        this.prove({
          // No answer to the challenge yet: say so the way the socket's own retries do, so the banner reads the same.
          waiting: (attempt) => this.setState('reconnecting', { attempt }),
          stopped: () => this.halted || ask !== this.asking
        })
    )
    return this.cleared
  }

  start(): void {
    this.halted = false
    this.capEvent('attempt') // the first try, a manual reconnect, a wake
    if (this.started) this.cleared = null // a reconnect asks again: the Prometheus answering may not be the one that answered last
    this.started = true
    const clearance = this.clearance()
    const ask = this.asking
    void clearance.then((refused) => {
      if (this.halted || ask !== this.asking) return
      if (refused) this.refuse(refused)
      else this.socket.start()
    })
  }

  stop(): void {
    this.halted = true
    this.capEvent('stop')
    this.clearBotCapabilities()
    this.clearPillars()
    this.clearBackendSettings()
    this.socket.stop()
  }

  /** Manual retry (the indicator's "Reconnect now"): drop + redial immediately, resetting backoff. A refused address stays refused. */
  reconnect(): void {
    this.clearBotCapabilities()
    this.clearPillars()
    this.clearBackendSettings()
    this.socket.stop()
    this.start()
  }

  /** The address may not be used (the gate's words): no socket, no REST, and a status that says why. */
  private refuse(words: string): void {
    this.refused = words
    this.botCapabilities = null
    this.pillars = null
    this.backendSettings = null
    this.status = {
      state: 'failed',
      gateway: this.status.gateway,
      since: Date.now(),
      refused: words,
      ...(this.plainHome ? { notEncrypted: true } : {}),
      ...(this.role ? { role: this.role } : {}),
      ...(this.cap.value !== null ? { approvalCritical: this.cap.value } : {}),
      ...(this.gitStatus !== null ? { gitStatus: this.gitStatus } : {}),
      ...(this.identity ? { identity: this.identity } : {})
    }
    this.emit('status', this.status)
  }

  getStatus(): ConnectionStatus {
    return this.status
  }

  /**
   * Fold a REST outcome into the bearer-health signal (ConnectionStatus.restAuth): a 401 anywhere
   * flips it to 'unauthorized'; any non-401 HTTP response proves the token is accepted ('ok');
   * network drops leave it unchanged. Status is re-emitted only on transitions, so the offline-first
   * cache fallbacks can keep swallowing errors without ever silencing an auth failure.
   */
  private trackAuth<T>(p: Promise<T>): Promise<T> {
    return p.then(
      (v) => {
        this.setRestAuth('ok')
        return v
      },
      (e) => {
        if (isAuthError(e)) this.setRestAuth('unauthorized')
        else if (httpStatusFromError(e) !== null) this.setRestAuth('ok')
        throw e
      }
    )
  }

  private setRestAuth(next: 'ok' | 'unauthorized'): void {
    if (this.restAuth === next) return
    this.restAuth = next
    this.status = { ...this.status, restAuth: next }
    this.emit('status', this.status)
  }

  /** WS bearer health, the socket-side mirror of setRestAuth. The GatewaySocket reports a 4401
   * close (token rejected) via onAuthFailure; reaching the daemon's 'connected' welcome clears it
   * back to 'ok'. Either restAuth or wsAuth being 'unauthorized' lights the one auth-failure UX. */
  /** A pinned Prometheus answered with another key (docs/MULTI-COMPUTER-v0.4.md §3.4); null clears it. Cleared too when the
   *  connection next reaches 'connected' (the right key answered after all). */
  setWrongKey(next: ConnectionStatus['wrongKey'] | null): void {
    this.wrongKey = next ?? null
    const { wrongKey: _old, ...rest } = this.status
    this.status = { ...rest, ...(this.wrongKey ? { wrongKey: this.wrongKey } : {}) }
    this.emit('status', this.status)
  }

  /** What the identity challenge found (docs/MULTI-PROMETHEUS.md §8), for the card; null clears it. Kept across state changes. */
  setIdentity(next: IdentityNotice | null): void {
    this.identity = next
    const { identity: _old, ...rest } = this.status
    this.status = { ...rest, ...(next ? { identity: next } : {}) }
    this.emit('status', this.status)
  }

  /** What this Prometheus advertises about critical approval requests: the rule is `capStep`
   *  (@shared/approval-critical), which says why each case is as it is. This only feeds it what
   *  happens to the connection and keeps its one timer. */
  private cap: CapState = CAP_INITIAL
  private capTimer: NodeJS.Timeout | null = null
  /** What each pending request said about being critical (frame and poll), for resolveApproval. */
  private readonly criticalBook = new Map<string, boolean | undefined>()
  /** Requests whose arguments the daemon said it cut: answered on their card (resolveApproval). */
  private readonly cutBook = new Set<string>()
  /** Whether this connection's Prometheus advertised git/1 (null: not said yet, or not connected). Read from every `subscribed` reply. */
  private gitStatus: boolean | null = null
  private setGitStatus(said: boolean): void {
    if (this.gitStatus === said) return
    this.gitStatus = said
    this.status = { ...this.status, gitStatus: said }
    this.emit('status', this.status)
  }
  /** Which optional bots features this connection's Prometheus advertised (null: not said yet, or not connected). Read from every `subscribed` reply. */
  private botCapabilities: BotCapabilities | null = null
  private setBotCapabilities(said: BotCapabilities): void {
    if (botCapabilitiesEqual(this.botCapabilities, said)) return
    this.botCapabilities = said
    this.status = { ...this.status, botCapabilities: said }
    this.emit('status', this.status)
  }
  private clearBotCapabilities(): void {
    if (this.botCapabilities === null) return
    this.botCapabilities = null
    const { botCapabilities: _old, ...rest } = this.status
    this.status = rest
    this.emit('status', this.status)
  }
  /** Whether this connection's Prometheus advertised `pillars` (null: not said yet, or not connected). Read from every `subscribed` reply. */
  private pillars: boolean | null = null
  private setPillars(said: boolean): void {
    if (this.pillars === said) return
    this.pillars = said
    this.status = { ...this.status, pillars: said }
    this.emit('status', this.status)
  }
  private clearPillars(): void {
    if (this.pillars === null) return
    this.pillars = null
    const { pillars: _old, ...rest } = this.status
    this.status = rest
    this.emit('status', this.status)
  }
  /** Whether this connection's Prometheus advertised `backend_settings` (null: not said yet, or not connected). */
  private backendSettings: boolean | null = null
  private setBackendSettings(said: boolean): void {
    if (this.backendSettings === said) return
    this.backendSettings = said
    this.status = { ...this.status, backendSettings: said }
    this.emit('status', this.status)
  }
  private clearBackendSettings(): void {
    if (this.backendSettings === null) return
    this.backendSettings = null
    const { backendSettings: _old, ...rest } = this.status
    this.status = rest
    this.emit('status', this.status)
  }
  private capEvent(e: CapEvent): void {
    const was = this.cap.value
    const next = capStep(this.cap, e)
    this.cap = next
    if (next.waiting && !this.capTimer) {
      this.capTimer = setTimeout(() => {
        this.capTimer = null
        this.capEvent('expired')
      }, APPROVAL_CRITICAL_WAIT_MS)
    }
    if (!next.waiting && this.capTimer) {
      clearTimeout(this.capTimer)
      this.capTimer = null
    }
    if (next.value !== was) {
      const { approvalCritical: _old, ...rest } = this.status
      this.status = { ...rest, ...(next.value !== null ? { approvalCritical: next.value } : {}) }
      this.emit('status', this.status)
    }
  }

  private setWsAuth(next: 'ok' | 'unauthorized'): void {
    if (this.wsAuth === next) return
    this.wsAuth = next
    this.status = { ...this.status, wsAuth: next }
    this.emit('status', this.status)
  }

  async send(req: ChatSendRequest): Promise<ChatSendResult> {
    return this.trackAuth(
      this.rest.sendChat(
        req.sessionId,
        req.message,
        req.idempotencyKey ?? randomUUID(),
        req.clientMsgId,
        req.mode,
        req.forceSearch,
        req.references
      )
    )
  }

  /** Upload one file over the live WS (chat_upload). Returns false if the socket isn't open. */
  uploadFile(req: ChatUploadRequest): boolean {
    return this.socket.sendUpload(req)
  }

  /** Stop the running turn (P9.1) — POST /api/chat/interrupt. Idempotent at the daemon: a quiet
   *  session reports stopped:false rather than erroring. The terminal `chat_done{interrupted:true}`
   *  arrives on the broadcast, so every open window ends the turn, not just the one that pressed. */
  interruptChat(sessionId: string): Promise<ChatInterruptResult> {
    return this.trackAuth(this.rest.interruptChat(sessionId))
  }

  /** Stop ONE desktop task (Prometheus#663). Over the live WS when it is open — the ack then
   *  arrives as a `computer_task_stop_ack` frame — else over REST, whose answer comes back here.
   *  Either way the outcome reaches every client as `computer_task_ended {outcome: "stopped"}`. */
  async stopComputerTask(taskId: string): Promise<ComputerTaskStopResult> {
    if (this.socket.sendComputerTaskStop(taskId)) return { sent: true, via: 'ws' }
    const res = await this.trackAuth(this.rest.stopComputerTask(taskId))
    return { sent: true, via: 'rest', stopped: res.stopped }
  }

  // ── the desktop door (v1.1 PR 7) ────────────────────────────────────────
  // REST-only: unlike stop, these five routes have no socket twin, so there is
  // no WS-first path.
  //
  // ⚠ DELIBERATELY NOT WRAPPED IN trackAuth. Two reasons, and the second is
  // the one that matters:
  //   1. trackAuth detects a 401 in the REJECTION path (isAuthError(e)), and
  //      the REST layer's door() never rejects — it returns {ok:false,
  //      refusal} so the structured body survives. Wrapping it would record
  //      'ok' for every door refusal, silently.
  //   2. A door 401 is `not_a_person`: this device is not marked for computer
  //      use. That is a per-route authorization answer, NOT a credential
  //      failure. Feeding it to setRestAuth would flip the app-wide REST auth
  //      state and show an authentication failure across Beacon — every panel
  //      reading status.restAuth — because one desktop route refused. The
  //      refusal belongs to the door UI, which renders the daemon's own
  //      sentence; it is not a fact about the connection.
  listComputerApps(): Promise<DoorOutcome<{ apps?: string[] }>> {
    return this.rest.listComputerApps()
  }

  getComputerBinding(sessionId: string): Promise<DoorOutcome<BindingWire>> {
    return this.rest.getComputerBinding(sessionId)
  }

  setComputerBinding(sessionId: string, app: string): Promise<DoorOutcome<BindingWire>> {
    return this.rest.setComputerBinding(sessionId, app)
  }

  clearComputerBinding(sessionId: string): Promise<DoorOutcome<BindingWire>> {
    return this.rest.clearComputerBinding(sessionId)
  }

  startComputerTask(body: Record<string, string>): Promise<DoorOutcome<{ task_id?: string }>> {
    return this.rest.startComputerTask(body)
  }

  /** GET /api/events/recent — durable signal_events tail for the activity-feed backfill. */
  listRecentEvents(limit?: number): Promise<EventRow[]> {
    return this.trackAuth(this.rest.listRecentEvents(limit))
  }
  /** Scoped generic GET of a read-only /api/ path (the 5b panels' data). */
  getDaemon(path: string): Promise<unknown> {
    if (isExtensionProxyPath(path)) return this.rest.getDaemon(path) // an extension's 401 is not about this Beacon's key
    return this.trackAuth(this.rest.getDaemon(path))
  }

  /** The speech route (feat/voice-speech-route): transcribe and stream-open through this
   * connection's daemon + bearer. Same auth tracking as every other REST call. */
  speechTranscribe(wav: Uint8Array): Promise<{ text: string }> {
    return this.trackAuth(this.rest.speechTranscribe(wav))
  }

  openSpeechStream(path: string, opts: { method?: 'GET' | 'POST'; body?: unknown; signal?: AbortSignal } = {}): Promise<Response> {
    return this.trackAuth(this.rest.openSpeechStream(path, opts))
  }

  listArtifacts(): Promise<ArtifactEntry[]> {
    return this.trackAuth(this.rest.listArtifacts())
  }

  downloadArtifact(id: string): Promise<Buffer> {
    return this.trackAuth(this.rest.downloadArtifact(id))
  }

  downloadArtifactVersion(id: string, versionId: string): Promise<Buffer> {
    return this.trackAuth(this.rest.downloadArtifactVersion(id, versionId))
  }

  fetchMedia(sourcePath: string): Promise<{ bytes: Buffer; contentType: string }> {
    return this.trackAuth(this.rest.fetchMedia(sourcePath))
  }

  /** The owner's side of joining a Prometheus: who is waiting for a yes, and the answer. Not wrapped in trackAuth: a 403 from a device that is
   *  not an owner is an answer, not a sign of a bad token. */
  listPairRequests(): ReturnType<RestClient['listPairRequests']> {
    return this.rest.listPairRequests()
  }
  decidePairRequest(requestId: string, verb: 'approve' | 'deny', body?: Record<string, unknown>): Promise<{ status: number }> {
    return this.rest.decidePairRequest(requestId, verb, body)
  }

  /** Scoped generic write (POST/PUT/DELETE) of an /api/ path — the write counterpart to getDaemon. */
  writeDaemon(path: string, body?: unknown, method?: DaemonWriteMethod): Promise<unknown> {
    // NOT tracked for the tool-server routes, or an extension's (isExtensionProxyPath), for the reason the desktop door gives above: their
    // 401 means "this needs the main key", a per-route answer about what a device key may do. Fed
    // to setRestAuth it would show "token rejected" across Beacon because one write was refused.
    // Answering an approval request is resolveApproval's, which refuses a critical approve that is
    // not from its card. This general call is not a second way to send the same request.
    if (isApprovalAnswerPath(path)) return Promise.reject(new Error('Approval requests are answered on their cards in Beacon, not through this call. Nothing was sent.'))
    if (path.startsWith(MCP_SERVERS_PATH) || isExtensionProxyPath(path)) return this.rest.writeDaemon(path, body, method)
    return this.trackAuth(this.rest.writeDaemon(path, body, method))
  }

  /** Configured Prometheus REST base URL (used to decide local path vs multipart remote upload). */
  getApiBase(): string {
    return this.apiBase
  }

  /** Owner-only multipart upload of a screen recording to a remote Prometheus daemon. */
  uploadVideoIngest(bytes: Uint8Array, filename: string, mimeType?: string): Promise<unknown> {
    return this.trackAuth(this.rest.uploadVideoIngest(bytes, filename, mimeType))
  }

  /** One chat-projects call, as the status and body it got (the reader says what it means). Only a refused key is noticed here, as every
   *  other REST call does; any other status is an answer. */
  async projectsCall(method: string, path: string, body?: unknown): Promise<{ status: number; body: unknown }> {
    try {
      return await this.trackAuth(
        this.rest.projectsCall(method, path, body).then((r) => {
          if (r.status === 401) throw Object.assign(new Error(`HTTP 401: ${method} ${path}`), { answer: r })
          // No answer at all says nothing about the key: it must not clear a refusal the key earned (every other REST call throws here).
          if (r.status === 0) throw Object.assign(new Error(`no answer: ${method} ${path}`), { answer: r })
          return r
        })
      )
    } catch (e) {
      const answer = (e as { answer?: { status: number; body: unknown } }).answer
      if (answer) return answer
      throw e
    }
  }

  /** A reference file's bytes up or down (see RestClient.projectsBytes), with the same notice of a refused key as `projectsCall`. */
  async projectsBytes(method: string, path: string, opts: { replace?: boolean; body?: Buffer; maxBytes: number }): Promise<{ status: number; body: unknown; bytes: Buffer | null; contentType: string | null }> {
    try {
      return await this.trackAuth(
        this.rest.projectsBytes(method, path, opts).then((r) => {
          if (r.status === 401) throw Object.assign(new Error(`HTTP 401: ${method} ${path}`), { answer: r })
          if (r.status === 0) throw Object.assign(new Error(`no answer: ${method} ${path}`), { answer: r })
          return r
        })
      )
    } catch (e) {
      const answer = (e as { answer?: { status: number; body: unknown; bytes: Buffer | null; contentType: string | null } }).answer
      if (answer) return answer
      throw e
    }
  }

  listSessions(): Promise<SessionSummary[]> {
    return this.trackAuth(this.rest.listSessions())
  }

  /** Incremental history by the durable rowid cursor (rowId > sinceRowid) + the next watermark. */
  fetchHistory(sessionId: string, sinceRowid = 0): Promise<DaemonHistory> {
    return this.trackAuth(this.rest.fetchHistory(sessionId, sinceRowid))
  }

  /** The daemon's GLOBAL pending-approval queue (REST poll; approvals carry no session id). */
  listApprovals(): Promise<ApprovalRequest[]> {
    return this.trackAuth(this.rest.listApprovals()).then((list) => {
      for (const a of list) {
        noteCritical(this.criticalBook, a.requestId, a.critical)
        noteArgumentsCut(this.cutBook, a.requestId, argumentsIncomplete(a.arguments, a.argumentsCut))
      }
      return list
    })
  }

  /** Approve/deny one pending action (binary). */
  /**
   * Answer a request. `from` is where the answer was given. An approve of a request that is
   * critical (by what it said and what this Prometheus advertises) is refused here unless it came
   * from the full card's own button: the window offers nothing else, and this holds even if some
   * surface forgets (@shared/approval-critical `approveRefusal`). Nothing is sent when refused.
   */
  resolveApproval(requestId: string, decision: ApprovalDecision, from?: ApprovalSurface): Promise<void> {
    const refusal = approveRefusal(decision, from, this.criticalBook.get(requestId), this.cap.value ?? undefined, this.cutBook.has(requestId))
    if (refusal) return Promise.reject(new Error(refusal))
    return this.trackAuth(this.rest.resolveApproval(requestId, decision))
  }

  /** Ask the daemon to forget a session (DELETE /api/sessions/{id}) so it drops out of the
   * in-memory list. Durable history is kept daemon-side. Rejects on a non-2xx response. */
  deleteSession(sessionId: string): Promise<void> {
    return this.trackAuth(this.rest.deleteSession(sessionId))
  }

  private setState(state: ConnectionState, meta?: { attempt?: number }): void {
    // Reaching the daemon's 'connected' welcome means the WS first-frame auth was accepted — clear
    // any prior wsAuth rejection so a manual reconnect with a fixed token recovers the UI.
    if (state === 'connected' && this.wsAuth === 'unauthorized') this.wsAuth = 'ok'
    if (state === 'connected') this.wrongKey = null
    if (state === 'connected') this.askRole()
    this.capEvent(state === 'connected' ? 'connected' : 'left')
    if (state !== 'connected') this.gitStatus = null // the next connection's `subscribed` says again
    if (state !== 'connected') this.botCapabilities = null
    if (state !== 'connected') this.pillars = null
    if (state !== 'connected') this.backendSettings = null
    this.status = {
      state,
      gateway: this.status.gateway,
      attempt: meta?.attempt,
      since: Date.now(),
      ...(this.restAuth !== 'unknown' ? { restAuth: this.restAuth } : {}),
      ...(this.wsAuth !== 'unknown' ? { wsAuth: this.wsAuth } : {}),
      ...(this.wrongKey ? { wrongKey: this.wrongKey } : {}),
      ...(this.plainHome ? { notEncrypted: true } : {}),
      ...(this.role ? { role: this.role } : {}),
      ...(this.cap.value !== null ? { approvalCritical: this.cap.value } : {}),
      ...(this.gitStatus !== null ? { gitStatus: this.gitStatus } : {}),
      ...(this.botCapabilities !== null ? { botCapabilities: this.botCapabilities } : {}),
      ...(this.pillars !== null ? { pillars: this.pillars } : {}),
      ...(this.backendSettings !== null ? { backendSettings: this.backendSettings } : {}),
      ...(this.refused ? { refused: this.refused } : {}),
      ...(this.identity ? { identity: this.identity } : {})
    }
    this.emit('status', this.status)
  }

  /** GET /api/devices, which every device may read: its own row says owner or not (@shared/device-role). Asked on every connect (a
   *  device can be made an owner from elsewhere); an answer it cannot read changes nothing. Not wrapped in trackAuth: this is a
   *  question about the device, and the panels' own reads already report a refused key. */
  private askRole(): void {
    const asked = ++this.roleAsked
    this.rest
      .getDaemon(DEVICES_PATH)
      .then(
        (body) => roleFromDevices(200, body),
        (e) => roleFromDevices(httpStatusFromError(e) ?? 0, null)
      )
      .then((role) => {
        if (asked !== this.roleAsked || role === null) return
        this.roles.remember(role)
        if (role === this.role) return
        this.role = role
        this.status = { ...this.status, role }
        this.emit('status', this.status)
      })
      .catch(() => undefined)
  }
}

/** The last role per address and key, so an approved device opens on the note and not on a refusal it would read first. */
export interface RoleMemory {
  recall(): DeviceRole | null
  remember(role: DeviceRole): void
}

function gatewayLabel(cfg: GatewayConfig): string {
  return cfg.wsUrl.replace(/^wss?:\/\//, '')
}
