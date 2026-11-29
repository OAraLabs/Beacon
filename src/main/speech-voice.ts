/**
 * Voice through Prometheus — main half of the speech-route path (feat/voice-speech-route).
 *
 * The renderer's contract is UNCHANGED: it hands main pcm16 base64 and receives the same
 * VoiceStreamEvent lines (transcript / segment / done) and the same BridgeVoiceResponse envelope
 * it has always mapped. What changes is where the bytes go: instead of the oara bridge's
 * /bridge/voice/stream (:8015, its own bearer), main drives Prometheus's speech route with the
 * daemon connection's bearer:
 *
 *   1. pcm16 → WAV (the route's media guard wants a signed container; raw pcm16 has no signature)
 *   2. POST /api/speech/transcribe            → the transcript (emitted at once, so the overlay
 *                                               shows the words while the agent is still thinking)
 *   3. GET  /api/sessions/voice:beacon/speech → open the reply stream FIRST (the design's race-free
 *      POST /api/chat/send                     order: the daemon holds a running reply from its
 *                                               first word, so nothing is lost), then send the
 *                                               transcript as the person's message — the same path
 *                                               a typed message takes, through the cache/outbox.
 *   4. phrase lines → segment events (play as they arrive); done{reason} → the bridge envelope
 *      via speechDoneToEnvelope, the ONE translation between the two contracts.
 *
 * The legacy direct-bridge handlers in ./voice stay untouched behind the flag (VOICE_ROUTE_KEY);
 * this module is only reached when the flag says 'prometheus'.
 *
 * PROCESS SPLIT, same law as ./voice: the mic is the renderer's; the daemon bearer is main's and
 * never crosses IPC. The VAD socket (hands-free) is NOT here — detecting speech stays on the
 * device side per the speech-route design, so hands-free keeps its existing listener and only the
 * TURN it produces moves to this path.
 */

import type { IpcMainInvokeEvent } from 'electron'
import { IPC } from '@shared/ipc'
import { VOICE_SESSION_ID, type BridgeVoiceResponse } from '@shared/voice'
import type { VoiceStreamEvent } from '@shared/voice-stream'
import type { BridgeTranscribeResponse } from '@shared/dictation'
import {
  SpeechLineBuffer,
  parseSpeechLine,
  speechDoneToEnvelope,
  wrapPcm16Wav,
  VOICE_PREVIEW_TEXT,
  SPEECH_BACKENDS_PATH,
  backendErrorWords,
  errorBody,
  keysIn,
  parseSpeechBackends,
  refusalErrorCode,
  scrubBackendsView,
  scrubKeys,
  type BackendEntry,
  type SpeechBackendsView,
  type SpeechHalf,
  type SpeechLine
} from '@shared/speech-route'
import { httpStatusFromError } from '@shared/daemon-api'
import type { ConnectionManager } from './connection'
import type { CacheService } from './cache/service'

/** One turn's whole life: STT, the agent's answer, TTS. The bridge's cap was 600 s; the reply
 *  stream's own idle timeout is 600 s. 620 covers both without hanging the UI path forever. */
const TURN_TIMEOUT_MS = 620_000
/** A preview is one sentence; a minute is generous and still bounded. */
const PREVIEW_TIMEOUT_MS = 60_000

export interface SpeechVoiceDeps {
  getConnection: () => ConnectionManager | null
  getCache: () => CacheService | null
}

function pcm16Bytes(audioBase64: string): Uint8Array {
  const bin = Buffer.from(audioBase64, 'base64')
  return new Uint8Array(bin.buffer, bin.byteOffset, bin.byteLength)
}

function connected(deps: SpeechVoiceDeps): ConnectionManager {
  const conn = deps.getConnection()
  if (!conn) throw new Error('voice unavailable: not connected to Prometheus — check Connection Settings')
  return conn
}

/** The named refusal for the pre-microphone check on this path: GET /api/speech through the
 *  daemon connection. The daemon's answer proves the route is there; a down voice half is NOT a
 *  refusal here (the route says so per request, and dictation may still work when TTS is down). */
export async function checkSpeechRoute(conn: ConnectionManager): Promise<void> {
  await conn.getDaemon('/api/speech')
}

/** STT only — the dictation sibling. No session, no turn: the route takes audio and returns text,
 *  and nothing is sent anywhere (the design's own guarantee, now structural). */
export async function speechDictate(deps: SpeechVoiceDeps, audioBase64: string): Promise<BridgeTranscribeResponse> {
  const conn = connected(deps)
  const wav = wrapPcm16Wav(pcm16Bytes(audioBase64))
  let text: string
  try {
    ;({ text } = await conn.speechTranscribe(wav))
  } catch (err) {
    throw new Error(`dictation: ${err instanceof Error ? err.message : String(err)}`)
  }
  // The route's empty transcript is "", not an error — the same visible state the bridge's
  // no_speech mapped to, so parseDictationOutcome needs no second path.
  return text.trim() ? { status: 'ok', text } : { status: 'no_speech' }
}

/** Read a speech stream to its done line, forwarding phrases to the renderer as segments.
 *  Returns the done line and whether any phrase was spoken. `onLine` sees every parsed line
 *  (the turn path uses it to learn the reply's message_id; the preview ignores it). */
async function drainSpeechStream(
  res: Response,
  emit: (ev: VoiceStreamEvent) => void,
  onLine?: (line: SpeechLine) => void
): Promise<{ done: Extract<SpeechLine, { type: 'done' }>; spokeAny: boolean; full: string }> {
  const reader = res.body!.getReader()
  const decoder = new TextDecoder()
  const buf = new SpeechLineBuffer()
  let done: Extract<SpeechLine, { type: 'done' }> | null = null
  let spokeAny = false
  const parts: string[] = []
  const handle = (lines: string[]): void => {
    for (const raw of lines) {
      const line = parseSpeechLine(raw)
      if (!line) {
        console.warn('[speech-route] malformed line ignored:', raw.slice(0, 120))
        continue
      }
      onLine?.(line)
      if (line.type === 'phrase') {
        spokeAny = true
        parts.push(line.text)
        emit({ type: 'segment', seq: line.index, text: line.text, audio_base64: line.audio })
      } else if (line.type === 'done') {
        done = line
      }
      // start / reply / discard / keepalive carry nothing the renderer plays.
    }
  }
  for (;;) {
    const { value, done: eof } = await reader.read()
    if (eof) break
    handle(buf.push(decoder.decode(value, { stream: true })).lines)
    if (done) break // the done line is last by contract; stop reading at once
  }
  if (!done) {
    handle(buf.push(decoder.decode()).lines) // the decoder's own tail (a split multibyte char)
    handle(buf.flush().lines)
  }
  if (!done) throw new Error('voice: the speech stream ended without a done line — the turn’s outcome is unknown')
  return { done, spokeAny, full: parts.join(' ') }
}

/** One spoken turn over the speech route. Same event/envelope contract as the bridge's streaming
 *  turn, so the renderer's speakTurn is unchanged. */
export async function speechTurnStream(
  deps: SpeechVoiceDeps,
  e: IpcMainInvokeEvent,
  audioBase64: string
): Promise<BridgeVoiceResponse> {
  const conn = connected(deps)
  const emit = (ev: VoiceStreamEvent): void => {
    if (!e.sender.isDestroyed()) e.sender.send(IPC.VOICE_STREAM_EVENT, ev)
  }
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TURN_TIMEOUT_MS)
  try {
    // 1–2. STT. A failure here is the turn's failure, named with the daemon's own words.
    const wav = wrapPcm16Wav(pcm16Bytes(audioBase64))
    let transcript: string
    try {
      ;({ text: transcript } = await conn.speechTranscribe(wav))
    } catch (err) {
      throw new Error(`voice: ${err instanceof Error ? err.message : String(err)}`)
    }
    if (!transcript.trim()) {
      const done: BridgeVoiceResponse = { status: 'no_speech', audio_base64: null }
      emit({ type: 'done', status: 'no_speech' })
      return done
    }
    emit({ type: 'transcript', transcript })

    // 3. Open the reply stream BEFORE the send (design §2.3's race-free order). The session must
    //    already be the daemon's — a stream never claims an id. voice:beacon is minted by the
    //    first send (cache.send → POST /api/chat/send creates it); a 404 on the stream means it
    //    does not exist YET, so send first and open after — safe on a first turn because the
    //    stream then binds to the running reply from its first word.
    //    A stream the route will not open (503: the voice box is down; 429: too many streams) does
    //    NOT stop the turn: the words still go to the agent, and the reply is read in the chat.
    const replyPath = `/api/sessions/${encodeURIComponent(VOICE_SESSION_ID)}/speech?wait=120`
    let stream: Response | null = null
    let unspoken: string | null = null
    /** The stream was refused because the voice box is down (503), not for being busy (429). */
    let boxDown = false
    let firstTurn = false
    try {
      stream = await conn.openSpeechStream(replyPath, { signal: controller.signal })
    } catch (err) {
      const status = httpStatusFromError(err)
      if (status === 404) firstTurn = true // the session does not exist yet; the send below creates it
      else if ((unspoken = unspokenReason(status)) === null) throw err
      else boxDown = status === 503
    }
    const cache = deps.getCache()
    if (!cache) throw new Error('voice: no local cache — the transcript cannot be sent')
    const sent = await cache.send({ sessionId: VOICE_SESSION_ID, message: transcript })
    const failed = sendFailure(sent)
    if (failed) throw new Error(`voice: ${failed}`)
    if (firstTurn) {
      try {
        stream = await conn.openSpeechStream(replyPath, { signal: controller.signal })
      } catch (err) {
        const status = httpStatusFromError(err)
        if ((unspoken = unspokenReason(status)) === null) throw err
        boxDown = status === 503
      }
    }

    // 4. Phrases play as they arrive; done maps to the envelope the renderer already knows.
    const { done, spokeAny, full } = stream
      ? await drainSpeechStream(stream, emit)
      : { done: { type: 'done' as const, reason: 'unavailable', message: unspoken ?? undefined }, spokeAny: false, full: '' }
    const envelope = speechDoneToEnvelope(done, { transcript, full, spokeAny })
    emit({
      type: 'done',
      status: envelope.status,
      transcript,
      speak: envelope.speak,
      full: envelope.full,
      audio_error: envelope.audio_error ?? null,
      // Nothing was spoken because the voice box is down: the renderer may read the reply with the device's own voice
      // (Voice panel → Fallback). A box that failed mid-reply already spoke part of it, and is said, not re-read.
      ...(ttsUnavailable({ opened: stream !== null, boxDown }, done, spokeAny) ? { tts_unavailable: true } : {})
    })
    return envelope
  } finally {
    clearTimeout(timer)
    controller.abort() // a stream still open when the turn ends is closed — the daemon stops synthesising
  }
}

/** Whether a turn ended with nothing spoken because the voice box is down: its stream was refused with 503 (not a 429,
 *  which is a busy daemon), or the stream it did open ended `unavailable` before a single phrase. */
export function ttsUnavailable(stream: { opened: boolean; boxDown: boolean }, done: Extract<SpeechLine, { type: 'done' }>, spokeAny: boolean): boolean {
  if (spokeAny) return false
  return stream.opened ? done.reason === 'unavailable' : stream.boxDown
}

/** Why the reply stream would not open, when that is no reason to stop the turn: the transcript is
 *  still sent, and the reply is in the chat. null: any other failure, which is the turn's. */
export function unspokenReason(status: number | null): string | null {
  if (status === 503) return 'the voice box is not answering, so the reply was not spoken — it is in the chat'
  if (status === 429) return 'too many voice replies are being spoken at once, so this one was not — it is in the chat'
  return null
}

/** A send that did not reach Prometheus now, in words; null when it did. The cache answers 'queued'
 *  (kept for the next reconnect, with `error` when it failed while connected), 'refused' or
 *  'not-connected'; only Prometheus's own answer means sent. The words are not lost: a queued
 *  message goes when Prometheus is back, like a typed one, but no reply is coming for this turn. */
export function sendFailure(sent: { status: string; error?: string }): string | null {
  if (sent.status === 'queued') {
    return sent.error
      ? `your words did not reach Prometheus (${sent.error}); they are kept and go when it answers again`
      : 'Prometheus is not reachable right now; your words are kept and go when it is'
  }
  if (sent.status === 'refused' || sent.status === 'not-connected') return `your words were not sent${sent.error ? ` — ${sent.error}` : ''}`
  return null
}

/** The voice preview: POST /api/speech/speak with one sentence, collect the phrases, return the
 *  joined WAV as base64 for the renderer's <audio>. The CURRENT voice/speed are the daemon's —
 *  the panel saves a change before previewing it, so what plays is what was chosen. */
export async function speechPreview(deps: SpeechVoiceDeps): Promise<{ ok: true; audioBase64: string } | { ok: false; error: string }> {
  try {
    const conn = connected(deps)
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), PREVIEW_TIMEOUT_MS)
    try {
      const res = await conn.openSpeechStream('/api/speech/speak', {
        method: 'POST',
        body: { text: VOICE_PREVIEW_TEXT },
        signal: controller.signal
      })
      const wavs: Buffer[] = []
      const { done } = await drainSpeechStream(res, (ev) => {
        if (ev.type === 'segment') wavs.push(Buffer.from(ev.audio_base64, 'base64'))
      })
      if (done.reason !== 'complete' || wavs.length === 0) {
        return { ok: false, error: done.message ?? `the voice box did not speak the preview (${done.reason})` }
      }
      return { ok: true, audioBase64: joinWavs(wavs).toString('base64') }
    } finally {
      clearTimeout(timer)
      controller.abort()
    }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}

/** Concatenate same-format WAVs: one header, the data chunks back to back. The speech route's
 *  phrases are all the box's one format (audio/wav, one voice), so this is exact, not a remix. */
export function joinWavs(wavs: Buffer[]): Buffer {
  const dataOf = (w: Buffer): Buffer => {
    // Walk the RIFF chunks to `data` — a WAV may carry extra chunks (LIST/fact) before it.
    let off = 12
    while (off + 8 <= w.length) {
      const id = w.toString('ascii', off, off + 4)
      const size = w.readUInt32LE(off + 4)
      if (id === 'data') return w.subarray(off + 8, off + 8 + size)
      off += 8 + size + (size % 2)
    }
    return w.subarray(44) // no data chunk found: the canonical 44-byte header is the best guess
  }
  const fmtOf = (w: Buffer): Buffer | null => {
    let off = 12
    while (off + 8 <= w.length) {
      const id = w.toString('ascii', off, off + 4)
      const size = w.readUInt32LE(off + 4)
      if (id === 'fmt ') return w.subarray(off + 8, off + 8 + Math.min(size, 16))
      off += 8 + size + (size % 2)
    }
    return null
  }
  const first = wavs[0]
  const data = wavs.map(dataOf)
  const total = data.reduce((n, d) => n + d.length, 0)
  const out = Buffer.alloc(44 + total)
  // A canonical header (RIFF, a 16-byte fmt, data) carrying the first phrase's format: every phrase
  // is the box's one format. Built, not copied, so a phrase with extra chunks before data stays valid.
  const fmt = fmtOf(first)
  out.write('RIFF', 0, 'ascii')
  out.writeUInt32LE(36 + total, 4)
  out.write('WAVEfmt ', 8, 'ascii')
  out.writeUInt32LE(16, 16)
  if (fmt && fmt.length === 16) fmt.copy(out, 20)
  else first.copy(out, 20, 20, 36)
  out.write('data', 36, 'ascii')
  out.writeUInt32LE(total, 40)
  let off = 44
  for (const d of data) {
    d.copy(out, off)
    off += d.length
  }
  return out
}

/** What a PUT of one half's engines came to. Never a key: a success answers with the engines as the panel draws them
 *  (key_set only), a refusal with words and its code, every key it carried taken out. */
export type BackendsPutResult =
  | { ok: true; backends: SpeechBackendsView | null }
  | { ok: false; error: string; code: string | null; status: number | null }

const ENTRY_FIELDS = new Set(['id', 'preset', 'url', 'model', 'voice', 'allow_remote', 'api_key', 'clear_key'])

/** One entry, checked for shape only (the daemon holds it to the contract's rules); null when it is not an entry. */
function entryOf(raw: unknown): BackendEntry | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const m = raw as Record<string, unknown>
  if (Object.keys(m).some((k) => !ENTRY_FIELDS.has(k))) return null
  const e: BackendEntry = {}
  for (const k of ['id', 'preset', 'api_key'] as const) {
    if (k in m) {
      if (typeof m[k] !== 'string' || (m[k] as string).length > 4096) return null
      e[k] = k === 'api_key' ? (m[k] as string).trim() : (m[k] as string)
    }
  }
  for (const k of ['url', 'model', 'voice'] as const) {
    if (k in m) {
      if (m[k] !== null && (typeof m[k] !== 'string' || (m[k] as string).length > 512)) return null
      e[k] = m[k] as string | null
    }
  }
  if ('allow_remote' in m) {
    if (typeof m.allow_remote !== 'boolean') return null
    e.allow_remote = m.allow_remote
  }
  if ('clear_key' in m) {
    if (m.clear_key !== true || 'api_key' in m) return null
    e.clear_key = true
  }
  return e
}

/**
 * Save one half's engines (Voice panel → Engines): PUT /api/speech/backends with the whole list, in order. The ONE
 * path a key travels: renderer → this handler → the daemon, once. It is not logged, not kept, and not echoed: the
 * answer handed back is parsed here first (parseSpeechBackends reads no key) and scrubbed of every key the body
 * carried, and so is an error, because rest.ts quotes the daemon's answer in its errors and a server that repeats
 * what it was sent would otherwise put the key on screen.
 */
export async function speechBackendsPut(deps: SpeechVoiceDeps, args: unknown): Promise<BackendsPutResult> {
  const a = (args && typeof args === 'object' ? args : {}) as Record<string, unknown>
  const half: SpeechHalf | null = a.half === 'stt' || a.half === 'tts' ? a.half : null
  if (!half) return { ok: false, error: 'say which half the engines are for (speech-to-text or text-to-speech)', code: null, status: null }
  const raw = Array.isArray(a.backends) ? a.backends : null
  const backends = raw && raw.length <= 9 ? raw.map(entryOf) : null
  if (!backends || backends.some((e) => e === null)) return { ok: false, error: 'the list of engines was not in the form Prometheus takes', code: null, status: null }
  const body = { half, backends: backends as BackendEntry[] }
  const keys = keysIn(body)
  try {
    const conn = connected(deps)
    const answer = await conn.writeDaemon(SPEECH_BACKENDS_PATH, body, 'PUT')
    return { ok: true, backends: scrubBackendsView(parseSpeechBackends(answer), keys) }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    const said = errorBody(msg)
    const words = backendErrorWords(said) ?? msg
    const code = refusalErrorCode(said)
    // Only a code-shaped code goes back (it is compared, never shown): a daemon that echoed a key into `error` hands
    // nothing over.
    return { ok: false, error: scrubKeys(words, keys), code: code && /^[a-z_]{1,40}$/.test(code) ? code : null, status: httpStatusFromError(msg) }
  }
}
