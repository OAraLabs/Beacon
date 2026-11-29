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
 * place that reads either. The engine choice (GET/PUT /api/speech/backends) is PROVISIONAL: no
 * Prometheus serves it yet, and parseSpeechBackends is the one place that reads it. A daemon without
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

// ── GET/PUT /api/speech/backends (PROVISIONAL: no Prometheus serves it yet) ───────────────────

/**
 * The speech engines Prometheus can use for each half: presets it knows, plus engines the owner added ("custom":
 * an address, a model and a key). No Prometheus serves this route yet and no design note describes it, so this
 * contract is Beacon's proposal, kept here and nowhere else (fixture: scripts/fixtures/speech-backends.json):
 *
 *   GET  /api/speech/backends        → {version, stt: Half, tts: Half}
 *        Half = {current: id, can_add_custom: bool, engines: [{id, label, kind: preset|custom, model?, key_set?,
 *                state?: ok|down|unknown, reason?}]}
 *   PUT  /api/speech/backends        → one half per call: {stt: {id}} selects an engine;
 *                                      {stt: {custom: {label, url, model, key?}}} adds one and selects it.
 *                                      Answers the same record.
 *   POST /api/speech/backends/test   → {half, id} → {ok, state?, detail?}
 *
 * The rules the panel holds the route to, whatever its final shape: an engine's address and key never come back
 * (a custom engine is shown by its label and model; `key_set` says only whether a key is kept), and the key is
 * sent once, on the add, by main (IPC SPEECH_BACKEND_ADD), never through the generic daemon write.
 *
 * 404/405 on the GET: this Prometheus has no engine choice yet, and the panel says so in one line.
 */
export const SPEECH_BACKENDS_PATH = '/api/speech/backends'
export const SPEECH_BACKENDS_TEST_PATH = '/api/speech/backends/test'

/** Paths whose read or write asks the voice box before it answers, so they wait longer than other panels' 8 s. */
export function isSlowSpeechPath(path: string): boolean {
  return path.startsWith(SPEECH_SETTINGS_PATH) || path.startsWith(SPEECH_BACKENDS_PATH)
}

export type SpeechHalf = 'stt' | 'tts'

export interface SpeechEngine {
  id: string
  label: string
  kind: 'preset' | 'custom'
  model: string | null
  /** Whether a key is kept for it. Never the key. */
  keySet: boolean
  state: 'ok' | 'down' | 'unknown'
  reason: string | null
}

export interface SpeechBackendHalf {
  current: string | null
  canAddCustom: boolean
  engines: SpeechEngine[]
}

export interface SpeechBackendsView {
  stt: SpeechBackendHalf
  tts: SpeechBackendHalf
}

const ENGINE_ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$/

function parseEngine(raw: unknown): SpeechEngine | null {
  const m = obj(raw)
  const id = str(m.id)
  if (!id || !ENGINE_ID.test(id)) return null
  const state = m.state === 'ok' || m.state === 'down' ? m.state : 'unknown'
  // Deliberately NOT read: url, address, key, api_key, key_env. A route that sends them anyway gets them dropped here.
  return {
    id,
    label: (str(m.label) ?? id).slice(0, 80),
    kind: m.kind === 'custom' ? 'custom' : 'preset',
    model: str(m.model)?.slice(0, 128) ?? null,
    keySet: m.key_set === true,
    state,
    reason: state === 'down' ? str(m.reason)?.slice(0, 200) ?? null : null
  }
}

function parseBackendHalf(raw: unknown): SpeechBackendHalf {
  const m = obj(raw)
  const engines = (Array.isArray(m.engines) ? m.engines : []).map(parseEngine).filter((e): e is SpeechEngine => e !== null)
  const current = str(m.current)
  return { current, canAddCustom: m.can_add_custom === true, engines }
}

export function parseSpeechBackends(raw: unknown): SpeechBackendsView | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const m = raw as Record<string, unknown>
  if (!(m.stt && typeof m.stt === 'object') && !(m.tts && typeof m.tts === 'object')) return null
  return { stt: parseBackendHalf(m.stt), tts: parseBackendHalf(m.tts) }
}

export function backendSelectBody(half: SpeechHalf, id: string): Record<string, { id: string }> {
  return { [half]: { id } }
}

export interface CustomEngineInput {
  label: string
  url: string
  model: string
  /** Optional: a local server may need none. */
  key: string
}

/** What is wrong with a custom engine before it is sent, in words; null when it may be sent. */
export function customEngineProblem(input: CustomEngineInput): string | null {
  const url = input.url.trim()
  let u: URL
  try {
    u = new URL(url)
  } catch {
    return 'the address is not a web address (it starts with http:// or https://)'
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return 'the address must start with http:// or https://'
  // A name and password, a query or a fragment in the address could put a secret in a field that is not treated as one.
  if (u.username || u.password) return 'put the key in the key field, not in the address'
  if (u.search || u.hash || url.includes('?') || url.includes('#')) return 'the address can’t have a ? or # part — put a key in the key field'
  // A key sent in the clear to another computer can be read on the way.
  if (u.protocol === 'http:' && input.key.trim() && !isLoopbackHost(u.hostname)) return 'a key goes only to an https:// address (or to this computer)'
  if (url.length > 512) return 'the address is too long'
  if (!input.model.trim()) return 'name the model'
  if (input.model.trim().length > 128) return 'the model name is too long'
  if (input.label.trim().length > 64) return 'the name is too long'
  if (input.key.trim().length > 4096) return 'the key is too long'
  if (/[\r\n]/.test(input.key.trim())) return 'the key has a line break in it'
  return null
}

export function backendCustomBody(half: SpeechHalf, input: CustomEngineInput): Record<string, { custom: Record<string, string> }> {
  const custom: Record<string, string> = { url: input.url.trim(), model: input.model.trim() }
  if (input.label.trim()) custom.label = input.label.trim()
  // Trimmed: a pasted key often carries a space, and the scrub looks for the key as it was sent.
  if (input.key.trim()) custom.key = input.key.trim()
  return { [half]: { custom } }
}

function isLoopbackHost(host: string): boolean {
  const h = host.replace(/^\[|\]$/g, '').toLowerCase()
  return h === 'localhost' || h === '::1' || /^127\./.test(h)
}

/** POST /api/speech/backends/test's answer. */
export interface EngineTestResult {
  ok: boolean
  state: 'ok' | 'down' | 'unknown'
  detail: string | null
}

export function parseEngineTest(raw: unknown): EngineTestResult | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const m = raw as Record<string, unknown>
  if (typeof m.ok !== 'boolean') return null
  const state = m.state === 'ok' || m.state === 'down' ? m.state : m.ok ? 'ok' : 'down'
  return { ok: m.ok, state, detail: str(m.detail)?.slice(0, 200) ?? null }
}

/**
 * `text` with every copy of the custom engine's `key` taken out, for anything that went near it: the daemon's refusal
 * is quoted back to the panel (rest.ts keeps 200 characters of it, so an echo can be cut mid-key), and a server that
 * repeats what it was sent would otherwise put the key on screen. The forms covered are @shared/connectors
 * scrubWriteError's: as sent, JSON-escaped, URL-encoded, base64, and cut off at the end. A key too short to search
 * for safely withholds the text altogether when it appears in it.
 */
export function scrubKey(text: string, key: string): string {
  const k = key.trim()
  if (!k) return text
  if (k.length < 8) return text.includes(k) ? 'the server’s answer was withheld because it may hold the key' : text
  return scrubWriteError(text, { stt: { custom: { key: k } } })
}

/** The engines view with every string run through scrubKey: an engine's label, model or down reason is the daemon's
 *  free text, and one that names the key ("401 for key sk-…") must not draw it. */
export function scrubBackendsView(v: SpeechBackendsView | null, key: string): SpeechBackendsView | null {
  if (!v || !key.trim()) return v
  const engine = (e: SpeechEngine): SpeechEngine => ({
    ...e,
    label: scrubKey(e.label, key),
    model: e.model === null ? null : scrubKey(e.model, key),
    reason: e.reason === null ? null : scrubKey(e.reason, key)
  })
  const half = (h: SpeechBackendHalf): SpeechBackendHalf => ({ ...h, engines: h.engines.map(engine) })
  return { stt: half(v.stt), tts: half(v.tts) }
}

/** Whether a generic daemon write would carry a custom engine (and so a key): those go only through main's own
 *  channel (IPC SPEECH_BACKEND_ADD), which scrubs and answers without the key; ipc.ts refuses them elsewhere. */
export function carriesCustomEngine(_path: string, body: unknown): boolean {
  // Whatever the path: an encoded or doubled-slash path may reach the same daemon handler, so the BODY decides.
  if (!body || typeof body !== 'object') return false
  return ['stt', 'tts'].some((h) => {
    const half = (body as Record<string, unknown>)[h]
    return !!half && typeof half === 'object' && 'custom' in (half as Record<string, unknown>)
  })
}

/** The preview sentence. One sentence → one phrase → one WAV, which is all the preview plays. */
export const VOICE_PREVIEW_TEXT = 'This is how your Prometheus voice sounds.'