import { parseFolderChange, type FolderChange } from '@shared/theme-instance'
import type { ApprovalSurface } from '@shared/approval-critical'
import type { HandedFile } from '@shared/staged-files'
import { contextBridge, ipcRenderer } from 'electron'
import { IPC } from '@shared/ipc'
import { deliverBatch, type StreamItem } from '@shared/frame-batch'
import type { DiscoveryUpdate } from '@shared/discovery'
import type { VoiceStreamEvent } from '@shared/voice-stream'
import type { VadClientEvent } from '@shared/hands-free'
import type { NotifyPrefs } from '@shared/notification-prefs'
import type { CloseMode } from '@shared/tray-hint'
import type {
  ApprovalDecision,
  ApprovalRequest,
  BeaconBridge,
  ChatSendRequest,
  ChatStreamFrame,
  ChatUploadRequest,
  ConnectionStatus,
  ConnectionTestRequest,
  DaemonWriteMethod,
  PairRequest,
  SetupProbeRequest,
  SaveConnectionSettingsRequest,
  SetupRequest,
  UpdaterStatus
} from '@shared/ipc'
import type { TerminalExit, TerminalOpenRequest, TerminalPlacement } from '@shared/terminal'
import type { GatewayEvent } from '@shared/gateway-events'
import type { LoopProject } from '@shared/loop'
import type { IntegrationEntry } from '@shared/integrations'
import { BROWSER_IPC, type BrowserState, type ChromeKey, type FindRequest, type ViewRect, type ZoomDirection } from '@shared/browser-pane'

// The ONLY bridge between the sandboxed renderer and Node. Every method maps to one
// allowlisted channel (spec §3.5); there is no general-purpose Node exposure.
// The daemon's frames arrive coalesced (@shared/frame-batch): one message per window holding chat
// and gateway frames in arrival order. ONE listener walks it item by item and hands each frame to
// its subscribers, so every subscriber sees the same frames in the same order as when each frame was
// its own message, and the renderer folds a whole window in one task (one React render, not one per
// frame). A Set per kind, not a listener per subscriber: two listeners would each walk the whole
// batch and put every chat frame ahead of every gateway frame of the same window.
const chatSubs = new Set<(f: ChatStreamFrame) => void>()
const gwSubs = new Set<(ev: GatewayEvent) => void>()
ipcRenderer.on(IPC.STREAM_BATCH, (_e: Electron.IpcRendererEvent, items: StreamItem[]) =>
  deliverBatch(items, chatSubs, gwSubs, (err) => queueMicrotask(() => { throw err }))
)

const api: BeaconBridge = {
  platform: process.platform,
  thisComputerPicture: () => ipcRenderer.invoke(IPC.THIS_COMPUTER_PICTURE),
  connection: {
    status: () => ipcRenderer.invoke(IPC.CONNECTION_STATUS),
    onStatus: (cb: (s: ConnectionStatus) => void) => {
      const listener = (_e: Electron.IpcRendererEvent, s: ConnectionStatus): void => cb(s)
      ipcRenderer.on(IPC.CONNECTION_STATUS_CHANGED, listener)
      return () => ipcRenderer.removeListener(IPC.CONNECTION_STATUS_CHANGED, listener)
    },
    getSettings: () => ipcRenderer.invoke(IPC.CONNECTION_GET_SETTINGS),
    saveSettings: (req: SaveConnectionSettingsRequest) => ipcRenderer.invoke(IPC.CONNECTION_SAVE_SETTINGS, req),
    onOpenSettings: (cb: (section?: string) => void) => {
      const listener = (_e: Electron.IpcRendererEvent, section?: unknown): void =>
        cb(typeof section === 'string' && section ? section : undefined)
      ipcRenderer.on(IPC.OPEN_SETTINGS, listener)
      return () => ipcRenderer.removeListener(IPC.OPEN_SETTINGS, listener)
    },
    onFolderChanged: (cb: (change: FolderChange) => void) => {
      const listener = (_e: Electron.IpcRendererEvent, change: unknown): void => cb(parseFolderChange(change))
      ipcRenderer.on(IPC.CACHE_FOLDER_CHANGED, listener)
      return () => ipcRenderer.removeListener(IPC.CACHE_FOLDER_CHANGED, listener)
    },
    reconnect: () => ipcRenderer.invoke(IPC.CONNECTION_RECONNECT),
    trustNewKey: () => ipcRenderer.invoke(IPC.IDENTITY_TRUST_NEW_KEY),
    test: (req?: ConnectionTestRequest) => ipcRenderer.invoke(IPC.CONNECTION_TEST, req)
  },
  instances: {
    list: () => ipcRenderer.invoke(IPC.INSTANCES_LIST),
    switch: (id: string) => ipcRenderer.invoke(IPC.INSTANCE_SWITCH, id),
    check: (req) => ipcRenderer.invoke(IPC.INSTANCE_ADD_CHECK, req),
    add: (req) => ipcRenderer.invoke(IPC.INSTANCE_ADD, req),
    onChanged: (cb: () => void) => {
      const listener = (): void => cb()
      ipcRenderer.on(IPC.INSTANCES_CHANGED, listener)
      return () => ipcRenderer.removeListener(IPC.INSTANCES_CHANGED, listener)
    }
  },
  chat: {
    send: (req: ChatSendRequest) => ipcRenderer.invoke(IPC.CHAT_SEND, req),
    upload: (req: ChatUploadRequest) => ipcRenderer.invoke(IPC.CHAT_UPLOAD, req),
    interrupt: (sessionId: string) => ipcRenderer.invoke(IPC.CHAT_INTERRUPT, sessionId),
    onStream: (cb: (f: ChatStreamFrame) => void) => {
      chatSubs.add(cb)
      return () => void chatSubs.delete(cb)
    }
  },
  computer: {
    stopTask: (taskId: string) => ipcRenderer.invoke(IPC.COMPUTER_TASK_STOP, taskId),
    listApps: () => ipcRenderer.invoke(IPC.COMPUTER_APPS),
    getBinding: (sessionId: string) => ipcRenderer.invoke(IPC.COMPUTER_BINDING_GET, sessionId),
    setBinding: (sessionId: string, app: string) =>
      ipcRenderer.invoke(IPC.COMPUTER_BINDING_SET, { sessionId, app }),
    clearBinding: (sessionId: string) => ipcRenderer.invoke(IPC.COMPUTER_BINDING_CLEAR, sessionId),
    startTask: (body: Record<string, string>) => ipcRenderer.invoke(IPC.COMPUTER_TASK_START, body)
  },
  sessions: {
    list: () => ipcRenderer.invoke(IPC.SESSIONS_LIST),
    projectHints: () => ipcRenderer.invoke(IPC.SESSIONS_PROJECT_HINTS)
  },
  history: {
    fetch: (sessionId: string, limit?: number) =>
      ipcRenderer.invoke(IPC.HISTORY_FETCH, { sessionId, limit }),
    backfill: (sessionId: string) => ipcRenderer.invoke(IPC.HISTORY_BACKFILL, { sessionId })
  },
  outbox: {
    status: () => ipcRenderer.invoke(IPC.OUTBOX_STATUS)
  },
  settings: {
    get: (key: string) => ipcRenderer.invoke(IPC.SETTINGS_GET, key),
    getMany: (keys: string[]) => ipcRenderer.invoke(IPC.SETTINGS_GET_MANY, keys),
    set: (key: string, value: string) => ipcRenderer.invoke(IPC.SETTINGS_SET, { key, value })
  },
  notifications: {
    prefs: () => ipcRenderer.invoke(IPC.NOTIFY_PREFS_GET),
    setPrefs: (prefs: NotifyPrefs) => ipcRenderer.invoke(IPC.NOTIFY_PREFS_SET, prefs),
    closeMode: () => ipcRenderer.invoke(IPC.CLOSE_MODE_GET),
    setCloseMode: (mode: CloseMode) => ipcRenderer.invoke(IPC.CLOSE_MODE_SET, mode)
  },
  gateway: {
    profiles: () => ipcRenderer.invoke(IPC.GATEWAY_PROFILES)
  },
  trace: (e: import('@shared/ui-trace').UiTraceEvent) => ipcRenderer.send(IPC.UI_TRACE, e),
  viewTrail: (line: string) => ipcRenderer.send(IPC.VIEW_TRAIL, line),
  watchdog: (e: import('@shared/watchdog-log').WatchdogEvent) => ipcRenderer.send(IPC.WATCHDOG_EVENT, e),
  /** Push the active skin's chrome colours so the OS window buttons match the bar they sit on.
   *  Send-only: main ignores it on macOS, where the traffic lights are the system's own. */
  setTitlebarOverlay: (colors: { color: string; symbolColor: string }) =>
    ipcRenderer.send(IPC.TITLEBAR_OVERLAY, colors),
  reloadWindow: () => ipcRenderer.send(IPC.WINDOW_RELOAD),
  approvals: {
    list: () => ipcRenderer.invoke(IPC.APPROVALS_LIST),
    resolve: (requestId: string, decision: ApprovalDecision, from?: ApprovalSurface) =>
      ipcRenderer.invoke(IPC.APPROVAL_RESOLVE, { requestId, decision, from }),
    notifyCount: (n: number) => ipcRenderer.send(IPC.APPROVALS_COUNT, n),
    notifyNew: (requests: ApprovalRequest[]) => ipcRenderer.send(IPC.APPROVALS_NEW, requests)
  },
  voice: {
    turn: (audioBase64: string) => ipcRenderer.invoke(IPC.VOICE_TURN, { audioBase64 }),
    turnStream: (audioBase64: string) => ipcRenderer.invoke(IPC.VOICE_TURN_STREAM, { audioBase64 }),
    onStreamEvent: (cb: (ev: VoiceStreamEvent) => void) => {
      const listener = (_e: Electron.IpcRendererEvent, ev: VoiceStreamEvent): void => cb(ev)
      ipcRenderer.on(IPC.VOICE_STREAM_EVENT, listener)
      return () => ipcRenderer.removeListener(IPC.VOICE_STREAM_EVENT, listener)
    },
    dictate: (audioBase64: string) => ipcRenderer.invoke(IPC.VOICE_DICTATE, { audioBase64 }),
    configured: () => ipcRenderer.invoke(IPC.VOICE_CONFIGURED),
    preflight: () => ipcRenderer.invoke(IPC.VOICE_PREFLIGHT),
    preview: () => ipcRenderer.invoke(IPC.VOICE_PREVIEW),
    route: () => ipcRenderer.invoke(IPC.VOICE_ROUTE_GET),
    putBackends: (args) => ipcRenderer.invoke(IPC.SPEECH_BACKENDS_PUT, args)
  },
  homeMachines: {
    list: () => ipcRenderer.invoke(IPC.HOME_MACHINES_LIST),
    check: (req) => ipcRenderer.invoke(IPC.HOME_MACHINES_CHECK, req),
    save: (req) => ipcRenderer.invoke(IPC.HOME_MACHINES_PUT, req),
    remove: (name) => ipcRenderer.invoke(IPC.HOME_MACHINES_DELETE, name),
    test: (name) => ipcRenderer.invoke(IPC.HOME_MACHINES_TEST, name)
  },
  vad: {
    start: () => ipcRenderer.invoke(IPC.VAD_START),
    stop: () => ipcRenderer.invoke(IPC.VAD_STOP),
    reset: () => ipcRenderer.invoke(IPC.VAD_RESET),
    audio: (chunk: Float32Array) => ipcRenderer.send(IPC.VAD_AUDIO, chunk),
    onEvent: (cb: (ev: VadClientEvent) => void) => {
      const listener = (_e: Electron.IpcRendererEvent, ev: VadClientEvent): void => cb(ev)
      ipcRenderer.on(IPC.VAD_EVENT, listener)
      return () => ipcRenderer.removeListener(IPC.VAD_EVENT, listener)
    }
  },
  events: {
    onGateway: (cb: (ev: GatewayEvent) => void) => {
      gwSubs.add(cb)
      return () => void gwSubs.delete(cb)
    },
    recent: (limit?: number) => ipcRenderer.invoke(IPC.EVENTS_RECENT, limit)
  },
  artifacts: {
    list: () => ipcRenderer.invoke(IPC.ARTIFACTS_LIST),
    download: (id: string, name: string, versionId?: string) =>
      ipcRenderer.invoke(IPC.ARTIFACT_DOWNLOAD, { id, name, versionId }),
    read: (id: string, name: string, mime?: string, size?: number) =>
      ipcRenderer.invoke(IPC.ARTIFACT_READ, { id, name, mime, size }),
    exportPng: (req: unknown) => ipcRenderer.invoke(IPC.ARTIFACT_EXPORT_PNG, req),
    exportPdf: (req: unknown) => ipcRenderer.invoke(IPC.ARTIFACT_EXPORT_PDF, req),
    exportText: (req: unknown) => ipcRenderer.invoke(IPC.ARTIFACT_EXPORT_TEXT, req),
    getPrintJob: () => ipcRenderer.invoke(IPC.ARTIFACT_PRINT_JOB),
    signalPrintReady: () => ipcRenderer.send(IPC.ARTIFACT_PRINT_READY)
  },
  daemon: {
    get: (path: string) => ipcRenderer.invoke(IPC.DAEMON_GET, path),
    write: (path: string, body?: unknown, method?: DaemonWriteMethod) =>
      ipcRenderer.invoke(IPC.DAEMON_WRITE, { path, body, method })
  },
  session: {
    setActive: (sessionId: string) => ipcRenderer.send(IPC.SESSION_ACTIVE, sessionId),
    setVisible: (sessionIds: string[]) => ipcRenderer.send(IPC.SESSION_VISIBLE, sessionIds),
    export: (sessionId: string, format: string, meta?: { title?: string; gateway?: string }) =>
      ipcRenderer.invoke(IPC.SESSION_EXPORT, { sessionId, format, meta }),
    forget: (sessionId: string) => ipcRenderer.invoke(IPC.SESSION_FORGET, sessionId),
    onSwitch: (cb: (sessionId: string) => void) => {
      const listener = (_e: Electron.IpcRendererEvent, sessionId: string): void => cb(sessionId)
      ipcRenderer.on(IPC.SESSION_SWITCH, listener)
      return () => ipcRenderer.removeListener(IPC.SESSION_SWITCH, listener)
    }
  },
  sessionWindows: {
    open: (sessionId: string, files?: HandedFile[]) => ipcRenderer.invoke(IPC.SESSION_WINDOW_OPEN, sessionId, files ?? []),
    requestClose: (sessionId: string) => ipcRenderer.invoke(IPC.SESSION_WINDOW_REQUEST_CLOSE, sessionId),
    closeReady: (returnToMain: boolean, files?: HandedFile[]) => ipcRenderer.invoke(IPC.SESSION_WINDOW_CLOSE_READY, returnToMain === true, files ?? []),
    takeFiles: (sessionId: string) => ipcRenderer.invoke(IPC.SESSION_WINDOW_TAKE_FILES, sessionId),
    list: () => ipcRenderer.invoke(IPC.SESSION_WINDOW_LIST),
    onChanged: (cb: (sessionIds: string[]) => void) => {
      const listener = (_e: Electron.IpcRendererEvent, ids: string[]): void => cb(Array.isArray(ids) ? ids : [])
      ipcRenderer.on(IPC.SESSION_WINDOWS_CHANGED, listener)
      return () => ipcRenderer.removeListener(IPC.SESSION_WINDOWS_CHANGED, listener)
    },
    onClosing: (cb: () => void) => {
      const listener = (): void => cb()
      ipcRenderer.on(IPC.SESSION_WINDOW_CLOSING, listener)
      return () => ipcRenderer.removeListener(IPC.SESSION_WINDOW_CLOSING, listener)
    }
  },
  setup: {
    status: () => ipcRenderer.invoke(IPC.SETUP_STATUS),
    save: (req: SetupRequest) => ipcRenderer.invoke(IPC.SETUP_SAVE, req),
    pair: (req: PairRequest) => ipcRenderer.invoke(IPC.SETUP_PAIR, req),
    pairPoll: () => ipcRenderer.invoke(IPC.SETUP_PAIR_POLL),
    probe: (req: SetupProbeRequest) => ipcRenderer.invoke(IPC.SETUP_PROBE, req),
    forget: () => ipcRenderer.invoke(IPC.SETUP_FORGET)
  },
  discovery: {
    start: (req?: { quiet?: boolean }) => ipcRenderer.invoke(IPC.DISCOVERY_START, req),
    stop: () => ipcRenderer.invoke(IPC.DISCOVERY_STOP),
    probeAddress: (req: { host: string; port: number }) => ipcRenderer.invoke(IPC.DISCOVERY_PROBE, req),
    openLocalNetworkSettings: () => ipcRenderer.invoke(IPC.DISCOVERY_OPEN_SETTINGS),
    onUpdate: (cb: (u: DiscoveryUpdate) => void) => {
      const handler = (_e: unknown, u: DiscoveryUpdate): void => cb(u)
      ipcRenderer.on(IPC.DISCOVERY_UPDATE, handler)
      return () => ipcRenderer.removeListener(IPC.DISCOVERY_UPDATE, handler)
    }
  },
  pairing: {
    requests: () => ipcRenderer.invoke(IPC.PAIRING_LIST),
    approve: (req) => ipcRenderer.invoke(IPC.PAIRING_APPROVE, req),
    deny: (requestId) => ipcRenderer.invoke(IPC.PAIRING_DENY, requestId),
    onRequests: (cb) => {
      const handler = (_e: unknown, r: Parameters<typeof cb>[0]): void => cb(r)
      ipcRenderer.on(IPC.PAIRING_REQUESTS, handler)
      return () => ipcRenderer.removeListener(IPC.PAIRING_REQUESTS, handler)
    }
  },
  chatProjects: {
    state: () => ipcRenderer.invoke(IPC.CHAT_PROJECTS_STATE),
    onState: (cb) => {
      const handler = (_e: unknown, s: Parameters<typeof cb>[0]): void => cb(s)
      ipcRenderer.on(IPC.CHAT_PROJECTS_CHANGED, handler)
      return () => ipcRenderer.removeListener(IPC.CHAT_PROJECTS_CHANGED, handler)
    },
    run: (op) => ipcRenderer.invoke(IPC.CHAT_PROJECTS_DO, op),
    content: (op) => ipcRenderer.invoke(IPC.CHAT_PROJECTS_CONTENT, op)
  },
  join: {
    begin: (req) => ipcRenderer.invoke(IPC.JOIN_BEGIN, req),
    poll: () => ipcRenderer.invoke(IPC.JOIN_POLL),
    cancel: () => ipcRenderer.invoke(IPC.JOIN_CANCEL)
  },
  pathA: {
    check: () => ipcRenderer.invoke(IPC.PATHA_CHECK),
    downloadSize: () => ipcRenderer.invoke(IPC.PATHA_DOWNLOAD_SIZE),
    openStorageSettings: () => ipcRenderer.invoke(IPC.PATHA_OPEN_STORAGE),
    installStart: () => ipcRenderer.invoke(IPC.PATHA_INSTALL_START),
    installCancel: () => ipcRenderer.invoke(IPC.PATHA_INSTALL_CANCEL),
    onInstallUpdate: (cb) => {
      const handler = (_e: unknown, v: Parameters<typeof cb>[0]): void => cb(v)
      ipcRenderer.on(IPC.PATHA_INSTALL_UPDATE, handler)
      return () => ipcRenderer.removeListener(IPC.PATHA_INSTALL_UPDATE, handler)
    },
    openLoginItems: () => ipcRenderer.invoke(IPC.PATHA_OPEN_LOGIN_ITEMS)
  },
  git: {
    read: (sessionId: string) => ipcRenderer.invoke(IPC.GIT_READ, sessionId),
    pr: (sessionId: string) => ipcRenderer.invoke(IPC.GIT_PR, sessionId),
    detail: (sessionId: string) => ipcRenderer.invoke(IPC.GIT_DETAIL, sessionId),
    diff: (sessionId: string, path: string, mode: 'staged' | 'unstaged' | 'untracked') => ipcRenderer.invoke(IPC.GIT_DIFF, sessionId, path, mode)
  },
  workFolder: {
    where: () => ipcRenderer.invoke(IPC.WORK_FOLDER_WHERE),
    pick: () => ipcRenderer.invoke(IPC.WORK_FOLDER_PICK)
  },
  osEntry: {
    pending: () => ipcRenderer.invoke(IPC.OS_ENTRY_PENDING),
    take: (id: string) => ipcRenderer.invoke(IPC.OS_ENTRY_TAKE, id),
    dismiss: (id: string) => ipcRenderer.send(IPC.OS_ENTRY_DISMISS, id),
    onOffer: (cb) => {
      const listener = (_e: Electron.IpcRendererEvent, offer: Parameters<typeof cb>[0]): void => cb(offer)
      ipcRenderer.on(IPC.OS_ENTRY_OFFER, listener)
      return () => ipcRenderer.removeListener(IPC.OS_ENTRY_OFFER, listener)
    }
  },
  capture: {
    openMain: (sessionId: string) => ipcRenderer.send(IPC.CAPTURE_OPEN_MAIN, sessionId),
    hold: (on: boolean) => ipcRenderer.send(IPC.CAPTURE_HOLD, on),
    shot: (sourceId: string) => ipcRenderer.invoke(IPC.CAPTURE_SHOT, sourceId),
    pendingHandoff: () => ipcRenderer.invoke(IPC.CAPTURE_PENDING_HANDOFF),
    onHandoff: (cb) => {
      const listener = (_e: Electron.IpcRendererEvent, handoff: Parameters<typeof cb>[0]): void => cb(handoff)
      ipcRenderer.on(IPC.CAPTURE_HANDOFF, listener)
      return () => ipcRenderer.removeListener(IPC.CAPTURE_HANDOFF, listener)
    }
  },
  lasso: {
    start: (opts) => ipcRenderer.invoke(IPC.LASSO_START, opts),
    frame: () => ipcRenderer.invoke(IPC.LASSO_FRAME),
    cancel: () => ipcRenderer.send(IPC.LASSO_CANCEL),
    commit: (req) => ipcRenderer.invoke(IPC.LASSO_COMMIT, req),
    openSettings: () => ipcRenderer.send(IPC.LASSO_OPEN_SETTINGS),
    getPrefs: () => ipcRenderer.invoke(IPC.LASSO_PREFS_GET),
    setPrefs: (prefs) => ipcRenderer.invoke(IPC.LASSO_PREFS_SET, prefs),
    copyReply: (req) => ipcRenderer.invoke(IPC.LASSO_COPY_REPLY, req),
    checkHostedGuard: () => ipcRenderer.invoke(IPC.LASSO_GUARD_CHECK)
  },
  skillRecord: {
    state: () => ipcRenderer.invoke(IPC.SKILL_RECORD_STATE),
    stop: () => ipcRenderer.invoke(IPC.SKILL_RECORD_STOP),
    cancel: () => ipcRenderer.invoke(IPC.SKILL_RECORD_CANCEL),
    pickVideo: () => ipcRenderer.invoke(IPC.SKILL_RECORD_PICK_VIDEO),
    ingestUrl: (url: string) => ipcRenderer.invoke(IPC.SKILL_RECORD_INGEST_URL, url),
    openFolder: () => ipcRenderer.invoke(IPC.SKILL_RECORD_OPEN_FOLDER),
    reveal: (filePath?: string) => ipcRenderer.invoke(IPC.SKILL_RECORD_REVEAL, filePath),
    onChanged: (cb) => {
      const listener = (_e: Electron.IpcRendererEvent, state: Parameters<typeof cb>[0]): void => cb(state)
      ipcRenderer.on(IPC.SKILL_RECORD_CHANGED, listener)
      return () => ipcRenderer.removeListener(IPC.SKILL_RECORD_CHANGED, listener)
    }
  },
  screenshot: {
    sources: () => ipcRenderer.invoke(IPC.SCREENSHOT_SOURCES),
    grab: (sourceId: string) => ipcRenderer.invoke(IPC.SCREENSHOT_GRAB, sourceId),
    openSettings: () => ipcRenderer.send(IPC.SCREENSHOT_OPEN_SETTINGS)
  },
  loop: {
    listProjects: () => ipcRenderer.invoke(IPC.LOOP_PROJECTS_GET),
    saveProjects: (projects: LoopProject[]) => ipcRenderer.invoke(IPC.LOOP_PROJECTS_SET, projects),
    readFile: (path: string) => ipcRenderer.invoke(IPC.LOOP_FILE_READ, path),
    writeFile: (path: string, content: string) => ipcRenderer.invoke(IPC.LOOP_FILE_WRITE, { path, content }),
    pickFile: () => ipcRenderer.invoke(IPC.LOOP_FILE_PICK)
  },
  integrations: {
    status: () => ipcRenderer.invoke(IPC.INTEGRATIONS_STATUS),
    save: (entries: IntegrationEntry[]) => ipcRenderer.invoke(IPC.INTEGRATIONS_SET, entries),
    get: (integrationId: string, relPath: string) =>
      ipcRenderer.invoke(IPC.INTEGRATIONS_GET, integrationId, relPath),
    invoke: (integrationId: string, relPath: string, method: string) =>
      ipcRenderer.invoke(IPC.INTEGRATIONS_INVOKE, integrationId, relPath, method),
    setToken: (integrationId: string, token: string) =>
      ipcRenderer.invoke(IPC.INTEGRATIONS_SET_TOKEN, integrationId, token),
    reveal: () => ipcRenderer.invoke(IPC.INTEGRATIONS_REVEAL)
  },
  // Browser pane — the chrome's controls. Nothing here takes page content IN; extract() returns
  // text OUT, once, on a click. See @shared/browser-pane for the invariant.
  browser: {
    navigate: (input: string) => ipcRenderer.invoke(BROWSER_IPC.NAVIGATE, input),
    back: () => ipcRenderer.send(BROWSER_IPC.BACK),
    forward: () => ipcRenderer.send(BROWSER_IPC.FORWARD),
    reload: () => ipcRenderer.send(BROWSER_IPC.RELOAD),
    stop: () => ipcRenderer.send(BROWSER_IPC.STOP),
    zoom: (dir: ZoomDirection) => ipcRenderer.send(BROWSER_IPC.ZOOM, dir),
    find: (req: FindRequest) => ipcRenderer.send(BROWSER_IPC.FIND, req),
    extract: () => ipcRenderer.invoke(BROWSER_IPC.EXTRACT),
    bounds: (rect: ViewRect | null) => ipcRenderer.send(BROWSER_IPC.BOUNDS, rect),
    state: () => ipcRenderer.invoke(BROWSER_IPC.STATE_GET),
    onState: (cb: (s: BrowserState) => void) => {
      const listener = (_e: Electron.IpcRendererEvent, s: BrowserState): void => cb(s)
      ipcRenderer.on(BROWSER_IPC.STATE, listener)
      return () => ipcRenderer.removeListener(BROWSER_IPC.STATE, listener)
    },
    onChromeKey: (cb: (key: ChromeKey) => void) => {
      const listener = (_e: Electron.IpcRendererEvent, key: ChromeKey): void => cb(key)
      ipcRenderer.on(BROWSER_IPC.CHROME_KEY, listener)
      return () => ipcRenderer.removeListener(BROWSER_IPC.CHROME_KEY, listener)
    },
    detach: () => ipcRenderer.send(BROWSER_IPC.DETACH),
    reattach: () => ipcRenderer.send(BROWSER_IPC.REATTACH),
    onComposeInsert: (cb: (text: string) => void) => {
      const listener = (_e: Electron.IpcRendererEvent, text: string): void => cb(text)
      ipcRenderer.on(BROWSER_IPC.COMPOSE_INSERT, listener)
      return () => ipcRenderer.removeListener(BROWSER_IPC.COMPOSE_INSERT, listener)
    },
    newTab: () => ipcRenderer.send(BROWSER_IPC.TAB_NEW),
    closeTab: (id: string) => ipcRenderer.send(BROWSER_IPC.TAB_CLOSE, id),
    selectTab: (id: string) => ipcRenderer.send(BROWSER_IPC.TAB_SELECT, id),
    moveTab: (id: string, toIndex: number) => ipcRenderer.send(BROWSER_IPC.TAB_MOVE, { id, toIndex })
  },
  terminal: {
    open: (req: TerminalOpenRequest) => ipcRenderer.invoke(IPC.TERMINAL_OPEN, req),
    list: () => ipcRenderer.invoke(IPC.TERMINAL_LIST),
    attach: (id: string, cols: number, rows: number) => ipcRenderer.invoke(IPC.TERMINAL_ATTACH, id, cols, rows),
    detach: (id: string) => ipcRenderer.send(IPC.TERMINAL_DETACH, id),
    write: (id: string, data: string) => ipcRenderer.send(IPC.TERMINAL_WRITE, id, data),
    resize: (id: string, cols: number, rows: number) => ipcRenderer.send(IPC.TERMINAL_RESIZE, id, cols, rows),
    rename: (id: string, title: string) => ipcRenderer.invoke(IPC.TERMINAL_RENAME, id, title),
    close: (id: string) => ipcRenderer.invoke(IPC.TERMINAL_CLOSE, id),
    onData: (cb: (m: { id: string; data: string }) => void) => {
      const listener = (_e: Electron.IpcRendererEvent, m: { id: string; data: string }): void => cb(m)
      ipcRenderer.on(IPC.TERMINAL_DATA, listener)
      return () => ipcRenderer.removeListener(IPC.TERMINAL_DATA, listener)
    },
    onExit: (cb: (m: { id: string; exit: TerminalExit }) => void) => {
      const listener = (_e: Electron.IpcRendererEvent, m: { id: string; exit: TerminalExit }): void => cb(m)
      ipcRenderer.on(IPC.TERMINAL_EXIT, listener)
      return () => ipcRenderer.removeListener(IPC.TERMINAL_EXIT, listener)
    },
    popOut: () => ipcRenderer.invoke(IPC.TERMINAL_POP_OUT),
    popIn: () => ipcRenderer.send(IPC.TERMINAL_POP_IN),
    placement: () => ipcRenderer.invoke(IPC.TERMINAL_PLACEMENT_GET),
    peers: () => ipcRenderer.invoke(IPC.TERMINAL_PEERS),
    onPlacement: (cb: (p: TerminalPlacement) => void) => {
      const listener = (_e: Electron.IpcRendererEvent, p: TerminalPlacement): void => cb(p)
      ipcRenderer.on(IPC.TERMINAL_PLACEMENT, listener)
      return () => ipcRenderer.removeListener(IPC.TERMINAL_PLACEMENT, listener)
    }
  },
  updater: {
    status: () => ipcRenderer.invoke(IPC.UPDATER_STATUS),
    check: () => ipcRenderer.invoke(IPC.UPDATER_CHECK).then(() => undefined),
    install: () => ipcRenderer.invoke(IPC.UPDATER_INSTALL),
    onStatus: (cb: (s: UpdaterStatus) => void) => {
      const listener = (_e: Electron.IpcRendererEvent, s: UpdaterStatus): void => cb(s)
      ipcRenderer.on(IPC.UPDATER_STATUS_CHANGED, listener)
      return () => ipcRenderer.removeListener(IPC.UPDATER_STATUS_CHANGED, listener)
    }
  },
  loginItem: {
    get: () => ipcRenderer.invoke(IPC.LOGIN_ITEM_GET),
    set: (openAtLogin: boolean) => ipcRenderer.invoke(IPC.LOGIN_ITEM_SET, openAtLogin)
  },
  gym: {
    read: () => ipcRenderer.invoke(IPC.GYM_READ),
    settings: () => ipcRenderer.invoke(IPC.GYM_SETTINGS_GET),
    setAddress: (raw: string) => ipcRenderer.invoke(IPC.GYM_ADDRESS_SET, raw),
    setToken: (raw: string) => ipcRenderer.invoke(IPC.GYM_TOKEN_SET, raw)
  },
  gymControl: {
    settings: () => ipcRenderer.invoke(IPC.GYM_CONTROL_SETTINGS_GET),
    setAddress: (raw: string) => ipcRenderer.invoke(IPC.GYM_CONTROL_ADDRESS_SET, raw),
    setToken: (raw: string) => ipcRenderer.invoke(IPC.GYM_CONTROL_TOKEN_SET, raw),
    run: (action: 'promote' | 'rollback', candidate?: string) => ipcRenderer.invoke(IPC.GYM_CONTROL_RUN, action, candidate),
    op: () => ipcRenderer.invoke(IPC.GYM_CONTROL_OP)
  },
  network: {
    get: () => ipcRenderer.invoke(IPC.NETWORK_GET),
    set: (on: boolean) => ipcRenderer.invoke(IPC.NETWORK_SET, on),
    restart: () => ipcRenderer.invoke(IPC.NETWORK_RESTART)
  },
  phoneJoin: (id?: string) => ipcRenderer.invoke(IPC.PHONE_JOIN, id),
  pairPin: {
    decide: (host: string) => ipcRenderer.invoke(IPC.PAIR_PIN, host)
  },
  ownerPromotion: {
    redeem: (code: string) => ipcRenderer.invoke(IPC.OWNER_PROMOTE, code)
  },
  mainModel: {
    get: () => ipcRenderer.invoke(IPC.MAIN_MODEL_GET),
    check: (provider: string, key: string, checkable: boolean) => ipcRenderer.invoke(IPC.MAIN_MODEL_CHECK, provider, key, checkable),
    signIn: () => ipcRenderer.invoke(IPC.MAIN_MODEL_SIGNIN),
    cancelSignIn: () => ipcRenderer.invoke(IPC.MAIN_MODEL_SIGNIN_CANCEL),
    save: (provider: string, version: string, useNewKey: boolean) => ipcRenderer.invoke(IPC.MAIN_MODEL_SAVE, provider, version, useNewKey),
    saveBackend: (name: string) => ipcRenderer.invoke(IPC.MAIN_MODEL_SAVE_BACKEND, name)
  },
  mcpOAuth: {
    prepare: (serverName: string, options?: import('@shared/connectors').McpOAuthPrepareOptions) =>
      ipcRenderer.invoke(IPC.MCP_OAUTH_PREPARE, serverName, options),
    confirm: (flowId: string) => ipcRenderer.invoke(IPC.MCP_OAUTH_CONFIRM, flowId),
    cancel: () => ipcRenderer.invoke(IPC.MCP_OAUTH_CANCEL)
  },
  model: {
    signIn: () => ipcRenderer.invoke(IPC.MODEL_SIGNIN),
    cancelSignIn: () => ipcRenderer.invoke(IPC.MODEL_SIGNIN_CANCEL),
    checkKey: (company: 'anthropic' | 'openai' | 'gemini', key: string) => ipcRenderer.invoke(IPC.MODEL_CHECK_KEY, company, key),
    detectLocal: (): Promise<{ options: import('@shared/model-setup').LocalDetectedOption[] }> => ipcRenderer.invoke(IPC.MODEL_DETECT_LOCAL),
    selectLocal: (choice: { provider: string; baseUrl: string; model: string }): Promise<{ ok: boolean }> =>
      ipcRenderer.invoke(IPC.MODEL_SELECT_LOCAL, choice),
    finish: () => ipcRenderer.invoke(IPC.MODEL_FINISH),
    onUpdate: (cb) => {
      const listener = (_e: Electron.IpcRendererEvent, v: import('@shared/model-setup').ModelSetupView): void => cb(v)
      ipcRenderer.on(IPC.MODEL_UPDATE, listener)
      return () => ipcRenderer.removeListener(IPC.MODEL_UPDATE, listener)
    }
  },
  legal: {
    open: (doc) => ipcRenderer.invoke(IPC.LEGAL_DOC_OPEN, doc)
  },
  systemTheme: {
    isDark: () => ipcRenderer.invoke(IPC.SYSTEM_THEME_GET),
    onChange: (cb: (isDark: boolean) => void) => {
      const listener = (_e: Electron.IpcRendererEvent, isDark: boolean): void => cb(isDark)
      ipcRenderer.on(IPC.SYSTEM_THEME_CHANGED, listener)
      return () => ipcRenderer.removeListener(IPC.SYSTEM_THEME_CHANGED, listener)
    }
  },
  omarchyTheme: {
    get: () => ipcRenderer.invoke(IPC.OMARCHY_THEME_GET),
    onChange: (cb) => {
      const listener = (_e: Electron.IpcRendererEvent, snapshot: import('@shared/omarchy-theme').OmarchyThemeSnapshot | null): void =>
        cb(snapshot)
      ipcRenderer.on(IPC.OMARCHY_THEME_CHANGED, listener)
      return () => ipcRenderer.removeListener(IPC.OMARCHY_THEME_CHANGED, listener)
    }
  }
}

if (process.contextIsolated) {
  contextBridge.exposeInMainWorld('beacon', api)
} else {
  // contextIsolation is always on (see main webPreferences); this branch is a safety net.
  ;(globalThis as unknown as { beacon: BeaconBridge }).beacon = api
}
