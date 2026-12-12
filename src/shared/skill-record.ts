// Skill Recording — pure headless model shared by main (skill-record-ipc), LassoOverlay,
// TrayHud, SkillsPanel, and skill-record-smoke. Zero Electron imports.

import type { LassoBounds, LassoRect } from './lasso'

export const SKILL_RECORD_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000
/** Client-side cap matching Prometheus /api/learning/video-ingest/upload (150 MiB). */
export const SKILL_RECORD_UPLOAD_MAX_BYTES = 150 * 1024 * 1024
export const RECORD_PILL_W = 312
export const RECORD_PILL_H = 44
export const SKILL_RECORD_COUNTDOWN_START = 3
export const SKILL_RECORD_COUNTDOWN_STEP_MS = 750
export const CACHEDIR_TAG_TEXT =
  'Signature: 8a477f597d28d172789f06886806bc55\n# Local Beacon skill recordings excluded from unencrypted backups.\n'
export const NOBACKUP_TEXT = 'excluded from backups by Beacon skill-recording policy\n'
export const NO_UPLOAD_TEXT = 'on_prem_only=true\nnever_upload=true\n'

export const ALLOWED_VIDEO_EXTENSIONS = new Set(['.mov', '.mp4', '.mkv', '.webm', '.m4v'])

export type SkillRecordStatus = 'idle' | 'recording' | 'submitting' | 'queued' | 'error'

export interface SkillRecordState {
  status: SkillRecordStatus
  startedAt?: number
  region?: LassoRect
  detail?: string
  source?: string
  withAudio?: boolean
  draftId?: string
  draftTitle?: string
}

export type SkillRecordActionResult =
  | { ok: true; state: SkillRecordState }
  | { ok: false; error: string; state: SkillRecordState }

export function idleSkillRecordState(): SkillRecordState {
  return { status: 'idle' }
}

/** Build exact argv for macOS `/usr/sbin/screencapture` (never through a shell). */
export function buildScreencaptureRegionArgs(
  displayBounds: LassoBounds,
  selection: LassoRect,
  outPath: string,
  opts?: { audio?: boolean }
): string[] {
  const x = Math.round(displayBounds.x + selection.x)
  const y = Math.round(displayBounds.y + selection.y)
  const w = Math.max(16, Math.round(selection.width))
  const h = Math.max(16, Math.round(selection.height))
  return opts?.audio ? ['-v', '-g', '-x', '-R', `${x},${y},${w},${h}`, outPath] : ['-v', '-x', '-R', `${x},${y},${w},${h}`, outPath]
}

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]'])

/** True when Beacon's connected Prometheus API runs on this same machine (shares local disk). */
export function isLoopbackApiBase(apiBase: string): boolean {
  try {
    const u = new URL(apiBase)
    return LOOPBACK_HOSTS.has(u.hostname.toLowerCase())
  } catch {
    return false
  }
}

export interface SkillRecordDaemonSignal {
  kind: 'skill_draft_created' | 'video_ingest_failed'
  title?: string
  detail?: string
  draftId?: string
  source?: string
}

/** Decode Prometheus WS frames (direct or wrapped in sentinel_signal) for video-ingest completion. */
export function extractSkillRecordSignal(ev: { type?: string; payload?: unknown }): SkillRecordDaemonSignal | null {
  if (!ev || typeof ev !== 'object') return null
  let kind = typeof ev.type === 'string' ? ev.type : ''
  let payload = ev.payload && typeof ev.payload === 'object' ? (ev.payload as Record<string, unknown>) : null
  if (kind === 'sentinel_signal' && payload && typeof payload.kind === 'string') {
    kind = payload.kind
    payload = payload.payload && typeof payload.payload === 'object' ? (payload.payload as Record<string, unknown>) : payload
  }
  if (kind !== 'skill_draft_created' && kind !== 'video_ingest_failed') return null
  const rawDetail =
    typeof payload?.detail === 'string' && payload.detail.trim()
      ? payload.detail.trim()
      : typeof payload?.error === 'string' && payload.error.trim()
        ? payload.error.trim()
        : typeof payload?.summary === 'string' && payload.summary.trim()
          ? payload.summary.trim()
          : undefined
  return {
    kind,
    title: typeof payload?.title === 'string' ? payload.title.trim() : undefined,
    detail: rawDetail,
    draftId: typeof payload?.draft_id === 'string' ? payload.draft_id.trim() : undefined,
    source: typeof payload?.source === 'string' ? payload.source.trim() : undefined
  }
}

export function skillRecordingFilename(epochMs: number): string {
  const d = new Date(epochMs)
  const p = (n: number): string => String(n).padStart(2, '0')
  return `skill-recording-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}.mov`
}

export function formatRecordElapsed(startedAt: number, now: number): string {
  const sec = Math.max(0, Math.floor((now - startedAt) / 1000))
  const m = Math.floor(sec / 60)
  const s = sec % 60
  return `${m}:${String(s).padStart(2, '0')}`
}

export type VideoSourceValidation =
  | { ok: true; kind: 'url' | 'file'; source: string }
  | { ok: false; error: string }

/** Validate a user-supplied video URL or local video file path for /api/learning/video-ingest. */
export function validateVideoSource(raw: unknown): VideoSourceValidation {
  if (typeof raw !== 'string') return { ok: false, error: 'enter a video URL or choose a local video file' }
  const trimmed = raw.trim()
  if (!trimmed || trimmed.length > 2048 || /[\r\n\0]/.test(trimmed)) {
    return { ok: false, error: 'invalid video source' }
  }
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)) {
    if (!/^https?:\/\//i.test(trimmed)) {
      return { ok: false, error: 'only http(s) video URLs are supported' }
    }
    try {
      const u = new URL(trimmed)
      if (!u.hostname) return { ok: false, error: 'URL must include a hostname' }
      return { ok: true, kind: 'url', source: trimmed }
    } catch {
      return { ok: false, error: 'invalid http(s) URL' }
    }
  }
  const lower = trimmed.toLowerCase()
  const dot = lower.lastIndexOf('.')
  const ext = dot >= 0 ? lower.slice(dot) : ''
  if (!ALLOWED_VIDEO_EXTENSIONS.has(ext)) {
    return { ok: false, error: 'supported video formats: .mov, .mp4, .mkv, .webm, .m4v' }
  }
  return { ok: true, kind: 'file', source: trimmed }
}

/** Human-readable status sentence after POST /api/learning/video-ingest returns 202/200. */
export function formatIngestStatusMessage(resp: unknown): string {
  if (resp && typeof resp === 'object') {
    const obj = resp as Record<string, unknown>
    if (typeof obj.note === 'string' && obj.note.trim()) return obj.note.trim()
    if (typeof obj.message === 'string' && obj.message.trim()) return obj.message.trim()
  }
  return 'Sent to Prometheus — your skill draft will appear below once vision digest finishes.'
}

export interface VideoIngestCapabilityCheck {
  enabled: boolean
  error?: string
}

/**
 * Evaluate whether the connected Prometheus daemon has video-to-skill ingestion enabled
 * BEFORE starting a screen recording, so a user never records a workflow clip only to hit
 * HTTP 503 after clicking Stop.
 *
 * Reads `status.capabilities.video_ingest` (Prometheus >=0.10.1) first and falls back to
 * `config.learning.video_ingest.enabled` (Prometheus 0.10.0). Returns `{ enabled: true }`
 * when neither payload gives a definite boolean so an unreachable/older probe never blocks
 * local capture.
 */
export function evaluateVideoIngestCapability(
  statusPayload: unknown,
  configPayload?: unknown
): VideoIngestCapabilityCheck {
  const disabledMsg =
    'Video-to-skill ingestion is disabled on Prometheus (learning.video_ingest.enabled: false). Enable it in prometheus.yaml and restart Prometheus before recording.'
  if (statusPayload && typeof statusPayload === 'object') {
    const caps = (statusPayload as { capabilities?: unknown }).capabilities
    if (caps && typeof caps === 'object') {
      const vi = (caps as { video_ingest?: unknown }).video_ingest
      if (typeof vi === 'boolean') {
        return vi ? { enabled: true } : { enabled: false, error: disabledMsg }
      }
    }
  }
  if (configPayload && typeof configPayload === 'object') {
    const learning = (configPayload as { learning?: unknown }).learning
    if (learning && typeof learning === 'object') {
      const viCfg = (learning as { video_ingest?: unknown }).video_ingest
      if (viCfg && typeof viCfg === 'object') {
        const enabled = (viCfg as { enabled?: unknown }).enabled
        if (typeof enabled === 'boolean') {
          return enabled ? { enabled: true } : { enabled: false, error: disabledMsg }
        }
      }
      // `learning` section present without `video_ingest.enabled: true` → ships disabled.
      return { enabled: false, error: disabledMsg }
    }
  }
  return { enabled: true }
}

/**
 * Place the floating live Recording Pill strictly OUTSIDE the recorded region (below → above →
 * right → left → clamped top-center fallback) so the Stop control never blocks or pollutes the
 * recorded area.
 */
export function placeRecordPillOutside(
  displayBounds: LassoBounds,
  selection: LassoRect,
  pillW: number,
  pillH: number,
  workArea: LassoBounds,
  margin = 12
): { x: number; y: number } {
  const absLeft = displayBounds.x + selection.x
  const absTop = displayBounds.y + selection.y
  const absRight = absLeft + selection.width
  const absBottom = absTop + selection.height

  const minX = workArea.x + margin
  const maxX = Math.max(minX, workArea.x + workArea.width - pillW - margin)
  const minY = workArea.y + margin
  const maxY = Math.max(minY, workArea.y + workArea.height - pillH - margin)
  const clampX = (v: number): number => Math.round(Math.max(minX, Math.min(maxX, v)))
  const clampY = (v: number): number => Math.round(Math.max(minY, Math.min(maxY, v)))

  const centeredX = clampX(absLeft + selection.width / 2 - pillW / 2)
  const centeredY = clampY(absTop + selection.height / 2 - pillH / 2)

  // 1. Below selection
  const belowY = absBottom + margin
  if (belowY + pillH <= workArea.y + workArea.height - margin) {
    return { x: centeredX, y: Math.round(belowY) }
  }
  // 2. Above selection
  const aboveY = absTop - pillH - margin
  if (aboveY >= minY) {
    return { x: centeredX, y: Math.round(aboveY) }
  }
  // 3. Right of selection
  const rightX = absRight + margin
  if (rightX + pillW <= workArea.x + workArea.width - margin) {
    return { x: Math.round(rightX), y: centeredY }
  }
  // 4. Left of selection
  const leftX = absLeft - pillW - margin
  if (leftX >= minX) {
    return { x: Math.round(leftX), y: centeredY }
  }
  // 5. Fullscreen fallback: top-center of workArea
  return { x: clampX(workArea.x + (workArea.width - pillW) / 2), y: Math.round(minY) }
}
