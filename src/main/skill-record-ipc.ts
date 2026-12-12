import { BrowserWindow, Notification, dialog, screen, shell } from 'electron'
import { spawn, type ChildProcess } from 'node:child_process'
import { unlinkSync } from 'node:fs'
import { chmod, lstat, mkdir, readFile, readdir, realpath, stat, unlink, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve as resolvePath } from 'node:path'
import { IPC } from '@shared/ipc'
import type { LassoBounds, LassoRect } from '@shared/lasso'
import {
  CACHEDIR_TAG_TEXT,
  NO_UPLOAD_TEXT,
  NOBACKUP_TEXT,
  RECORD_PILL_H,
  RECORD_PILL_W,
  SKILL_RECORD_MAX_AGE_MS,
  SKILL_RECORD_UPLOAD_MAX_BYTES,
  buildScreencaptureRegionArgs,
  extractSkillRecordSignal,
  formatIngestStatusMessage,
  idleSkillRecordState,
  placeRecordPillOutside,
  skillRecordingFilename,
  validateVideoSource,
  type SkillRecordActionResult,
  type SkillRecordState
} from '@shared/skill-record'
import { builtinSpellcheck } from '@shared/spellcheck'
import { debuggingAllowedHere } from './build-flavor'
import { adoptShellWindow, handleFromShell, loadShellPage, shellPreload } from './shell-windows'

export interface SkillRecordDeps {
  /** Submit a JSON write to the connected Prometheus daemon (/api/learning/video-ingest). */
  writeDaemon: (path: string, body: unknown) => Promise<unknown>
  /** Multipart upload a local video recording to a remote Prometheus daemon (/api/learning/video-ingest/upload). */
  uploadDaemonVideo?: (bytes: Uint8Array, filename: string, mimeType?: string) => Promise<unknown>
  /** True when the connected Prometheus daemon runs on this same machine (shares local filesystem). */
  isLocalDaemon?: () => boolean
  /** Read current Lasso recording preferences (mic narration & reveal-on-stop). */
  getRecordPrefs?: () => { recordMicAudio: boolean; revealRecordingOnStop: boolean }
  /** Fail-closed hosted-model guard before sending local screen recordings to Prometheus video-ingest. */
  checkVideoHostedGuard?: () => Promise<{ allowed: boolean; error?: string }>
  /** Pre-check whether Prometheus has learning.video_ingest.enabled before starting a screen recording. */
  checkVideoIngestEnabled?: () => Promise<{ enabled: boolean; error?: string }>
  /** Broadcast state updates to every open Beacon window. */
  broadcast: (channel: string, payload: unknown) => void
  /** Refresh tray menu / badge when recording starts or stops. */
  onStateChanged?: (state: SkillRecordState) => void
  /** Bring Beacon main window forward when clicking a "Recording queued" / "Draft ready" notification. */
  openMainWindow?: () => void
}

export interface SkillRecorder {
  getState: () => SkillRecordState
  isRecording: () => boolean
  startRegion: (displayBounds: LassoBounds, rect: LassoRect) => Promise<SkillRecordActionResult>
  stop: () => Promise<SkillRecordActionResult>
  cancel: () => Promise<SkillRecordActionResult>
  onDaemonSignal: (ev: { type?: string; payload?: unknown }) => void
  dispose: () => void
}

const RECORDINGS_ROOT = join(homedir(), '.prometheus', 'data', 'skill_recordings')

async function ensurePrivateRecordingsDir(): Promise<string> {
  await mkdir(RECORDINGS_ROOT, { recursive: true, mode: 0o700 })
  await chmod(RECORDINGS_ROOT, 0o700).catch(() => undefined)
  const markers: ReadonlyArray<readonly [string, string]> = [
    ['CACHEDIR.TAG', CACHEDIR_TAG_TEXT],
    ['.nobackup', NOBACKUP_TEXT],
    ['.no-upload', NO_UPLOAD_TEXT]
  ]
  for (const [name, content] of markers) {
    const p = join(RECORDINGS_ROOT, name)
    await writeFile(p, content, { mode: 0o600, flag: 'wx' }).catch(() => undefined)
  }
  return RECORDINGS_ROOT
}

async function pruneOldRecordings(nowMs: number): Promise<void> {
  try {
    const entries = await readdir(RECORDINGS_ROOT)
    for (const name of entries) {
      if (!name.endsWith('.mov')) continue
      const full = join(RECORDINGS_ROOT, name)
      const st = await stat(full).catch(() => null)
      if (st && nowMs - st.mtimeMs > SKILL_RECORD_MAX_AGE_MS) {
        await unlink(full).catch(() => undefined)
      }
    }
  } catch {
    // Best-effort cleanup only.
  }
}

/** Confine reveal requests strictly to a real .mov file directly inside RECORDINGS_ROOT (no subdirs/symlinks). */
function isConfinedRecordingPath(rawPath: string): string | null {
  const root = resolvePath(RECORDINGS_ROOT)
  const resolved = resolvePath(rawPath)
  if (dirname(resolved) !== root) return null
  if (!resolved.toLowerCase().endsWith('.mov')) return null
  return resolved
}

async function resolveConfinedRecordingPath(rawPath: string): Promise<string | null> {
  const lexical = isConfinedRecordingPath(rawPath)
  if (!lexical) return null
  const lst = await lstat(lexical).catch(() => null)
  if (!lst || lst.isSymbolicLink() || !lst.isFile()) return null
  const [realRoot, realCandidate] = await Promise.all([
    realpath(RECORDINGS_ROOT).catch(() => null),
    realpath(lexical).catch(() => null)
  ])
  if (!realRoot || !realCandidate) return null
  if (dirname(realCandidate) !== realRoot) return null
  if (!realCandidate.toLowerCase().endsWith('.mov')) return null
  return realCandidate
}

function showRecordNotice(title: string, body: string, onClick?: () => void): void {
  try {
    if (!Notification.isSupported()) return
    const n = new Notification({ title, body, silent: true })
    if (onClick) n.on('click', onClick)
    n.show()
  } catch {
    // Best-effort only.
  }
}

export function registerSkillRecordHandlers(deps: SkillRecordDeps): SkillRecorder {
  let state: SkillRecordState = idleSkillRecordState()
  let child: ChildProcess | null = null
  let activeFilePath: string | null = null
  let lastSavedFilePath: string | null = null
  let pillWindow: BrowserWindow | null = null
  let stopping = false

  function closePillWindow(): void {
    const win = pillWindow
    pillWindow = null
    if (win && !win.isDestroyed()) {
      win.destroy()
    }
  }

  function openPillWindow(displayBounds: LassoBounds, rect: LassoRect): void {
    closePillWindow()
    const display = screen.getDisplayNearestPoint({
      x: Math.round(displayBounds.x + rect.x + rect.width / 2),
      y: Math.round(displayBounds.y + rect.y + rect.height / 2)
    })
    const pos = placeRecordPillOutside(displayBounds, rect, RECORD_PILL_W, RECORD_PILL_H, display.workArea)
    const win = new BrowserWindow({
      x: pos.x,
      y: pos.y,
      width: RECORD_PILL_W,
      height: RECORD_PILL_H,
      show: false,
      frame: false,
      transparent: true,
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      focusable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      hasShadow: true,
      title: 'Beacon Recording',
      webPreferences: {
        devTools: debuggingAllowedHere(),
        preload: shellPreload(),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webSecurity: true,
        spellcheck: builtinSpellcheck(process.platform)
      }
    })
    pillWindow = win
    adoptShellWindow(win)
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    win.setAlwaysOnTop(true, 'floating')
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
    if (process.platform === 'darwin') {
      // Keep the floating Stop pill invisible to macOS ScreenCaptureKit even if dragged near the box.
      win.setContentProtection(true)
    }
    win.on('closed', () => {
      if (pillWindow === win) pillWindow = null
    })
    void loadShellPage(win, 'record-pill').then(() => {
      if (!win.isDestroyed()) win.showInactive()
    })
  }

  function emit(next: SkillRecordState): void {
    state = next
    deps.broadcast(IPC.SKILL_RECORD_CHANGED, next)
    deps.onStateChanged?.(next)
  }

  function mimeForVideoPath(filePath: string): string {
    const lower = filePath.toLowerCase()
    if (lower.endsWith('.mp4') || lower.endsWith('.m4v')) return 'video/mp4'
    if (lower.endsWith('.webm')) return 'video/webm'
    if (lower.endsWith('.mkv')) return 'video/x-matroska'
    return 'video/quicktime'
  }

  async function submitToPrometheus(
    source: string,
    opts?: { savedLocalFile?: string; isLocalFile?: boolean }
  ): Promise<SkillRecordActionResult> {
    const fileLabel = opts?.savedLocalFile ? basename(opts.savedLocalFile) : basename(source)

    // Hosted-model guard for local recordings / imported videos: never send screen pixels
    // to a hosted vision model unless "Send screen captures to hosted models" is explicitly enabled.
    if (opts?.isLocalFile === true && typeof deps.checkVideoHostedGuard === 'function') {
      const guard = await deps.checkVideoHostedGuard().catch(() => ({
        allowed: false,
        error: 'Could not verify whether Prometheus video-ingest uses a local or hosted vision model.'
      }))
      if (!guard.allowed) {
        const detail = opts.savedLocalFile
          ? `Saved locally. ${guard.error ?? 'Sending screen recordings to hosted models is disabled in Settings → Screen Lasso.'}`
          : guard.error ?? 'Sending screen recordings to hosted models is disabled in Settings → Screen Lasso.'
        emit({ status: 'error', source, detail })
        if (opts.savedLocalFile) {
          const localCopy = opts.savedLocalFile
          showRecordNotice('Recording saved locally (not sent)', `${fileLabel} · ${detail}`, () => {
            shell.showItemInFolder(localCopy)
          })
        }
        return { ok: false, error: detail, state }
      }
    }

    const isRemoteUpload =
      opts?.isLocalFile === true &&
      deps.isLocalDaemon?.() === false &&
      typeof deps.uploadDaemonVideo === 'function'

    // Enforce client-side upload size ceiling BEFORE reading the file into main-process RAM.
    if (isRemoteUpload) {
      const st = await stat(source).catch(() => null)
      if (!st || !st.isFile()) {
        const detail = 'Recording file is missing or unreadable.'
        emit({ status: 'error', source, detail })
        return { ok: false, error: detail, state }
      }
      if (st.size > SKILL_RECORD_UPLOAD_MAX_BYTES) {
        const sizeMb = (st.size / (1024 * 1024)).toFixed(1)
        const capMb = Math.round(SKILL_RECORD_UPLOAD_MAX_BYTES / (1024 * 1024))
        const detail = `Video file is too large to upload (${sizeMb} MiB; max ${capMb} MiB). Keep recordings shorter or import on the Prometheus host.`
        emit({ status: 'error', source, detail })
        if (opts?.savedLocalFile) {
          const localCopy = opts.savedLocalFile
          showRecordNotice('Recording saved locally (too large to upload)', `${fileLabel} · ${detail}`, () => {
            shell.showItemInFolder(localCopy)
          })
        }
        return { ok: false, error: detail, state }
      }
    }

    emit({
      status: 'submitting',
      source,
      detail: isRemoteUpload ? 'Uploading recording to remote Prometheus…' : 'Sending recording to Prometheus…'
    })
    try {
      const resp = isRemoteUpload
        ? await deps.uploadDaemonVideo!(await readFile(source), basename(source), mimeForVideoPath(source))
        : await deps.writeDaemon('/api/learning/video-ingest', { source })
      const msg = formatIngestStatusMessage(resp)
      emit({ status: 'queued', source, detail: msg })
      showRecordNotice('Skill recording saved & queued', `${fileLabel} · ${msg}`, () => deps.openMainWindow?.())
      return { ok: true, state }
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : String(err)
      const detail = rawMsg.includes('503')
        ? 'Saved locally, but Prometheus video ingestion is disabled or missing a vision model (learning.video_ingest).'
        : isRemoteUpload && rawMsg.includes('404')
          ? 'Saved locally, but the connected remote Prometheus does not yet expose /api/learning/video-ingest/upload.'
          : rawMsg
      emit({ status: 'error', source, detail })
      if (opts?.savedLocalFile) {
        const localCopy = opts.savedLocalFile
        showRecordNotice('Recording saved to folder', `${fileLabel} · ${detail}`, () => {
          shell.showItemInFolder(localCopy)
        })
      }
      return { ok: false, error: detail, state }
    }
  }

  async function startRegion(displayBounds: LassoBounds, rect: LassoRect): Promise<SkillRecordActionResult> {
    if (child || state.status === 'recording') {
      return { ok: false, error: 'A skill recording is already in progress.', state }
    }
    if (process.platform !== 'darwin') {
      const error = 'Region screen recording uses macOS screencapture. Use Import Video or the Chrome extension on this platform.'
      emit({ status: 'error', detail: error })
      return { ok: false, error, state }
    }

    if (typeof deps.checkVideoIngestEnabled === 'function') {
      const cap = await deps
        .checkVideoIngestEnabled()
        .catch((): { enabled: boolean; error?: string } => ({ enabled: true }))
      if (!cap.enabled) {
        const error =
          cap.error ??
          'Video-to-skill ingestion is disabled on Prometheus (learning.video_ingest.enabled: false). Enable it in prometheus.yaml and restart Prometheus before recording.'
        emit({ status: 'error', detail: error })
        showRecordNotice('Record Skill unavailable', error, () => deps.openMainWindow?.())
        return { ok: false, error, state }
      }
    }

    try {
      const dir = await ensurePrivateRecordingsDir()
      void pruneOldRecordings(Date.now())
      const outPath = join(dir, skillRecordingFilename(Date.now()))
      const withAudio = deps.getRecordPrefs?.().recordMicAudio === true
      const argv = buildScreencaptureRegionArgs(displayBounds, rect, outPath, { audio: withAudio })
      const proc = spawn('/usr/sbin/screencapture', argv, { stdio: 'ignore' })
      child = proc
      activeFilePath = outPath
      stopping = false

      proc.on('error', (err) => {
        if (child !== proc) return
        child = null
        activeFilePath = null
        closePillWindow()
        emit({ status: 'error', detail: `Could not start screen recording: ${err.message}` })
      })

      proc.on('exit', (code) => {
        if (child !== proc) return
        child = null
        closePillWindow()
        if (!stopping && code && code !== 0) {
          activeFilePath = null
          emit({
            status: 'error',
            detail: 'Screen recording stopped unexpectedly — check macOS Screen Recording permission for Beacon.'
          })
        }
      })

      emit({
        status: 'recording',
        startedAt: Date.now(),
        region: { ...rect },
        source: outPath,
        withAudio,
        detail: withAudio ? 'Recording selected area + mic narration…' : 'Recording selected area…'
      })
      openPillWindow(displayBounds, rect)
      return { ok: true, state }
    } catch (err) {
      closePillWindow()
      const error = err instanceof Error ? err.message : String(err)
      emit({ status: 'error', detail: error })
      return { ok: false, error, state }
    }
  }

  async function stop(): Promise<SkillRecordActionResult> {
    if (stopping) {
      return { ok: false, error: 'Recording is already stopping.', state }
    }
    const proc = child
    const filePath = activeFilePath
    closePillWindow()
    if (!proc || !filePath) {
      emit(idleSkillRecordState())
      return { ok: false, error: 'No active recording to stop.', state }
    }
    stopping = true
    child = null
    activeFilePath = null

    try {
      await new Promise<void>((resolve) => {
        let settled = false
        const done = (): void => {
          if (settled) return
          settled = true
          clearTimeout(killTimer)
          resolve()
        }
        proc.once('exit', done)
        const killTimer = setTimeout(() => {
          try {
            proc.kill('SIGTERM')
          } catch {
            // ignore
          }
          done()
        }, 4000)
        try {
          proc.kill('SIGINT')
        } catch {
          done()
        }
      })

      // Ensure the finalized recording file is strictly owner-readable (0600) and non-empty.
      const st = await stat(filePath).catch(() => null)
      if (!st || st.size === 0) {
        await unlink(filePath).catch(() => undefined)
        const error = 'Recording file was empty — verify macOS Screen Recording permission for Beacon.'
        emit({ status: 'error', detail: error })
        showRecordNotice('Screen recording failed', error)
        return { ok: false, error, state }
      }
      await chmod(filePath, 0o600).catch(() => undefined)
      lastSavedFilePath = filePath
      // Reveal the saved .mov artifact in Finder / file manager when enabled (default on).
      if (deps.getRecordPrefs?.().revealRecordingOnStop !== false) {
        shell.showItemInFolder(filePath)
      }
      return await submitToPrometheus(filePath, { savedLocalFile: filePath, isLocalFile: true })
    } finally {
      stopping = false
    }
  }

  async function cancel(): Promise<SkillRecordActionResult> {
    const proc = child
    const filePath = activeFilePath
    closePillWindow()
    stopping = true
    child = null
    activeFilePath = null
    try {
      if (proc) {
        await new Promise<void>((resolve) => {
          let settled = false
          const done = (): void => {
            if (settled) return
            settled = true
            clearTimeout(timer)
            resolve()
          }
          proc.once('exit', done)
          const timer = setTimeout(done, 1500)
          try {
            proc.kill('SIGTERM')
          } catch {
            done()
          }
        })
      }
      if (filePath) {
        await unlink(filePath).catch(() => undefined)
      }
      emit(idleSkillRecordState())
      return { ok: true, state }
    } finally {
      stopping = false
    }
  }

  async function pickVideo(): Promise<SkillRecordActionResult> {
    const { canceled, filePaths } = await dialog.showOpenDialog({
      title: 'Import Workflow Recording',
      properties: ['openFile'],
      filters: [{ name: 'Video Recordings', extensions: ['mov', 'mp4', 'mkv', 'webm', 'm4v'] }]
    })
    if (canceled || filePaths.length === 0) {
      return { ok: true, state }
    }
    const valid = validateVideoSource(filePaths[0])
    if (!valid.ok) {
      emit({ status: 'error', detail: valid.error })
      return { ok: false, error: valid.error, state }
    }
    return submitToPrometheus(valid.source, { isLocalFile: valid.kind === 'file' })
  }

  async function ingestUrl(rawUrl: unknown): Promise<SkillRecordActionResult> {
    const valid = validateVideoSource(rawUrl)
    if (!valid.ok || valid.kind !== 'url') {
      const error = valid.ok ? 'enter an http(s) video URL' : valid.error
      emit({ status: 'error', detail: error })
      return { ok: false, error, state }
    }
    return submitToPrometheus(valid.source, { isLocalFile: false })
  }

  async function openFolder(): Promise<{ ok: boolean; error?: string }> {
    try {
      const dir = await ensurePrivateRecordingsDir()
      const err = await shell.openPath(dir)
      return err ? { ok: false, error: err } : { ok: true }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  }

  async function revealRecording(rawPath?: unknown): Promise<{ ok: boolean; error?: string }> {
    const candidate = typeof rawPath === 'string' && rawPath.trim() ? rawPath.trim() : lastSavedFilePath
    if (!candidate) return openFolder()
    if (!isConfinedRecordingPath(candidate)) {
      return { ok: false, error: 'path is outside local skill recordings folder' }
    }
    const realTarget = await resolveConfinedRecordingPath(candidate)
    if (!realTarget) {
      // Distinguish symlink/outside-root refusal vs missing file (openFolder fallback).
      const lst = await lstat(candidate).catch(() => null)
      if (lst?.isSymbolicLink()) return { ok: false, error: 'path is outside local skill recordings folder' }
      return openFolder()
    }
    shell.showItemInFolder(realTarget)
    return { ok: true }
  }

  handleFromShell(IPC.SKILL_RECORD_STATE, () => state)
  handleFromShell(IPC.SKILL_RECORD_STOP, async () => stop())
  handleFromShell(IPC.SKILL_RECORD_CANCEL, async () => cancel())
  handleFromShell(IPC.SKILL_RECORD_PICK_VIDEO, async () => pickVideo())
  handleFromShell(IPC.SKILL_RECORD_INGEST_URL, async (_e, url: unknown) => ingestUrl(url))
  handleFromShell(IPC.SKILL_RECORD_OPEN_FOLDER, async () => openFolder())
  handleFromShell(IPC.SKILL_RECORD_REVEAL, async (_e, filePath?: unknown) => revealRecording(filePath))

  function onDaemonSignal(ev: { type?: string; payload?: unknown }): void {
    const sig = extractSkillRecordSignal(ev)
    if (!sig) return
    if (sig.kind === 'skill_draft_created') {
      const title = sig.title || 'New recorded skill'
      emit({
        ...state,
        status: 'queued',
        draftId: sig.draftId,
        draftTitle: title,
        detail: `Skill draft ready: ${title} — review & accept in Skills.`
      })
      showRecordNotice('Skill draft ready', `${title} — click to review & install in Beacon → Skills`, () =>
        deps.openMainWindow?.()
      )
    } else if (sig.kind === 'video_ingest_failed') {
      const detail = sig.detail || 'Video ingestion did not produce a skill draft.'
      emit({
        ...state,
        status: 'error',
        detail: `Video-to-skill failed: ${detail}`
      })
      showRecordNotice('Video-to-skill did not finish', detail, () => deps.openMainWindow?.())
    }
  }

  return {
    getState: () => state,
    isRecording: () => child !== null && state.status === 'recording',
    startRegion,
    stop,
    cancel,
    onDaemonSignal,
    dispose: () => {
      closePillWindow()
      const pendingFile = activeFilePath
      activeFilePath = null
      if (child) {
        stopping = true
        try {
          child.kill('SIGTERM')
        } catch {
          // ignore
        }
        child = null
      }
      if (pendingFile) {
        try {
          unlinkSync(pendingFile)
        } catch {
          // best-effort cleanup of unfinalized recording on app quit
        }
      }
    }
  }
}
