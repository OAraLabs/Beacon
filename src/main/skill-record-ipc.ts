import { dialog } from 'electron'
import { spawn, type ChildProcess } from 'node:child_process'
import { chmod, mkdir, readdir, stat, unlink, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { IPC } from '@shared/ipc'
import type { LassoBounds, LassoRect } from '@shared/lasso'
import {
  CACHEDIR_TAG_TEXT,
  NO_UPLOAD_TEXT,
  NOBACKUP_TEXT,
  SKILL_RECORD_MAX_AGE_MS,
  buildScreencaptureRegionArgs,
  formatIngestStatusMessage,
  idleSkillRecordState,
  skillRecordingFilename,
  validateVideoSource,
  type SkillRecordActionResult,
  type SkillRecordState
} from '@shared/skill-record'
import { handleFromShell } from './shell-windows'

export interface SkillRecordDeps {
  /** Submit a JSON write to the connected Prometheus daemon (/api/learning/video-ingest). */
  writeDaemon: (path: string, body: unknown) => Promise<unknown>
  /** Broadcast state updates to every open Beacon window. */
  broadcast: (channel: string, payload: unknown) => void
  /** Refresh tray menu / badge when recording starts or stops. */
  onStateChanged?: (state: SkillRecordState) => void
}

export interface SkillRecorder {
  getState: () => SkillRecordState
  isRecording: () => boolean
  startRegion: (displayBounds: LassoBounds, rect: LassoRect) => Promise<SkillRecordActionResult>
  stop: () => Promise<SkillRecordActionResult>
  cancel: () => Promise<SkillRecordActionResult>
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

export function registerSkillRecordHandlers(deps: SkillRecordDeps): SkillRecorder {
  let state: SkillRecordState = idleSkillRecordState()
  let child: ChildProcess | null = null
  let activeFilePath: string | null = null
  let stopping = false

  function emit(next: SkillRecordState): void {
    state = next
    deps.broadcast(IPC.SKILL_RECORD_CHANGED, next)
    deps.onStateChanged?.(next)
  }

  async function submitToPrometheus(source: string): Promise<SkillRecordActionResult> {
    emit({ status: 'submitting', source, detail: 'Sending recording to Prometheus…' })
    try {
      const resp = await deps.writeDaemon('/api/learning/video-ingest', { source })
      const msg = formatIngestStatusMessage(resp)
      emit({ status: 'queued', source, detail: msg })
      return { ok: true, state }
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : String(err)
      const detail = rawMsg.includes('503')
        ? 'Video ingestion is disabled or missing a vision model in Prometheus config (learning.video_ingest).'
        : rawMsg
      emit({ status: 'error', source, detail })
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

    try {
      const dir = await ensurePrivateRecordingsDir()
      void pruneOldRecordings(Date.now())
      const outPath = join(dir, skillRecordingFilename(Date.now()))
      const argv = buildScreencaptureRegionArgs(displayBounds, rect, outPath)
      const proc = spawn('/usr/sbin/screencapture', argv, { stdio: 'ignore' })
      child = proc
      activeFilePath = outPath
      stopping = false

      proc.on('error', (err) => {
        if (child !== proc) return
        child = null
        activeFilePath = null
        emit({ status: 'error', detail: `Could not start screen recording: ${err.message}` })
      })

      proc.on('exit', (code) => {
        if (child !== proc) return
        child = null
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
        detail: 'Recording selected area…'
      })
      return { ok: true, state }
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err)
      emit({ status: 'error', detail: error })
      return { ok: false, error, state }
    }
  }

  async function stop(): Promise<SkillRecordActionResult> {
    const proc = child
    const filePath = activeFilePath
    if (!proc || !filePath) {
      emit(idleSkillRecordState())
      return { ok: false, error: 'No active recording to stop.', state }
    }
    stopping = true
    child = null
    activeFilePath = null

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
      return { ok: false, error, state }
    }
    await chmod(filePath, 0o600).catch(() => undefined)
    return submitToPrometheus(filePath)
  }

  async function cancel(): Promise<SkillRecordActionResult> {
    const proc = child
    const filePath = activeFilePath
    stopping = true
    child = null
    activeFilePath = null
    if (proc) {
      try {
        proc.kill('SIGTERM')
      } catch {
        // ignore
      }
    }
    if (filePath) {
      await unlink(filePath).catch(() => undefined)
    }
    emit(idleSkillRecordState())
    return { ok: true, state }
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
    return submitToPrometheus(valid.source)
  }

  async function ingestUrl(rawUrl: unknown): Promise<SkillRecordActionResult> {
    const valid = validateVideoSource(rawUrl)
    if (!valid.ok || valid.kind !== 'url') {
      const error = valid.ok ? 'enter an http(s) video URL' : valid.error
      emit({ status: 'error', detail: error })
      return { ok: false, error, state }
    }
    return submitToPrometheus(valid.source)
  }

  handleFromShell(IPC.SKILL_RECORD_STATE, () => state)
  handleFromShell(IPC.SKILL_RECORD_STOP, async () => stop())
  handleFromShell(IPC.SKILL_RECORD_CANCEL, async () => cancel())
  handleFromShell(IPC.SKILL_RECORD_PICK_VIDEO, async () => pickVideo())
  handleFromShell(IPC.SKILL_RECORD_INGEST_URL, async (_e, url: unknown) => ingestUrl(url))

  return {
    getState: () => state,
    isRecording: () => child !== null && state.status === 'recording',
    startRegion,
    stop,
    cancel,
    dispose: () => {
      if (child) {
        stopping = true
        try {
          child.kill('SIGTERM')
        } catch {
          // ignore
        }
        child = null
      }
    }
  }
}
