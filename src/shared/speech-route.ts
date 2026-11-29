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
 * The voice-SETTINGS API (GET/PUT /api/speech/settings: current config + live options) comes in two shapes:
 * Prometheus PR 977's flat one (merged; PR 978 adds the RMS gate) and PR 970's nested one (closed, still read). parseVoiceSettings is the one
 * place that reads either. The engine choice (GET/PUT /api/speech/backends) is
 * Prometheus's speech-backends contract v1, and parseSpeechBackends is the one place that reads it. A daemon without
 * a route answers 404 and the panel says so plainly; a scoped device is told 403 and the panel says
 * only the owner can change voice.
 *
 * The legacy direct-bridge path stays behind a local flag (VOICE_ROUTE_KEY) until the old
 * oara-voice stack is retired. 'prometheus' is the default; 'bridge' is the opt-back.
 *
 * Pure: no DOM, no fetch, no Electron — the headless smoke walks every mapping here.
 */

import type { BridgeVoiceResponse } from './voice'
import { VOICE_SAMPLE_RATE } from './voice'
import { scrubWriteError } from './connectors'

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
  /** Which saved backend the next request uses, and whether that is a fallback (speech-backends contract v1). */
  backend?: string
  fallback?: boolean
}

export interface SpeechHealth {
  stt: SpeechHalfHealth
  tts: SpeechHalfHealth
}

function parseHalf(raw: unknown): SpeechHalfHealth {
  const m = (raw ?? {}) as Record<string, unknown>
  if (m.configured !== true) return { configured: false, state: 'unknown' }
  const state = m.state === 'ok' || m.state === 'down' ? m.state : 'unknown'
  return {
    configured: true,
    state,
    ...(state === 'down' && typeof m.reason === 'string' ? { reason: m.reason } : {}),
    ...(typeof m.backend === 'string' && m.backend ? { backend: m.backend.slice(0, 16) } : {}),
    ...(m.fallback === true ? { fallback: true } : {})
  }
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

// ── GET/PUT /api/speech/settings ─────────────────────────────────────────────────────────────

/**
 * What the Voice panel renders from GET /api/speech/settings (and from a PUT's answer, which is the same shape plus
 * `changed`). Two shapes are read, and this is the one place that knows either:
 *
 *   - **flat** (Prometheus PR 977, merged; docs/design/speech-route.md §11): `{version, current: {stt_model,
 *     tts_engine, voice, speed, silence_threshold}, options: {...}, fixed: [...]}`. Five fields; `fixed` names the
 *     ones the box will not change (the STT model, which its whisper server started with). Prometheus PR 978 adds a
 *     sixth, `silence_gate_rms` (number or null, options.silence_gate_rms {min, max}), shown only when `current` has it.
 *   - **nested** (Prometheus PR 970, closed as superseded by 977; docs/design/voice-settings.md): `{stt, tts, vad,
 *     silence_gate, box, options, pending, warnings}`. Still read, for a daemon built from that branch.
 *
 * Which fields this Prometheus takes is carried in `wire`: a control whose field is absent there is not drawn (the
 * panel says so in one line). The route is the OPERATOR's: a scoped device is told 403 `operator_only`, and a daemon
 * that predates it answers 404. null = the body is not this route's answer at all.
 *
 * The box's address and the key's env name may be in the answer; the panel shows neither, so neither is read here.
 */
/** The settings route; a read or write of it waits longer than other panels' (it asks the voice box first). */
export const SPEECH_SETTINGS_PATH = '/api/speech/settings'

/** The panel's controls, by what they mean rather than by either shape's field name. */
export type VoiceControl = 'sttModel' | 'ttsEngine' | 'voice' | 'speed' | 'sensitivity' | 'silenceGate'

/** The fields a PUT /api/speech/settings may carry, across both shapes. `box_address` is deliberately not among them:
 *  it is a restart change, and the panel never shows the box's address. */
export type VoiceSettingField = 'stt_model' | 'tts_engine' | 'voice' | 'speed' | 'silence_threshold' | 'vad_sensitivity' | 'silence_gate_rms'

export interface VoiceSettingsView {
  /** Which shape answered. */
  shape: 'flat' | 'nested'
  /** Either half is set up on the daemon. */
  configured: boolean
  sttModel: string | null
  /** cpu | gpu: which compose profile the active model runs in (nested only; a change to another tier is refused). */
  sttTier: string | null
  ttsEngine: string | null
  voice: string | null
  speed: number | null
  /** Silence sensitivity: the box's voice-activity threshold, which decides where speech ends in hands-free listening. */
  sensitivity: number | null
  /** The RMS silence gate (nested; flat from Prometheus PR 978). */
  silenceGateRms: number | null
  sttModels: { id: string; tier: string | null }[]
  ttsEngines: { id: string; available: boolean; reason: string | null }[]
  voices: string[]
  speedRange: NumRange | null
  sensitivityRange: NumRange | null
  gateRange: NumRange | null
  /** The PUT field for each control this Prometheus has. A control missing here is not on this Prometheus. */
  wire: Partial<Record<VoiceControl, VoiceSettingField>>
  /** Controls shown but not changeable (the flat shape's `fixed`). */
  fixed: VoiceControl[]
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

/** The flat shape's field → control. */
const FLAT_WIRE: Record<string, VoiceControl> = {
  stt_model: 'sttModel',
  tts_engine: 'ttsEngine',
  voice: 'voice',
  speed: 'speed',
  silence_threshold: 'sensitivity',
  silence_gate_rms: 'silenceGate' // Prometheus PR 978: the box's RMS gate in front of STT (32768 full scale; 0 = off)
}

function parseFlat(m: Record<string, unknown>): VoiceSettingsView {
  const cur = obj(m.current)
  const options = m.options && typeof m.options === 'object' ? obj(m.options) : null
  const wire: Partial<Record<VoiceControl, VoiceSettingField>> = {}
  // A field is on this Prometheus when the answer carries a value for it: the route always sends all five keys, with
  // null for one the box does not have, and that control is not drawn.
  // The RMS gate (PR 978) is the exception: it is drawn whenever `current` has the key, a null value included.
  for (const [field, control] of Object.entries(FLAT_WIRE)) {
    const present = field === 'silence_gate_rms' ? field in cur : cur[field] !== null && cur[field] !== undefined
    if (present) wire[control] = field as VoiceSettingField
  }
  const fixed = strList(m.fixed)
    .map((f) => FLAT_WIRE[f])
    .filter((c): c is VoiceControl => !!c)
  const o = options ?? {}
  return {
    shape: 'flat',
    configured: true, // the flat route answers 503 speech_unavailable when no box is set up, never an empty record
    sttModel: str(cur.stt_model),
    sttTier: null,
    ttsEngine: str(cur.tts_engine),
    voice: str(cur.voice),
    speed: num(cur.speed),
    sensitivity: num(cur.silence_threshold),
    silenceGateRms: num(cur.silence_gate_rms),
    sttModels: strList(o.stt_models).map((id) => ({ id, tier: null })),
    ttsEngines: strList(o.tts_engines).map((id) => ({ id, available: true, reason: null })),
    voices: strList(o.voices),
    speedRange: range(o.speed),
    sensitivityRange: range(o.silence_threshold),
    gateRange: range(o.silence_gate_rms),
    wire,
    fixed,
    discovery: options ? 'live' : 'unavailable',
    pending: false,
    warnings: warningList(m.warnings)
  }
}

function parseNested(m: Record<string, unknown>): VoiceSettingsView {
  const stt = obj(m.stt)
  const tts = obj(m.tts)
  const options = obj(m.options)
  const discovery = str(obj(m.box).discovery)
  return {
    shape: 'nested',
    configured: stt.configured === true || tts.configured === true,
    sttModel: str(stt.model),
    sttTier: str(stt.tier),
    ttsEngine: str(tts.engine),
    voice: str(tts.voice),
    speed: num(tts.speed),
    sensitivity: num(obj(m.vad).sensitivity),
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
    sensitivityRange: range(options.vad_sensitivity),
    gateRange: range(options.silence_gate_rms),
    wire: {
      sttModel: 'stt_model',
      ttsEngine: 'tts_engine',
      voice: 'voice',
      speed: 'speed',
      sensitivity: 'vad_sensitivity',
      silenceGate: 'silence_gate_rms'
    },
    fixed: [],
    discovery: discovery === 'live' || discovery === 'unavailable' ? discovery : null,
    pending: m.pending === true,
    warnings: warningList(m.warnings)
  }
}

export function parseVoiceSettings(raw: unknown): VoiceSettingsView | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const m = raw as Record<string, unknown>
  if (m.current && typeof m.current === 'object' && !Array.isArray(m.current)) return parseFlat(m)
  if ('stt' in m || 'tts' in m) return parseNested(m)
  return null
}

/** The PUT body for one changed control, in this Prometheus's own field name; null when it has no such field. Only that
 *  key is sent: a partial PUT must not rewrite what the panel never showed (and the route refuses any field it does
 *  not know). */
export function settingsPutBody(view: Pick<VoiceSettingsView, 'wire'>, control: VoiceControl, value: string | number): Record<string, string | number> | null {
  const field = view.wire[control]
  return field ? { [field]: value } : null
}

/** What reading the settings came to, for the panel's one line when there are no controls to draw.
 *  absent: no settings route on this Prometheus. owner_only: a device that is not the owner's. remote_box: the voice
 *  box is on another computer and this Prometheus only changes one on its own. unsupported: the box has no settings
 *  API. down: the box is not answering. */
export type VoiceSettingsReach = 'ok' | 'absent' | 'owner_only' | 'remote_box' | 'unsupported' | 'down' | 'not_configured' | 'error'

/** A failed GET/PUT's status (and, when there is one, the refusal's code and its `voice` reason) → what the panel says.
 *  A 503 names why in `voice` (speech/settings.py unavailable_body): `not_configured` is no box at all, not a down one. */
export function settingsReach(status: number | null, code: string | null = null, voice: string | null = null): VoiceSettingsReach {
  if (status === 404 || status === 405) return 'absent'
  if (status === 403) return code === 'remote_box' ? 'remote_box' : 'owner_only'
  if (status === 501) return 'unsupported'
  if (status === 503) return voice === 'not_configured' ? 'not_configured' : 'down'
  return 'error'
}

/** A 503's `voice` reason (unreachable, refused, not_configured, …), or null. */
export function unavailableReason(body: string): string | null {
  try {
    return str(obj(JSON.parse(body)).voice)
  } catch {
    return null
  }
}

/** The body a thrown daemon error carries: rest.ts writes `HTTP <status>: <METHOD> <path> — <body>`. */
export function errorBody(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err)
  const dash = msg.indexOf(' — ')
  return dash >= 0 ? msg.slice(dash + 3) : ''
}

/** A refusal's own words: the route answers `{"error": code, "detail": English}` (a 503 says it in `message`); the
 *  English is what a person reads, the code only when there is none. */
export function settingsRefusal(body: string): string | null {
  try {
    const m = obj(JSON.parse(body))
    return str(m.detail) ?? str(m.message) ?? str(m.error)
  } catch {
    return null
  }
}

/** A refusal's code (`remote_box`, `voice_pinned`, …), or null. */
export function refusalErrorCode(body: string): string | null {
  try {
    return str(obj(JSON.parse(body)).error)
  } catch {
    return null
  }
}

// ── GET/PUT /api/speech/backends, POST /api/speech/backends/{id}/test (contract v1) ──────────

/**
 * Which speech engines Prometheus uses for each half, in fallback order: the first that is not down is the one used.
 * Prometheus's speech-backends contract v1 (approved 2026-11-29; branch feat/speech-backends, not on main yet; fixture:
 * scripts/fixtures/speech-backends.json). All three routes are the owner's (403 operator_only); errors are
 * `{error, detail}` and the panel matches on `error`, with its own words for each code (backendErrorWords).
 *
 *   GET  /api/speech/backends               {version, presets, limits, stt: Half, tts: Half}
 *        Half = {source: saved|prometheus.yaml|piece|none, editable, backends: [Backend]}
 *        Backend = {id, preset, url, model, voice, allow_remote, where, key_set, state, reason?, active}
 *   PUT  /api/speech/backends               {half, backends: [Entry]}: the WHOLE list for one half, in order. An entry
 *                                           with an id keeps that backend (fields sent replace); one without is new
 *                                           (preset required); a saved id left out is removed with its key.
 *   POST /api/speech/backends/{id}/test     no body → {id, ok, state, message?, ms}
 *
 * THE KEY is write-once. An answer never carries it (nor its variable's name); only `key_set` is read. A PUT that sets
 * one (`api_key`) goes through main's own channel (IPC SPEECH_BACKENDS_PUT), which scrubs it from every answer, and
 * the generic daemon write refuses such a body (carriesKey). The URL IS readable back (the owner's call), and the
 * panel shows its host only unless the person asks to see the whole address (hostOnly).
 */
export const SPEECH_BACKENDS_PATH = '/api/speech/backends'

/** The test route for one backend. The id is the daemon's own (`stt1`, `config`, ...), checked before it is used. A
 *  read-only row (`config`, `piece`) is in both halves, so its test names the half (amendment 1: else 400 bad_half). */
export function backendTestPath(id: string, half?: SpeechHalf): string {
  const path = `${SPEECH_BACKENDS_PATH}/${encodeURIComponent(id)}/test`
  return READ_ONLY_IDS.has(id) && half ? `${path}?half=${half}` : path
}

/** Paths whose read or write asks the voice box (or a backend) before it answers, so they wait longer than other
 *  panels' 8 s. A backend test may take 15 s by the contract. */
export function isSlowSpeechPath(path: string): boolean {
  return path.startsWith(SPEECH_SETTINGS_PATH) || path.startsWith(SPEECH_BACKENDS_PATH)
}

export type SpeechHalf = 'stt' | 'tts'
export type BackendPresetId = 'oara_voice' | 'openai_compatible' | 'elevenlabs'
export type PresetRule = 'required' | 'optional' | 'fixed'

export interface BackendPreset {
  id: BackendPresetId
  halves: SpeechHalf[]
  url: PresetRule
  model: PresetRule
  voice: PresetRule
  key: PresetRule
  defaultUrl: string | null
  defaultModel: string | null
}

export type BackendWhere = 'this_computer' | 'mesh' | 'remote'

export interface SpeechBackend {
  id: string
  preset: string
  /** The address as saved (a server, no path). Shown as its host unless revealed. */
  url: string | null
  model: string | null
  voice: string | null
  allowRemote: boolean
  where: BackendWhere | null
  /** Whether a key is saved for it. Never the key. */
  keySet: boolean
  state: 'ok' | 'down' | 'unknown'
  reason: string | null
  /** The one the next request uses. */
  active: boolean
  /** A row the daemon reports but Beacon cannot change (`config`: prometheus.yaml; `piece`: an approved voice box). */
  readOnly: boolean
}

export type BackendSource = 'saved' | 'prometheus.yaml' | 'piece' | 'none'

export interface SpeechBackendHalf {
  source: BackendSource
  editable: boolean
  backends: SpeechBackend[]
}

export interface SpeechBackendsView {
  presets: BackendPreset[]
  perHalf: number
  stt: SpeechBackendHalf
  tts: SpeechBackendHalf
}

// Amendment 1: ids count up without a limit and are never reused (a changed address gets a new one).
const BACKEND_ID = /^(stt|tts)[1-9][0-9]{0,5}$|^config$|^piece$/
const READ_ONLY_IDS = new Set(['config', 'piece'])
const PRESET_IDS: readonly BackendPresetId[] = ['oara_voice', 'openai_compatible', 'elevenlabs']
const rule = (v: unknown): PresetRule => (v === 'required' || v === 'fixed' ? v : 'optional')

/** The daemon's preset table; a preset it does not list is not offered. */
function parsePresets(raw: unknown): BackendPreset[] {
  const m = obj(raw)
  const out: BackendPreset[] = []
  for (const id of PRESET_IDS) {
    if (!(id in m)) continue
    const p = obj(m[id])
    const halves = strList(p.halves).filter((h): h is SpeechHalf => h === 'stt' || h === 'tts')
    if (halves.length === 0) continue
    out.push({
      id,
      halves,
      url: rule(p.url),
      model: rule(p.model),
      voice: rule(p.voice),
      key: rule(p.key),
      defaultUrl: safeUrl(p.default_url),
      defaultModel: (() => { const d = str(p.default_model); return d && NAME.test(d) ? d : null })()
    })
  }
  return out
}

function parseBackend(raw: unknown): SpeechBackend | null {
  const m = obj(raw)
  const id = str(m.id)
  if (!id || !BACKEND_ID.test(id)) return null
  const state = m.state === 'ok' || m.state === 'down' ? m.state : 'unknown'
  const where = m.where === 'this_computer' || m.where === 'mesh' || m.where === 'remote' ? m.where : null
  // Deliberately NOT read: any key, api_key or key variable a route might send anyway.
  return {
    id,
    preset: str(m.preset)?.slice(0, 40) ?? 'unknown',
    url: safeUrl(m.url),
    model: str(m.model)?.slice(0, 64) ?? null,
    voice: str(m.voice)?.slice(0, 64) ?? null,
    allowRemote: m.allow_remote === true,
    where,
    keySet: m.key_set === true,
    state,
    reason: state === 'down' ? str(m.reason)?.slice(0, 40) ?? null : null,
    active: m.active === true,
    readOnly: READ_ONLY_IDS.has(id)
  }
}

/** An answer's URL, kept only when it is the plain `http(s)://host[:port]` with an empty, `/` or `/v1` path the
 *  contract promises: one carrying a login, a query, a fragment or any other path is dropped rather than drawn. */
function safeUrl(v: unknown): string | null {
  const s = str(v)
  if (!s || s.length > 512) return null
  try {
    const u = new URL(s)
    if ((u.protocol !== 'http:' && u.protocol !== 'https:') || u.username || u.password || u.search || u.hash) return null
    if (!['', '/', '/v1', '/v1/'].includes(u.pathname) || s.includes('?') || s.includes('#')) return null
    return s
  } catch {
    return null
  }
}

function parseBackendHalf(raw: unknown): SpeechBackendHalf {
  const m = obj(raw)
  const source: BackendSource = m.source === 'saved' || m.source === 'prometheus.yaml' || m.source === 'piece' ? m.source : 'none'
  const backends = (Array.isArray(m.backends) ? m.backends : []).map(parseBackend).filter((b): b is SpeechBackend => b !== null)
  return { source, editable: m.editable === true && source !== 'prometheus.yaml', backends }
}

export function parseSpeechBackends(raw: unknown): SpeechBackendsView | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const m = raw as Record<string, unknown>
  if (!(m.stt && typeof m.stt === 'object') || !(m.tts && typeof m.tts === 'object')) return null
  const per = num(obj(m.limits).backends_per_half)
  return {
    presets: parsePresets(m.presets),
    perHalf: per !== null && per >= 1 && per <= 9 ? Math.floor(per) : 4,
    stt: parseBackendHalf(m.stt),
    tts: parseBackendHalf(m.tts)
  }
}

/** The host of an address, which is what the panel shows by default (the whole address only when revealed). */
export function hostOnly(url: string | null): string | null {
  if (!url) return null
  try {
    const h = new URL(url).hostname
    return h || null
  } catch {
    return null
  }
}

export const PRESET_LABELS: Record<string, string> = {
  oara_voice: 'OAra Voice',
  openai_compatible: 'OpenAI-compatible',
  elevenlabs: 'ElevenLabs'
}

export function presetLabel(id: string): string {
  return PRESET_LABELS[id] ?? id
}

export const WHERE_LABELS: Record<BackendWhere, string> = {
  this_computer: 'on this computer',
  mesh: 'on your private network',
  remote: 'on the internet'
}

// ── the PUT: the whole list for one half ──────────────────────────────────────────────────────

/** One entry of a PUT. Kept: `{id}` (plus any field that changes). New: no id, `preset` required. */
export interface BackendEntry {
  id?: string
  preset?: string
  url?: string | null
  model?: string | null
  voice?: string | null
  allow_remote?: boolean
  api_key?: string
  clear_key?: true
}

/** The kept list as the daemon has it, by id only: the base every change is made on. Read-only rows are not sent. */
export function keptEntries(half: SpeechBackendHalf): BackendEntry[] {
  return half.backends.filter((b) => !b.readOnly).map((b) => ({ id: b.id }))
}

export function moveEntry(list: BackendEntry[], index: number, by: -1 | 1): BackendEntry[] {
  const to = index + by
  if (index < 0 || index >= list.length || to < 0 || to >= list.length) return list
  const out = [...list]
  ;[out[index], out[to]] = [out[to], out[index]]
  return out
}

export function removeEntry(list: BackendEntry[], id: string): BackendEntry[] {
  return list.filter((e) => e.id !== id)
}

export function backendsPutBody(half: SpeechHalf, backends: BackendEntry[]): { half: SpeechHalf; backends: BackendEntry[] } {
  return { half, backends }
}

/** What a new backend's form holds (the key is read from its field at send time, never kept). */
export interface NewBackendInput {
  preset: string
  url: string
  model: string
  voice: string
  allowRemote: boolean
  key: string
}

const NAME = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$/
// The contract's bad_key: a space, quote, backslash, $, backtick or control character.
const BAD_KEY = /[\s"'\\$`\u0000-\u001f\u007f]/

/** What is wrong with a key by itself (the contract's bad_key), in words; null when it may be sent. Trimmed first. */
export function keyProblem(key: string): string | null {
  const k = key.trim()
  if (!k) return 'type the key'
  if (k.length > 4096) return 'the key is too long'
  if (BAD_KEY.test(k)) return 'the key has a space, a quote, a backslash, $, ` or a control character in it'
  return null
}

/** Whether a key may go to this saved address over plain http (the contract's plaintext_key). No address is a yes
 *  only for a preset whose address is fixed (the daemon's own https one); an address Beacon dropped as unsafe is a no. */
export function keyMayGoTo(url: string | null, urlFixed = false): boolean {
  if (!url) return urlFixed
  try {
    const u = new URL(url)
    return u.protocol !== 'http:' || whereOf(u.hostname) !== 'remote'
  } catch {
    return false
  }
}

/** The address as sent: normalised the way it was checked (`127.1` is sent as `127.0.0.1`, a name in lower case), with
 *  a trailing slash after /v1 dropped (the contract takes an empty path, / or /v1). */
export function sendableUrl(typed: string): string {
  const t = typed.trim()
  try {
    const u = new URL(t)
    const path = u.pathname === '/v1' || u.pathname === '/v1/' ? '/v1' : ''
    return `${u.protocol}//${u.host}${path}`
  } catch {
    return t
  }
}

/** Where an address is, by the contract's own rule: localhost / 127.x / ::1 is this computer; the mesh VPN's
 *  carrier-grade range (first octet 100, second 64 to 127) is mesh; anything else, any other name included, remote. */
export function whereOf(hostname: string): BackendWhere {
  const h = hostname.replace(/^\[|\]$/g, '').toLowerCase()
  if (h === 'localhost' || h === '::1' || /^127\.\d+\.\d+\.\d+$/.test(h)) return 'this_computer'
  const m = /^(\d+)\.(\d+)\.\d+\.\d+$/.exec(h)
  if (m && Number(m[1]) === 100 && Number(m[2]) >= 64 && Number(m[2]) <= 127) return 'mesh'
  return 'remote'
}

/** The address a new backend will have: what was typed, else the preset's fixed or default one. */
export function effectiveUrl(preset: BackendPreset, typed: string): string | null {
  if (preset.url === 'fixed') return null
  return typed.trim() || preset.defaultUrl
}

/** What is wrong with a new backend before it is sent, in words (the same rules the daemon holds it to); null when
 *  it may be sent. `elevenlabs`'s address is fixed by the daemon, so its `remote` is known without one. */
export function newBackendProblem(preset: BackendPreset | undefined, half: SpeechHalf, input: NewBackendInput): string | null {
  if (!preset) return 'choose what kind of engine it is'
  if (!preset.halves.includes(half)) return `${presetLabel(preset.id)} can’t do ${half === 'stt' ? 'speech-to-text' : 'text-to-speech'}`
  const key = input.key.trim()
  let where: BackendWhere = preset.url === 'fixed' ? 'remote' : 'this_computer'
  let plainHttp = false
  if (preset.url !== 'fixed') {
    const typed = input.url.trim()
    if (preset.url === 'required' && !typed) return 'give the engine’s address'
    if (typed) {
      let u: URL
      try {
        u = new URL(typed)
      } catch {
        return 'the address is not a web address (it starts with http:// or https://)'
      }
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return 'the address must start with http:// or https://'
      if (u.username || u.password) return 'put the key in the key field, not in the address'
      if (u.search || u.hash || typed.includes('?') || typed.includes('#')) return 'the address can’t have a ? or # part'
      if (!['', '/', '/v1', '/v1/'].includes(u.pathname)) return 'the address is the server only: nothing after it but /v1'
      // (a trailing slash after /v1 is dropped when it is sent: sendableUrl)
      where = whereOf(u.hostname)
      plainHttp = u.protocol === 'http:'
    } else if (preset.defaultUrl) {
      where = whereOf(hostOnly(preset.defaultUrl) ?? '')
      plainHttp = preset.defaultUrl.startsWith('http:')
    }
  }
  if (preset.model === 'required' && !input.model.trim()) return 'name the model'
  if (input.model.trim() && !NAME.test(input.model.trim())) return 'the model name is letters, digits and _ . : - only (up to 64)'
  if (preset.voice === 'required' && !input.voice.trim()) return 'give the voice'
  if (input.voice.trim() && !NAME.test(input.voice.trim())) return 'the voice is letters, digits and _ . : - only (up to 64)'
  if (preset.key === 'required' && !key) return 'this engine needs a key'
  if (key) {
    const kp = keyProblem(key)
    if (kp) return kp
  }
  if (key && plainHttp && where === 'remote') return 'a key goes only to an https:// address, or over plain http to this computer or an IP address on your private network (a name needs https://)'
  if (where !== 'this_computer' && !input.allowRemote) return 'this engine is not on this computer: tick “Not on this computer” to allow it'
  return null
}

/** A new backend's PUT entry. Empty optional fields are left out (the server then uses its own default). */
export function newBackendEntry(preset: BackendPreset, input: NewBackendInput): BackendEntry {
  const e: BackendEntry = { preset: preset.id }
  if (preset.url !== 'fixed' && input.url.trim()) e.url = sendableUrl(input.url)
  if (input.model.trim()) e.model = input.model.trim()
  if (input.voice.trim()) e.voice = input.voice.trim()
  if (input.allowRemote) e.allow_remote = true
  if (input.key.trim()) e.api_key = input.key.trim()
  return e
}

/** The keys a body carries (trimmed), for scrubbing. */
export function keysIn(body: unknown): string[] {
  const list = (obj(body).backends as unknown[] | undefined) ?? []
  if (!Array.isArray(list)) return []
  return list.map((e) => obj(e).api_key).filter((k): k is string => typeof k === 'string' && !!k.trim()).map((k) => k.trim())
}

/** Whether a generic daemon write would carry a key: those go only through main's own channel (IPC
 *  SPEECH_BACKENDS_PUT), which scrubs and answers without it; ipc.ts refuses them elsewhere. Read from the BODY,
 *  whatever the path: an encoded or doubled-slash path may reach the same daemon handler. */
export function carriesKey(_path: string, body: unknown): boolean {
  if (!body || typeof body !== 'object') return false
  const list = (body as Record<string, unknown>).backends
  return Array.isArray(list) && list.some((e) => !!e && typeof e === 'object' && 'api_key' in (e as Record<string, unknown>))
}

// ── the test ──────────────────────────────────────────────────────────────────────────────────

export interface BackendTestResult {
  ok: boolean
  state: 'ok' | 'unreachable' | 'refused' | 'rejected' | 'failed'
  message: string | null
  ms: number | null
}

export function parseBackendTest(raw: unknown): BackendTestResult | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const m = raw as Record<string, unknown>
  if (typeof m.ok !== 'boolean') return null
  const s = m.state
  const state = s === 'ok' || s === 'unreachable' || s === 'refused' || s === 'rejected' || s === 'failed' ? s : m.ok ? 'ok' : 'failed'
  return { ok: m.ok, state, message: str(m.message)?.slice(0, 200) ?? null, ms: num(m.ms) }
}

/** A down backend's reason, in words. `not_allowed` (amendment 1): a hand edit left it breaking the address rules. */
export function downReasonWords(reason: string | null): string | null {
  switch (reason) {
    case 'unreachable':
      return 'not answering'
    case 'refused':
      return 'it refused its key'
    case 'not_allowed':
      return 'its saved address no longer passes the address rules (it was edited by hand); remove it and add it again'
    default:
      return null // an unknown reason is not drawn: only the daemon's codes are
  }
}

export function testStateWords(r: BackendTestResult): string {
  if (r.ok) return `Answered${r.ms !== null ? ` in ${Math.round(r.ms)} ms` : ''}`
  if (r.message) return r.message
  switch (r.state) {
    case 'unreachable':
      return 'Not answering'
    case 'refused':
      return 'It refused its key'
    case 'rejected':
      return 'It would not take the request (check the model or voice name)'
    default:
      return 'It answered with something that could not be used'
  }
}

// ── the refusals, in Beacon's own words (the contract: match on `error`) ──────────────────────

const BACKEND_ERRORS: Record<string, string> = {
  operator_only: 'Only the owner of this Prometheus can change its speech engines.',
  invalid_body: 'Prometheus could not read the change.',
  unknown_field: 'Prometheus did not recognise part of the change (it may need a newer Beacon).',
  bad_half: 'Prometheus did not recognise which half this is for.',
  bad_preset: 'Prometheus does not offer that kind of engine.',
  preset_not_for_half: 'That kind of engine can’t do this half.',
  unknown_backend: 'That engine is no longer saved (another device may have changed the list). The list has been read again.',
  duplicate_backend: 'The same engine is in the list twice.',
  too_many: 'There is room for at most four engines per half.',
  bad_url: 'The address must be http(s)://host[:port], with nothing after it but /v1.',
  url_credentials: 'The address can’t have a name and password in it; use the key field.',
  url_fixed: 'This engine’s address is fixed.',
  url_required: 'This engine needs an address.',
  model_required: 'This engine needs a model name.',
  voice_required: 'This engine needs a voice.',
  key_required: 'This engine needs a key.',
  bad_model: 'The model name is letters, digits and _ . : - only (up to 64).',
  bad_voice: 'The voice is letters, digits and _ . : - only (up to 64).',
  bad_key: 'Prometheus would not take that key (it is empty, too long, or has a space, quote or other odd character in it).',
  plaintext_key: 'A key goes only to an https:// address, unless the address is this computer or an IP address on your private network (a name needs https://).',
  config_changed: 'prometheus.yaml changed while this was being saved, so nothing was saved. The list has been read again; try once more.',
  remote_backend: 'This engine is not on this computer, and allowing that has to be ticked.',
  set_in_config: 'This half is set in prometheus.yaml on that computer; change it there.',
  preset_change: 'An engine’s kind can’t change; remove it and add a new one.',
  key_for_other_host: 'The address changed, so the key must be replaced or removed too.',
  no_config_file: 'Prometheus was started without a config file, so it has nowhere to save engines.',
  too_large: 'The change is too large.',
  save_failed: 'Prometheus could not save the change; nothing was changed.',
  test_running: 'A test of this engine is already running.'
}

/** A refusal's words: Beacon's own for a code it knows, else the daemon's `detail`, else the code. */
export function backendErrorWords(body: string): string | null {
  const code = refusalErrorCode(body)
  if (code && BACKEND_ERRORS[code]) return BACKEND_ERRORS[code]
  return settingsRefusal(body)
}

// ── keeping the key out of what comes back ────────────────────────────────────────────────────

/**
 * `text` with every copy of `key` taken out, for anything that went near it: the daemon's refusal is quoted back
 * (rest.ts keeps 200 characters of it, so an echo can be cut mid-key), and a server that repeats what it was sent
 * would otherwise put the key on screen. The forms covered are @shared/connectors scrubWriteError's: as sent,
 * JSON-escaped, URL-encoded, base64, and cut off at the end. A key too short to search for safely withholds the text
 * when it appears in it.
 */
export function scrubKey(text: string, key: string): string {
  const k = key.trim()
  if (!k) return text
  if (k.length < 8) return text.includes(k) ? 'the server’s answer was withheld because it may hold the key' : text
  return scrubWriteError(text, { stt: { custom: { key: k } } })
}

export function scrubKeys(text: string, keys: string[]): string {
  return keys.reduce((t, k) => scrubKey(t, k), text)
}

/** The engines view with every string run through scrubKeys: the daemon's text must not draw a key it was sent. */
export function scrubBackendsView(v: SpeechBackendsView | null, keys: string[]): SpeechBackendsView | null {
  if (!v || keys.length === 0) return v
  const s = (x: string | null): string | null => (x === null ? null : scrubKeys(x, keys))
  const one = (b: SpeechBackend): SpeechBackend => ({ ...b, url: s(b.url), model: s(b.model), voice: s(b.voice), reason: s(b.reason), preset: scrubKeys(b.preset, keys) })
  const half = (h: SpeechBackendHalf): SpeechBackendHalf => ({ ...h, backends: h.backends.map(one) })
  const presets = v.presets.map((p) => ({ ...p, defaultUrl: s(p.defaultUrl), defaultModel: s(p.defaultModel) }))
  return { ...v, presets, stt: half(v.stt), tts: half(v.tts) }
}

// ── GET /api/speech: which backend a half is on now ───────────────────────────────────────────

/** The additive `backend` / `fallback` fields of GET /api/speech, per half: which backend the next request uses, and
 *  whether that is not the first in its list. */
export function parseHalfBackend(raw: unknown): { backend: string | null; fallback: boolean } {
  const m = obj(raw)
  return { backend: str(m.backend), fallback: m.fallback === true }
}

/** The preview sentence. One sentence → one phrase → one WAV, which is all the preview plays. */
export const VOICE_PREVIEW_TEXT = 'This is how your Prometheus voice sounds.'