// Skill Recording — pure headless model shared by main (skill-record-ipc), LassoOverlay,
// TrayHud, SkillsPanel, and skill-record-smoke. Zero Electron imports.

import type { LassoBounds, LassoRect } from './lasso'

export const SKILL_RECORD_MAX_AGE_MS = 24 * 60 * 60 * 1000
export const RECORD_PILL_W = 296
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
}

export type SkillRecordActionResult =
  | { ok: true; state: SkillRecordState }
  | { ok: false; error: string; state: SkillRecordState }

export function idleSkillRecordState(): SkillRecordState {
  return { status: 'idle' }
}

/** Build exact argv for macOS `/usr/sbin/screencapture` (never through a shell). */
export function buildScreencaptureRegionArgs(displayBounds: LassoBounds, selection: LassoRect, outPath: string): string[] {
  const x = Math.round(displayBounds.x + selection.x)
  const y = Math.round(displayBounds.y + selection.y)
  const w = Math.max(16, Math.round(selection.width))
  const h = Math.max(16, Math.round(selection.height))
  return ['-v', '-x', '-R', `${x},${y},${w},${h}`, outPath]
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
