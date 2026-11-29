/**
 * speech-route-smoke — the pure core of voice through Prometheus (feat/voice-speech-route).
 *
 * PINS THE CONTRACT of shared/speech-route.ts and the main-side WAV join:
 *   1. parseVoiceRoute — the retirement flag: 'bridge' is the ONLY word that resurrects the
 *      legacy path; anything else (absent, stale, garbage) is the speech route.
 *   2. wrapPcm16Wav — the RIFF/WAVE header the media guard checks: signature, sizes, fmt fields.
 *      A wrong header is a 400 bad_audio on every dictation, so the bytes are asserted, not vibes.
 *   3. parseSpeechLine / SpeechLineBuffer — every line kind of the NDJSON stream, split at
 *      arbitrary chunk boundaries; a malformed line is reported, never silently dropped.
 *   4. speechDoneToEnvelope — EVERY done reason maps to ONE visible state through the renderer's
 *      existing parseVoiceOutcome; a mid-reply failure with phrases played is a complete turn
 *      with an audio_error, not a failed turn that pretends nothing was heard.
 *   5. parseSpeechHealth / parseVoiceSettings — defensive reads; the settings parser returns
 *      null on an unrecognised body (the panel says "not on this daemon yet", not empty dropdowns).
 *   6. joinWavs — one header, data chunks concatenated, sizes rewritten; extra RIFF chunks walked.
 *
 * Run: npm run smoke:speech-route
 */
import { readFileSync } from 'node:fs'
import {
  VOICE_ROUTE_KEY,
  parseVoiceRoute,
  wrapPcm16Wav,
  parseSpeechLine,
  SpeechLineBuffer,
  speechDoneToEnvelope,
  parseSpeechHealth,
  halfHealthLabel,
  parseVoiceSettings,
  settingsPutBody,
  settingsReach,
  settingsRefusal,
  rangeSteps,
  VAD_PRESETS,
  GATE_PRESETS,
  SPEED_PRESETS,
  VOICE_PREVIEW_TEXT,
  parseSpeechBackends,
  parseEngineTest,
  backendSelectBody,
  backendCustomBody,
  customEngineProblem,
  scrubKey,
  scrubBackendsView,
  carriesCustomEngine,
  unavailableReason,
  errorBody,
  refusalErrorCode,
  isSlowSpeechPath,
  SPEECH_BACKENDS_PATH,
  SPEECH_SETTINGS_PATH
} from '@shared/speech-route'
import { parseVoiceOutcome } from '@shared/voice'
import { joinWavs, sendFailure, unspokenReason, ttsUnavailable } from './speech-voice'

let failures = 0
let checks = 0
function check(cond: boolean, label: string, detail?: string): void {
  checks++
  if (cond) console.log(`[smoke] PASS ${label}`)
  else {
    failures++
    console.error(`[smoke] FAIL ${label}${detail ? ` — ${detail}` : ''}`)
  }
}

// ── 1. the route flag ───────────────────────────────────────────────────────────────────────
console.log('\n[smoke] === 1. the route flag ===')
check(VOICE_ROUTE_KEY === 'voice:route', 'the flag lives under one settings key')
check(parseVoiceRoute(null) === 'prometheus' && parseVoiceRoute(undefined) === 'prometheus', 'absent → the speech route (the default)')
check(parseVoiceRoute('bridge') === 'bridge', "'bridge' → the legacy path (the explicit opt-back)")
check(parseVoiceRoute('prometheus') === 'prometheus', "'prometheus' → the speech route")
check(parseVoiceRoute('garbage') === 'prometheus' && parseVoiceRoute('') === 'prometheus', 'a stale or garbage value never resurrects the retired path')

// ── 2. the WAV wrap ─────────────────────────────────────────────────────────────────────────
console.log('\n[smoke] === 2. pcm16 → WAV ===')
{
  const pcm = new Uint8Array([0x01, 0x02, 0x03, 0x04, 0x05, 0x06])
  const wav = wrapPcm16Wav(pcm)
  const v = new DataView(wav.buffer, wav.byteOffset, wav.byteLength)
  const ascii = (off: number, n: number): string => String.fromCharCode(...wav.subarray(off, off + n))
  check(wav.length === 44 + pcm.length, 'header is 44 bytes + the data')
  check(ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WAVE', 'the RIFF/WAVE signature the media guard sniffs')
  check(v.getUint32(4, true) === 36 + pcm.length, 'RIFF size = 36 + data')
  check(ascii(12, 4) === 'fmt ' && v.getUint32(16, true) === 16, 'fmt chunk, PCM size 16')
  check(v.getUint16(20, true) === 1 && v.getUint16(22, true) === 1, 'PCM format, mono')
  check(v.getUint32(24, true) === 16000 && v.getUint32(28, true) === 32000, '16 kHz, byte rate 32000')
  check(v.getUint16(32, true) === 2 && v.getUint16(34, true) === 16, 'block align 2, 16-bit')
  check(ascii(36, 4) === 'data' && v.getUint32(40, true) === pcm.length, 'data chunk with the true size')
  check(wav.subarray(44).every((x, i) => x === pcm[i]), 'the pcm bytes ride verbatim')
  const empty = wrapPcm16Wav(new Uint8Array(0))
  check(empty.length === 44 && new DataView(empty.buffer).getUint32(40, true) === 0, 'empty pcm → a valid zero-length WAV (the route answers no_speech, not bad_audio)')
}

// ── 3. the stream's lines ───────────────────────────────────────────────────────────────────
console.log('\n[smoke] === 3. NDJSON lines ===')
{
  const start = parseSpeechLine('{"type":"start","version":1,"mime":"audio/wav"}')
  check(start?.type === 'start' && start.mime === 'audio/wav', 'start parses with its mime')
  const phrase = parseSpeechLine('{"type":"phrase","index":2,"start":10,"end":40,"text":"Hello.","audio":"QUJD"}')
  check(phrase?.type === 'phrase' && phrase.index === 2 && phrase.text === 'Hello.' && phrase.audio === 'QUJD', 'phrase parses with index, text and audio')
  check(parseSpeechLine('{"type":"phrase","index":0}') === null, 'a phrase without audio is not a phrase')
  const done = parseSpeechLine('{"type":"done","reason":"unavailable","voice":"unreachable","message":"The voice server isn\'t answering.","resume_at":42}')
  check(done?.type === 'done' && done.reason === 'unavailable' && done.resume_at === 42 && done.message !== undefined, 'done carries reason, the sentence and resume_at')
  check(parseSpeechLine('{"type":"keepalive"}')?.type === 'keepalive', 'keepalive parses')
  check(parseSpeechLine('{"type":"discard","keep_chars":7}')?.type === 'discard', 'discard parses')
  check(parseSpeechLine('{"type":"reply","message_id":"asst-1"}')?.type === 'reply', 'reply parses')
  check(parseSpeechLine('not json') === null && parseSpeechLine('{"type":"unknown"}') === null, 'malformed and unknown lines are refused, not guessed')

  const buf = new SpeechLineBuffer()
  const a = buf.push('{"type":"start"}\n{"type":"ph')
  const b = buf.push('rase","index":0,"audio":"x"}\n{"type":"done","reason":"complete"}')
  const c = buf.flush()
  check(a.lines.length === 1 && b.lines.length === 1 && c.lines.length === 1, 'a line split across chunks is held until its newline; a trailing line without one flushes')
  check(b.lines[0].startsWith('{"type":"phrase"') && parseSpeechLine(b.lines[0])?.type === 'phrase', '…and reassembles exactly')
  const tail = new SpeechLineBuffer()
  tail.push('{"type":"done","reason":"complete"}')
  check(tail.flush().lines.length === 1, 'a trailing line without a newline is still a line')
}

// ── 4. done → the envelope the renderer already maps ────────────────────────────────────────
console.log('\n[smoke] === 4. done reasons → visible states ===')
{
  const opts = { transcript: 'hello', full: 'Hi there.', spokeAny: true }
  const complete = speechDoneToEnvelope({ type: 'done', reason: 'complete' }, opts)
  check(complete.status === 'complete' && complete.audio_error === null, 'complete → spoken, no notice')
  const truncated = speechDoneToEnvelope({ type: 'done', reason: 'complete', truncated: true }, opts)
  check(truncated.status === 'complete' && /spoken cap/.test(truncated.audio_error ?? ''), 'a truncated reply is SAID, not silently short')
  const midFail = speechDoneToEnvelope({ type: 'done', reason: 'unavailable', message: 'The voice server isn\'t answering.' }, opts)
  check(midFail.status === 'complete' && midFail.audio_error === 'The voice server isn\'t answering.', 'a mid-reply failure with phrases played → complete + audio_error (the renderer says "stopped early")')
  const coldFail = speechDoneToEnvelope({ type: 'done', reason: 'unavailable', message: 'No voice server is set up.' }, { ...opts, spokeAny: false })
  check(coldFail.status === 'error', 'a failure with nothing spoken → error, never a silent turn')
  check(speechDoneToEnvelope({ type: 'done', reason: 'timeout' }, opts).status === 'timeout', 'timeout → the timeout state')
  check(speechDoneToEnvelope({ type: 'done', reason: 'no_reply' }, { ...opts, spokeAny: false }).status === 'error', 'no_reply → an error that says read the chat')
  for (const reason of ['interrupted', 'failed', 'ended', 'replaced', 'revoked']) {
    const env = speechDoneToEnvelope({ type: 'done', reason }, opts)
    check(env.status === 'error' && (env.audio_error ?? '').includes(reason), `${reason} → error naming the reason`)
  }
  // Through the renderer's ONE mapper: every envelope lands on a visible state.
  const outcome = parseVoiceOutcome(midFail)
  check(outcome.kind === 'spoken' && outcome.audioUrl === null, 'the mid-reply failure maps to spoken (audio already played segment by segment)')
  check(parseVoiceOutcome(coldFail).kind === 'error', 'the cold failure maps to error')
}

// ── 5. health + settings reads ──────────────────────────────────────────────────────────────
console.log('\n[smoke] === 5. health and settings ===')
{
  const h = parseSpeechHealth({ version: 1, stt: { configured: true, state: 'ok' }, tts: { configured: true, state: 'down', reason: 'unreachable' }, audio: { mime: 'audio/wav' } })
  check(h !== null && h.stt.state === 'ok' && h.tts.state === 'down' && h.tts.reason === 'unreachable', 'the route’s health record parses per half')
  check(parseSpeechHealth({}) === null && parseSpeechHealth(null) === null, 'a body that is not the health record → null')
  const unconf = parseSpeechHealth({ stt: { configured: false }, tts: { configured: false } })
  check(unconf !== null && !unconf.stt.configured && halfHealthLabel(unconf.stt) === 'not set up', 'an unconfigured half is a first-class state, not an error')
  check(halfHealthLabel({ configured: true, state: 'down', reason: 'refused' }).includes('refused its key'), 'a refused key is named as such')
  check(halfHealthLabel({ configured: true, state: 'unknown' }).includes('not checked'), 'unknown is honest, not healthy')

  // The GET answer of Prometheus PR 970 (docs/design/voice-settings.md §2.1), with a loopback address.
  const fixture = JSON.parse(readFileSync('scripts/fixtures/speech-settings.json', 'utf8'))
  const s = parseVoiceSettings(fixture)
  check(s !== null && s.configured && s.sttModel === 'large-v3-turbo' && s.sttTier === 'gpu' && s.ttsEngine === 'kokoro', 'the STT and TTS halves parse from their own objects')
  check(s !== null && s.voice === 'af_heart' && s.speed === 1 && s.sensitivity === 0.5 && s.silenceGateRms === 32, 'voice, speed, VAD sensitivity and the silence gate parse')
  check(s !== null && s.sttModels.map((m) => `${m.id}:${m.tier}`).join(',') === 'base:cpu,small:cpu,large-v3-turbo:gpu', 'each STT model keeps its tier')
  check(s !== null && s.ttsEngines.length === 3 && s.ttsEngines[0].available && !s.ttsEngines[1].available && s.ttsEngines[1].reason === 'not installed', 'an engine the box cannot run is listed as not available, with its reason')
  check(s !== null && s.voices.length === 3 && s.discovery === 'live' && !s.pending && s.warnings.length === 0, 'voices, discovery and the pending flag parse')
  check(s !== null && !JSON.stringify(s).includes('8015') && !JSON.stringify(s).includes('API_KEY'), 'the box address and the key variable are not carried into what the panel draws')
  const speeds = rangeSteps(s!.speedRange, 0.25, SPEED_PRESETS, s!.speed)
  check(speeds[0] === 0.5 && speeds.at(-1) === 2 && speeds.includes(1), 'the speed range becomes steps that hold the current value', speeds.join(','))
  const gates = rangeSteps(s!.gateRange, 50, GATE_PRESETS, s!.silenceGateRms)
  check(gates.length <= 42 && gates.includes(32) && gates.includes(1000), 'the gate range is stepped coarsely and still holds an off-grid current value', String(gates.length))
  check(rangeSteps(null, 0.1, VAD_PRESETS, null).join(',') === VAD_PRESETS.join(','), 'no range (discovery unavailable) → the fixed steps')
  const older = parseVoiceSettings({ ...fixture, box: { address: 'x', discovery: 'unavailable' }, options: null, warnings: ['the voice box could not be asked'] })
  check(older !== null && older.discovery === 'unavailable' && older.voices.length === 0 && older.speedRange === null && older.warnings.length === 1, 'an older box (options null) still parses, with its warning')
  const none = parseVoiceSettings({ version: 1, stt: { configured: false, health: { state: 'unknown' } }, tts: { configured: false, health: { state: 'unknown' } }, box: null, options: null, warnings: ['no voice box'] })
  check(none !== null && !none.configured && none.sttModel === null, 'nothing configured is its own state, not a parse failure')
  check(parseVoiceSettings({}) === null && parseVoiceSettings(null) === null && parseVoiceSettings({ error: 'not_found' }) === null && parseVoiceSettings([]) === null, 'a body that is not the settings answer → null')
  check(settingsReach(404) === 'absent' && settingsReach(405) === 'absent' && settingsReach(403) === 'owner_only' && settingsReach(500) === 'error' && settingsReach(null) === 'error', 'a 404 is "not on this Prometheus yet", a 403 "only the owner"')
  check(settingsRefusal('{"error":"tier_change","detail":"large-v3-turbo runs in the gpu profile"}') === 'large-v3-turbo runs in the gpu profile' && settingsRefusal('{"error":"bad_speed"}') === 'bad_speed' && settingsRefusal('nope') === null, 'a refusal is shown in the route’s own words')
  check(Object.keys(settingsPutBody(s!, 'voice', 'af_bella')!).length === 1 && settingsPutBody(s!, 'speed', 1.25)!.speed === 1.25, 'a PUT carries ONLY the changed field')
  check(settingsPutBody(s!, 'sensitivity', 0.4)!.vad_sensitivity === 0.4 && settingsPutBody(s!, 'silenceGate', 64)!.silence_gate_rms === 64, 'the nested shape (PR 970) names sensitivity vad_sensitivity and has the RMS gate')
  const ui = readFileSync('src/renderer/src/components/VoiceSection.tsx', 'utf8')
  check(!ui.includes('box_address') && !/save\('(stt_model|tts_engine|vad_sensitivity|silence_threshold|silence_gate_rms)'/.test(ui), 'the panel saves by control, never by a wire field name, and never the box address')

  // The flat shape: Prometheus PR 977 (merged), docs/design/speech-route.md §11.
  const flat = parseVoiceSettings(JSON.parse(readFileSync('scripts/fixtures/speech-settings-flat.json', 'utf8')))
  check(flat !== null && flat.shape === 'flat' && flat.configured && flat.sttModel === 'large-v3-turbo' && flat.ttsEngine === 'kokoro' && flat.voice === 'af_heart' && flat.speed === 1 && flat.sensitivity === 0.5, 'the flat shape (PR 977) parses from `current`')
  check(flat !== null && flat.voices.length === 3 && flat.sttModels[0].id === 'large-v3-turbo' && flat.ttsEngines[0].id === 'kokoro' && flat.speedRange?.max === 2 && flat.sensitivityRange?.min === 0.1, 'the flat options parse: plain lists and ranges')
  check(flat !== null && flat.fixed.join() === 'sttModel' && flat.wire.silenceGate === undefined && flat.silenceGateRms === null, '`fixed` marks the STT model; a flat answer without the RMS gate key does not draw that control')
  check(settingsPutBody(flat!, 'sensitivity', 0.3)!.silence_threshold === 0.3 && settingsPutBody(flat!, 'silenceGate', 64) === null, 'the flat shape names sensitivity silence_threshold; a control it lacks has no PUT at all')
  const gated = parseVoiceSettings({ version: 1, current: { stt_model: 'base', tts_engine: 'kokoro', voice: 'v', speed: 1, silence_threshold: 0.5, silence_gate_rms: 32 }, options: { silence_gate_rms: { min: 0, max: 1000 } }, fixed: [] })
  check(gated !== null && gated.silenceGateRms === 32 && gated.gateRange?.max === 1000 && settingsPutBody(gated, 'silenceGate', 64)!.silence_gate_rms === 64, 'the flat RMS gate (Prometheus PR 978) parses and is sent by its own name')
  const gateNull = parseVoiceSettings({ version: 1, current: { voice: 'v', silence_gate_rms: null }, options: {}, fixed: [] })
  check(gateNull !== null && gateNull.wire.silenceGate === 'silence_gate_rms' && gateNull.silenceGateRms === null, 'the RMS gate is drawn whenever `current` has the key, null included')
  const nulls = parseVoiceSettings({ version: 1, current: { stt_model: 'base', tts_engine: 'kokoro', voice: 'af_heart', speed: null, silence_threshold: null }, options: { voices: [] }, fixed: [] })
  check(nulls !== null && nulls.wire.speed === undefined && nulls.wire.sensitivity === undefined && nulls.wire.voice === 'voice', 'the route sends every key, null for one the box lacks: a null value means that control is not drawn')
  check(settingsReach(503, 'speech_unavailable', 'not_configured') === 'not_configured' && settingsReach(503, 'speech_unavailable', 'unreachable') === 'down' && unavailableReason('{"error":"speech_unavailable","voice":"not_configured","message":"m"}') === 'not_configured', 'a 503 for no voice box says so, not "not answering"')
  check(settingsRefusal('{"error":"speech_unavailable","voice":"unreachable","message":"The voice box is not answering."}') === 'The voice box is not answering.', 'a 503 refusal is shown in its message, not its code')
  const partial = parseVoiceSettings({ version: 1, current: { voice: 'af_heart', speed: 1 }, options: null, fixed: [] })
  check(partial !== null && partial.wire.voice === 'voice' && partial.wire.sensitivity === undefined && partial.discovery === 'unavailable', 'a flat answer that lacks a field leaves that control out (feature detection by field)')
  check(settingsReach(403, 'remote_box') === 'remote_box' && settingsReach(403, 'operator_only') === 'owner_only' && settingsReach(501) === 'unsupported' && settingsReach(503) === 'down', 'a remote box, a box with no settings API and a down box each get their own line')
  const thrown = new Error('HTTP 403: GET /api/speech/settings — {"error":"remote_box","detail":"the voice box is on another computer"}')
  check(refusalErrorCode(errorBody(thrown)) === 'remote_box' && errorBody(new Error('HTTP 404: GET /x')) === '', 'the refusal code is read from the body a thrown daemon error carries')
  const warned = parseVoiceSettings({ ...fixture, warnings: [{ code: 'push_failed', message: 'the voice did not reach the box' }, 'plain'] })
  check(warned !== null && warned.warnings.join('|') === 'the voice did not reach the box|plain', 'the route’s {code, message} warnings are read, so a change that did not reach the box is said')
  check(sendFailure({ status: 'sent' }) === null && sendFailure({ status: 'queued', error: 'HTTP 503' })!.includes('did not reach') && sendFailure({ status: 'queued' })!.includes('not reachable') && sendFailure({ status: 'refused', error: 'x' })!.includes('not sent') && sendFailure({ status: 'not-connected' }) !== null, 'a voice turn whose words were only queued or refused ends with that, not as a finished reply')
  check(unspokenReason(503)!.includes('in the chat') && unspokenReason(429)!.includes('in the chat') && unspokenReason(500) === null && unspokenReason(401) === null, 'a reply stream refused for a down voice box or too many streams does not stop the words being sent')
  const voiceSrc = readFileSync('src/main/speech-voice.ts', 'utf8')
  const turn = voiceSrc.slice(voiceSrc.indexOf('export async function speechTurnStream'), voiceSrc.indexOf('export function unspokenReason'))
  check(turn.indexOf('unspokenReason(') < turn.indexOf('cache.send(') && /const failed = sendFailure\(sent\)\s*\n\s*if \(failed\) throw/.test(turn), 'the turn reads the send’s answer and survives a refused stream before sending')
  check(readFileSync('src/main/connection/rest.ts', 'utf8').split('isSlowSpeechPath(path) ? 30_000').length === 3 && isSlowSpeechPath(SPEECH_SETTINGS_PATH) && isSlowSpeechPath(`${SPEECH_BACKENDS_PATH}/test`) && !isSlowSpeechPath('/api/speech'), 'the settings and engines reads and writes wait longer than the 8 s other panels get')
  const done = (reason: string): { type: 'done'; reason: string } => ({ type: 'done', reason })
  check(ttsUnavailable({ opened: false, boxDown: true }, done('unavailable'), false) && !ttsUnavailable({ opened: false, boxDown: false }, done('unavailable'), false), 'a stream refused for a down box (503) may fall back to the device voice; a busy daemon (429) may not')
  check(ttsUnavailable({ opened: true, boxDown: false }, done('unavailable'), false) && !ttsUnavailable({ opened: true, boxDown: false }, done('unavailable'), true) && !ttsUnavailable({ opened: true, boxDown: false }, done('complete'), false), 'a stream that ended unavailable before any phrase may fall back; one that spoke part of the reply may not')
  check(SPEED_PRESETS.includes(1) && GATE_PRESETS.length > 0 && VOICE_PREVIEW_TEXT.length > 10, 'the fallback steps and the preview sentence exist')
}

// ── 5b. the engines (PROVISIONAL /api/speech/backends) ────────────────────────────────────
console.log('\n[smoke] === 5b. engines (provisional) ===')
{
  const fx = JSON.parse(readFileSync('scripts/fixtures/speech-backends.json', 'utf8'))
  const v = parseSpeechBackends(fx)
  check(v !== null && v.stt.current === 'whisper-local' && v.stt.canAddCustom && !v.tts.canAddCustom, 'each half has its current engine and whether a custom one may be added')
  check(v !== null && v.stt.engines.length === 2 && v.stt.engines[1].kind === 'custom' && v.stt.engines[1].keySet && v.stt.engines[1].state === 'down' && v.stt.engines[1].reason === 'not answering', 'a custom engine parses with its label, model, key_set and state')
  check(v !== null && v.tts.engines.length === 1 && v.tts.engines[0].state === 'unknown', 'an engine with a bad id is dropped; one with no state is unknown, not healthy')
  const drawn = JSON.stringify(v)
  check(!drawn.includes('sk-fixture') && !drawn.includes('127.0.0.1') && !drawn.includes('9100') && !drawn.includes('"url"') && !drawn.includes('"key"'), 'an engine\'s address and key are NEVER carried into what the panel draws, even when the answer has them')
  check(parseSpeechBackends(null) === null && parseSpeechBackends({}) === null && parseSpeechBackends({ error: 'not_found' }) === null && parseSpeechBackends([]) === null, 'a body that is not the engines answer → null')
  check(JSON.stringify(backendSelectBody('tts', 'kokoro-local')) === '{"tts":{"id":"kokoro-local"}}', 'selecting an engine sends one half, by id')
  const body = backendCustomBody('stt', { label: ' Mine ', url: ' https://stt.example/v1 ', model: ' whisper-1 ', key: 'k' })
  check(JSON.stringify(body) === '{"stt":{"custom":{"url":"https://stt.example/v1","model":"whisper-1","label":"Mine","key":"k"}}}', 'adding a custom engine sends the half, address, model, name and key')
  check(!('key' in backendCustomBody('stt', { label: '', url: 'http://x.example', model: 'm', key: '' }).stt.custom), 'no key typed → no key field (a local server may need none)')
  const ok = { label: '', url: 'https://stt.example/v1', model: 'm', key: '' }
  check(customEngineProblem(ok) === null, 'a good custom engine has no problem')
  check(customEngineProblem({ ...ok, url: 'ftp://x' }) !== null && customEngineProblem({ ...ok, url: 'nope' }) !== null, 'only http(s) addresses')
  check(customEngineProblem({ ...ok, url: 'https://user:pw@stt.example' })!.includes('key field'), 'a name and password in the address are refused: a secret belongs in the key field')
  check(customEngineProblem({ ...ok, model: ' ' }) !== null && customEngineProblem({ ...ok, key: 'a\nb' }) !== null && customEngineProblem({ ...ok, key: 'x'.repeat(5000) }) !== null, 'no model, a key with a line break, or a key too long are refused before anything is sent')
  const secret = 'sk-live-abcdef123456'
  const said = (body: string): string => scrubKey(`HTTP 400: PUT /api/speech/backends — ${body}`, secret)
  check(!said(`{"detail":"bad key ${secret}"}`).includes(secret) && said('{"detail":"x"}').startsWith('HTTP 400: PUT /api/speech/backends — '), 'an error that repeats the key has it taken out; Beacon’s own prefix stays')
  check(!said(`{"detail":"bad key ${secret.slice(0, 12)}`).includes(secret.slice(0, 12)), 'a key cut off at the end of the message (rest.ts keeps 200 characters) is taken out too')
  check(!said(`{"echo":"${Buffer.from(secret).toString('base64')}"}`).includes(Buffer.from(secret).toString('base64')), 'the base64 form of the key is taken out')
  check(!scrubKey('x "sk-\\"q\\"-1234567"', 'sk-"q"-1234567').includes('1234567'), 'the JSON-escaped form of the key is taken out')
  check(!scrubKey(`echo ${secret}`, `  ${secret} `).includes(secret), 'a key pasted with spaces is searched for as it was sent (trimmed)')
  check(scrubKey('nothing here', secret) === 'nothing here' && scrubKey('has abc in it', 'abc').includes('withheld') && scrubKey('x', '') === 'x', 'a short key withholds the text instead of guessing; no key leaves it as it was')
  const leaky = scrubBackendsView(parseSpeechBackends({ stt: { current: 'c', engines: [{ id: 'c', label: `x ${secret}`, kind: 'custom', state: 'down', reason: `401 for key ${secret}` }] } }), secret)
  check(leaky !== null && !JSON.stringify(leaky).includes(secret), 'the engines answered after an add are scrubbed too (a label or a down reason is the daemon’s free text)')
  check(carriesCustomEngine(SPEECH_BACKENDS_PATH, { stt: { custom: { key: 'k' } } }) && !carriesCustomEngine(SPEECH_BACKENDS_PATH, { stt: { id: 'x' } }) && carriesCustomEngine('/api/speech/%62ackends', { stt: { custom: {} } }) && carriesCustomEngine('/api/speech//backends', { tts: { custom: { key: 'k' } } }), 'a generic write that would carry a custom engine is recognised whatever its path (an encoded path may reach the same handler)')
  const ipc = readFileSync('src/main/ipc.ts', 'utf8')
  const dw = ipc.slice(ipc.indexOf('IPC.DAEMON_WRITE,'), ipc.indexOf('IPC.SETTINGS_GET'))
  check(dw.indexOf('carriesCustomEngine(') >= 0 && dw.indexOf('carriesCustomEngine(') < dw.indexOf('writeDaemon('), 'the generic daemon write refuses a custom engine before anything is sent')
  check(customEngineProblem({ ...ok, url: 'https://stt.example/v1?api_key=x' }) !== null && customEngineProblem({ ...ok, url: 'https://stt.example/v1#k' }) !== null, 'an address with a query or a fragment is refused (a secret belongs in the key field)')
  check(customEngineProblem({ ...ok, url: 'http://stt.example/v1', key: 'k' }) !== null && customEngineProblem({ ...ok, url: 'http://127.0.0.1:9100/v1', key: 'k' }) === null && customEngineProblem({ ...ok, url: 'http://stt.example/v1' }) === null, 'a key goes only to https or to this computer; plain http with no key is allowed')
  check(parseEngineTest({ ok: true })!.state === 'ok' && parseEngineTest({ ok: false, detail: 'refused its key' })!.state === 'down' && parseEngineTest({}) === null, 'a test answer reads ok, state and the daemon\'s words')

  // The key's one path: main's handler, never the generic write, never logged.
  const main = readFileSync('src/main/speech-voice.ts', 'utf8')
  const add = main.slice(main.indexOf('export async function speechBackendAdd'))
  check(add.includes('scrubKey(msg, input.key)') && add.includes('scrubBackendsView(parseSpeechBackends(answer), input.key)') && !/console\.(log|warn|error|info|debug)/.test(add), 'the add handler scrubs the key from errors, answers with the parsed engines only, and logs nothing')
  const ui = readFileSync('src/renderer/src/components/VoiceSection.tsx', 'utf8')
  const form = ui.slice(ui.indexOf('function CustomEngineForm'))
  check(form.includes('ref={keyRef}') && !/useState[^\n]*[Kk]ey/.test(form) && !/value=\{key/.test(form) && form.includes("field.value = ''"), 'the key field is uncontrolled, never React state, and emptied before the request goes')
  check(ui.includes('b.voice.addBackend(') && !/daemon\.write\([^)]*custom/.test(ui), 'the panel adds a custom engine only through voice.addBackend, never the generic daemon write')
}

// ── 6. the WAV join (preview playback) ──────────────────────────────────────────────────────
console.log('\n[smoke] === 6. joinWavs ===')
{
  const mk = (data: number[]): Buffer => Buffer.from(wrapPcm16Wav(new Uint8Array(data)))
  const joined = joinWavs([mk([1, 2]), mk([3, 4]), mk([5, 6])])
  const v = new DataView(joined.buffer, joined.byteOffset, joined.byteLength)
  check(joined.length === 44 + 6, 'one header + all the data')
  check(v.getUint32(4, true) === 36 + 6 && v.getUint32(40, true) === 6, 'both sizes rewritten for the joined data')
  check(joined.subarray(44).join(',') === '1,2,3,4,5,6', 'the phrases concatenate in order')
  // A WAV with an extra chunk before data: the join must walk to `data`, not assume offset 44.
  // The canonical header's `data` at 36 is REPLACED by a LIST chunk; the real data moves to 54.
  const extra = Buffer.alloc(56) // 36 header + 10-byte LIST chunk + 8-byte data header + 2 bytes
  mk([9, 9]).copy(extra, 0, 0, 36)
  extra.write('LIST', 36)
  extra.writeUInt32LE(2, 40)
  extra.writeUInt16LE(0, 44)
  extra.write('data', 46)
  extra.writeUInt32LE(2, 50)
  extra.writeUInt8(7, 54)
  extra.writeUInt8(8, 55)
  extra.writeUInt32LE(extra.length - 8, 4)
  const j2 = joinWavs([extra, mk([1])])
  check(j2.subarray(44).join(',') === '7,8,1', 'extra RIFF chunks are walked, not swallowed as audio', j2.subarray(44).join(','))
  check(j2.toString('ascii', 36, 40) === 'data' && j2.readUInt32LE(40) === j2.length - 44 && j2.toString('ascii', 12, 16) === 'fmt ', 'the joined header is canonical even when the first phrase had extra chunks')
  check(joinWavs([mk([4, 2])]).subarray(44).join(',') === '4,2', 'a single phrase passes through')
}

console.log('\n[speech-route-smoke] ===================== RESULT =====================')
console.log(`[speech-route-smoke] checks=${checks} failures=${failures}`)
console.log(`[speech-route-smoke] outcome: ${failures === 0 ? 'PASS ✓' : `FAIL ✗ (${failures})`}`)
console.log('[speech-route-smoke] ================================================')
process.exit(failures === 0 ? 0 : 1)