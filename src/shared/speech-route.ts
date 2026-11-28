/**
 * The Prometheus speech route — Beacon's pure wire core (feat/voice-speech-route).
 *
 * Voice moves OFF the direct oara bridge (:8015 /bridge/*) and ONTO Prometheus's speech route
 * (Prometheus docs/design/speech-route.md): the daemon owns the voice box; no client talks to the
 * plugin directly. The merged routes this module speaks:
 *
 *   GET  /api/speech                     per-half health (stt / tts), limits, audio mime
 *   POST /api/speech/transcribe          audio bytes in (Content-Type names the type), {text} out
 *   GET  /api/sessions/{id}/speech       a reply as NDJSON: start / reply / phrase / discard /
 *                                        keepalive / done{reason}
 *   POST /api/speech/speak               any text as the same stream (the voice preview uses it)
 *
 * The voice-SETTINGS API (GET/PUT /api/speech/settings: current config + live options) is Prometheus PR 970's
 * contract (not merged there yet). A daemon without it answers 404 and the panel says so plainly; a
 * scoped device is told 403 and the panel says only the owner can change voice. parseVoiceSettings
 * is the one place that reads it.
 *
 * The legacy direct-bridge path stays behind a local flag (VOICE_ROUTE_KEY) until the old
 * oara-voice stack is retired. 'prometheus' is the default; 'bridge' is the opt-back.
 *
 * Pure: no DOM, no fetch, no Electron — the headless smoke walks every mapping here.
 */

import type { BridgeVoiceResponse } from './voice'
import { VOICE_SAMPLE_RATE } from './voice'

// ── the route flag ──────────────────────────────────────────────────────────────────────────

/** Local settings-KV key (main's cache repo; the renderer reads/writes it via settings.get/set). */
export const VOICE_ROUTE_KEY = 'voice:route'

export type VoiceRoute = 'prometheus' | 'bridge'

/** Anything but the explicit legacy word is the speech route — a stale or garbage value must not
 *  silently resurrect the path this flag exists to retire. */
export function parseVoiceRoute(raw: string | null | undefined): VoiceRoute {
  return raw === 'bridge' ? 'bridge' : 'prometheus'
}

// ── pcm16 → WAV (the transcribe route wants a container; the bridge wanted raw pcm16) ─────────

/** Wrap little-endian pcm16 mono bytes in a canonical 44-byte RIFF/WAVE header. The speech route's
 *  media guard checks the bytes' own signature against the declared audio/wav — raw pcm16 has no
 *  signature and would be refused, so the wrap is load-bearing, not cosmetic. */
export function wrapPcm16Wav(pcm: Uint8Array, sampleRate: number = VOICE_SAMPLE_RATE): Uint8Array {
  const out = new Uint8Array(44 + pcm.length)
  const v = new DataView(out.buffer)
  const ascii = (off: number, s: string): void => {
    for (let i = 0; i < s.length; i++) out[off + i] = s.charCodeAt(i)
  }
  ascii(0, 'RIFF')
  v.setUint32(4, 36 + pcm.length, true)
  ascii(8, 'WAVE')
  ascii(12, 'fmt ')
  v.setUint32(16, 16, true) // fmt chunk size (PCM)
  v.setUint16(20, 1, true) // audio format: PCM
  v.setUint16(22, 1, true) // channels: mono
  v.setUint32(24, sampleRate, true)
  v.setUint32(28, sampleRate * 2, true) // byte rate: rate × channels × bytes/sample
  v.setUint16(32, 2, true) // block align
  v.setUint16(34, 16, true) // bits per sample
  ascii(36, 'data')
  v.setUint32(40, pcm.length, true)
  out.set(pcm, 44)
  return out
}

// ── the speech stream's lines (NDJSON, one object per line) ─────────────────────────────────

export type SpeechLine =
  | { type: 'start'; version?: number; mime?: string }
  | { type: 'reply'; message_id: string }
  | { type: 'phrase'; index: number; start: number; end: number; text: string; audio: string }
  | { type: 'discard'; keep_chars: number }
  | { type: 'keepalive' }
  | { type: 'done'; reason: string; truncated?: boolean; voice?: string; message?: string; resume_at?: number }

export function parseSpeechLine(line: string): SpeechLine | null {
  let o: unknown
  try {
    o = JSON.parse(line)
  } catch {
    return null
  }
  if (!o || typeof o !== 'object') return null
  const m = o as Record<string, unknown>
  switch (m.type) {
    case 'start':
      return { type: 'start', version: typeof m.version === 'number' ? m.version : undefined, mime: typeof m.mime === 'string' ? m.mime : undefined }
    case 'reply':
      return typeof m.message_id === 'string' ? { type: 'reply', message_id: m.message_id } : null
    case 'phrase':
      if (typeof m.index !== 'number' || typeof m.audio !== 'string') return null
      return {
        type: 'phrase',
        index: m.index,
        start: typeof m.start === 'number' ? m.start : 0,
        end: typeof m.end === 'number' ? m.end : 0,
        text: typeof m.text === 'string' ? m.text : '',
        audio: m.audio
      }
    case 'discard':
      return typeof m.keep_chars === 'number' ? { type: 'discard', keep_chars: m.keep_chars } : null
    case 'keepalive':
      return { type: 'keepalive' }
    case 'done':
      return {
        type: 'done',
        reason: typeof m.reason === 'string' ? m.reason : 'ended',
        truncated: m.truncated === true ? true : undefined,
        voice: typeof m.voice === 'string' ? m.voice : undefined,
        message: typeof m.message === 'string' ? m.message : undefined,
        resume_at: typeof m.resume_at === 'number' ? m.resume_at : undefined
      }
    default:
      return null
  }
}

/** Feed raw text chunks; get back every complete line. Same split-at-arbitrary-boundaries rule as
 *  the bridge's NdjsonBuffer, but line-agnostic: the speech route's lines are parsed separately. */
export class SpeechLineBuffer {
  private buf = ''

  push(chunk: string): { lines: string[]; malformed: string[] } {
    this.buf += chunk
    const lines: string[] = []
    let nl = this.buf.indexOf('\n')
    while (nl >= 0) {
      const line = this.buf.slice(0, nl).trim()
      this.buf = this.buf.slice(nl + 1)
      if (line) lines.push(line)
      nl = this.buf.indexOf('\n')
    }
    return { lines, malformed: [] }
  }

  flush(): { lines: string[]; malformed: string[] } {
    const rest = this.buf.trim()
    this.buf = ''
    return rest ? { lines: [rest], malformed: [] } : { lines: [], malformed: [] }
  }
}

// ── done{reason} → the turn envelope the renderer already maps ──────────────────────────────

/**
 * The speech route ends a stream with `done{reason}`; the renderer's one mapper (parseVoiceOutcome)
 * speaks the bridge envelope's statuses. This is the single translation between them.
 *
 * `spokeAny` matters: a voice box that fails MID-reply leaves phrases already played — that is a
 * complete turn with an audio_error (the renderer says "Speech stopped early — …"), not a failed
 * turn that pretends nothing was heard. A failure with nothing spoken is an error, and the daemon's
 * own sentence rides in audio_error so the notice can carry it.
 */
export function speechDoneToEnvelope(
  done: Extract<SpeechLine, { type: 'done' }>,
  opts: { transcript: string; full: string; spokeAny: boolean }
): BridgeVoiceResponse {
  const base = { transcript: opts.transcript, speak: opts.full, full: opts.full, audio_base64: null }
  switch (done.reason) {
    case 'complete':
      return {
        ...base,
        status: 'complete',
        audio_error: done.truncated ? 'the reply was cut at the spoken cap — the rest is in the chat' : null
      }
    case 'timeout':
      return { ...base, status: 'timeout', audio_error: null }
    case 'unavailable':
      return opts.spokeAny
        ? { ...base, status: 'complete', audio_error: done.message ?? 'the voice box stopped answering mid-reply' }
        : { ...base, status: 'error', audio_error: done.message ?? 'the voice box is not answering' }
    case 'no_reply':
      return { ...base, status: 'error', audio_error: 'the reply finished before it could be spoken — read it in the chat' }
    default:
      // interrupted / failed / ended / replaced / revoked: the turn's own ending, said plainly.
      return { ...base, status: 'error', audio_error: `speech ended (${done.reason})` }
  }
}

// ── GET /api/speech: per-component health ───────────────────────────────────────────────────

export interface SpeechHalfHealth {
  configured: boolean
  /** ok | down | unknown (configured, not yet checked). Absent when not configured. */
  state: 'ok' | 'down' | 'unknown'
  /** Why it is down: unreachable | refused. Only present when down. */
  reason?: string
}

export interface SpeechHealth {
  stt: SpeechHalfHealth
  tts: SpeechHalfHealth
}

function parseHalf(raw: unknown): SpeechHalfHealth {
  const m = (raw ?? {}) as Record<string, unknown>
  if (m.configured !== true) return { configured: false, state: 'unknown' }
  const state = m.state === 'ok' || m.state === 'down' ? m.state : 'unknown'
  return { configured: true, state, ...(state === 'down' && typeof m.reason === 'string' ? { reason: m.reason } : {}) }
}

/** Defensive read of GET /api/speech. null when the body is not the route's answer at all. */
export function parseSpeechHealth(raw: unknown): SpeechHealth | null {
  if (!raw || typeof raw !== 'object') return null
  const m = raw as Record<string, unknown>
  if (!m.stt && !m.tts) return null
  return { stt: parseHalf(m.stt), tts: parseHalf(m.tts) }
}

/** One line per component for the panel. The daemon never names the box's address or key; neither
 *  does this — the reason words are the route's own (unreachable / refused). */
export function halfHealthLabel(h: SpeechHalfHealth): string {
  if (!h.configured) return 'not set up'
  if (h.state === 'ok') return 'healthy'
  if (h.state === 'down') return h.reason === 'refused' ? 'down — the voice box refused its key' : 'down — not answering'
  return 'configured — not checked yet'
}

// ── GET/PUT /api/speech/settings (Prometheus PR 970, docs/design/voice-settings.md) ──────────

/**
 * What the Voice panel renders from GET /api/speech/settings (and from a PUT's answer, which is the same shape plus
 * `changed`). The route is the OPERATOR's: a scoped device is told 403 `operator_only` on reading too, and a daemon
 * that predates it answers 404. Options are what the voice box itself reported (`discovery: "live"`); when it could
 * not be asked (`"unavailable"`) `options` is null and the panel offers fixed steps the daemon's own range checks
 * still guard. null = the body is not this route's answer at all.
 *
 * The box's address (`box.address`) and the key's env name are in the answer for the operator; the panel shows
 * neither, so neither is read here.
 */
/** The settings route; a read or write of it waits longer than other panels' (it asks the voice box first). */
export const SPEECH_SETTINGS_PATH = '/api/speech/settings'

export interface VoiceSettingsView {
  /** Either half is set up on the daemon. */
  configured: boolean
  sttModel: string | null
  /** cpu | gpu: which compose profile the active model runs in (a change to another tier is refused, 409 tier_change). */
  sttTier: string | null
  ttsEngine: string | null
  voice: string | null
  speed: number | null
  vadSensitivity: number | null
  silenceGateRms: number | null
  sttModels: { id: string; tier: string | null }[]
  ttsEngines: { id: string; available: boolean; reason: string | null }[]
  voices: string[]
  speedRange: NumRange | null
  vadRange: NumRange | null
  gateRange: NumRange | null
  /** live: the box answered the settings reads; unavailable: it did not (older box, or down). */
  discovery: 'live' | 'unavailable' | null
  /** A saved change waits for a daemon restart (only the box's address does). */
  pending: boolean
  warnings: string[]
}

export interface NumRange { min: number; max: number }

/** Steps the panel offers when the box gave no range (discovery unavailable). The daemon range-checks every PUT. */
export const SPEED_PRESETS = [0.75, 1, 1.25, 1.5]
export const VAD_PRESETS = [0.3, 0.5, 0.7]
export const GATE_PRESETS = [0, 16, 32, 64, 128]

const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null)
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})
const strList = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && !!x) : [])

/** The route's warnings are `{code, message}`; a bare string is taken too. The message is what a person reads. */
function warningList(v: unknown): string[] {
  if (!Array.isArray(v)) return []
  return v.map((w) => (typeof w === 'string' ? w : str(obj(w).message) ?? str(obj(w).code))).filter((x): x is string => !!x)
}

function range(v: unknown): NumRange | null {
  const m = obj(v)
  const min = num(m.min)
  const max = num(m.max)
  return min !== null && max !== null && max >= min ? { min, max } : null
}

/** A range's steps of `step`, inclusive, rounded to 2 decimals and at most 41 of them; null → `presets`. The current
 *  value is always among them, so the dropdown can show it even when it is off the grid. */
export function rangeSteps(r: NumRange | null, step: number, presets: number[], current: number | null): number[] {
  const out: number[] = []
  if (r) for (let x = r.min; x <= r.max + 1e-9 && out.length < 41; x += step) out.push(Math.round(x * 100) / 100)
  const steps = out.length > 0 ? out : [...presets]
  if (current !== null && !steps.includes(current)) steps.push(current)
  return steps.sort((a, b) => a - b)
}

export function parseVoiceSettings(raw: unknown): VoiceSettingsView | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const m = raw as Record<string, unknown>
  if (!('stt' in m) && !('tts' in m)) return null
  const stt = obj(m.stt)
  const tts = obj(m.tts)
  const options = obj(m.options)
  const discovery = str(obj(m.box).discovery)
  return {
    configured: stt.configured === true || tts.configured === true,
    sttModel: str(stt.model),
    sttTier: str(stt.tier),
    ttsEngine: str(tts.engine),
    voice: str(tts.voice),
    speed: num(tts.speed),
    vadSensitivity: num(obj(m.vad).sensitivity),
    silenceGateRms: num(obj(m.silence_gate).threshold_rms),
    sttModels: (Array.isArray(options.stt_models) ? options.stt_models : [])
      .map((x) => obj(x))
      .filter((x) => str(x.id) !== null)
      .map((x) => ({ id: str(x.id)!, tier: str(x.tier) })),
    ttsEngines: (Array.isArray(options.tts_engines) ? options.tts_engines : [])
      .map((x) => obj(x))
      .filter((x) => str(x.id) !== null)
      .map((x) => ({ id: str(x.id)!, available: x.available !== false, reason: str(x.reason) })),
    voices: strList(options.voices),
    speedRange: range(options.speed),
    vadRange: range(options.vad_sensitivity),
    gateRange: range(options.silence_gate_rms),
    discovery: discovery === 'live' || discovery === 'unavailable' ? discovery : null,
    pending: m.pending === true,
    warnings: warningList(m.warnings)
  }
}

/** The fields the panel changes, as PUT /api/speech/settings names them. `box_address` is deliberately not among
 *  them: it is a restart change, and the panel never shows the box's address. */
export type VoiceSettingField = 'stt_model' | 'tts_engine' | 'voice' | 'speed' | 'vad_sensitivity' | 'silence_gate_rms'

/** The PUT body for one changed field. Only that key is sent: a partial PUT must not rewrite what the panel never
 *  showed (and the route refuses any field it does not know). */
export function settingsPutBody(field: VoiceSettingField, value: string | number): Record<string, string | number> {
  return { [field]: value }
}

/** What reading the settings came to, for the panel's one line when there are no controls to draw. */
export type VoiceSettingsReach = 'ok' | 'absent' | 'owner_only' | 'error'

/** A failed GET/PUT's status → what the panel says. 404/405: this Prometheus has no settings route yet. 403: only
 *  the owner may read or change voice settings. */
export function settingsReach(status: number | null): VoiceSettingsReach {
  if (status === 404 || status === 405) return 'absent'
  if (status === 403) return 'owner_only'
  return 'error'
}

/** A refusal's own words: the route answers `{"error": code, "detail": English}`; the detail is what a person reads. */
export function settingsRefusal(body: string): string | null {
  try {
    const m = obj(JSON.parse(body))
    return str(m.detail) ?? str(m.error)
  } catch {
    return null
  }
}

/** The preview sentence. One sentence → one phrase → one WAV, which is all the preview plays. */
export const VOICE_PREVIEW_TEXT = 'This is how your Prometheus voice sounds.'