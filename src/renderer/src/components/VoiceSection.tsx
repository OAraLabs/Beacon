import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import {
  VOICE_ROUTE_KEY,
  parseVoiceRoute,
  parseSpeechHealth,
  parseVoiceSettings,
  parseSpeechBackends,
  parseEngineTest,
  settingsPutBody,
  settingsReach,
  settingsRefusal,
  refusalErrorCode,
  unavailableReason,
  errorBody,
  backendSelectBody,
  customEngineProblem,
  SPEECH_SETTINGS_PATH,
  SPEECH_BACKENDS_PATH,
  SPEECH_BACKENDS_TEST_PATH,
  rangeSteps,
  halfHealthLabel,
  SPEED_PRESETS,
  VAD_PRESETS,
  GATE_PRESETS,
  type EngineTestResult,
  type SpeechBackendHalf,
  type SpeechBackendsView,
  type SpeechEngine,
  type SpeechHalf,
  type SpeechHalfHealth,
  type SpeechHealth,
  type VoiceControl,
  type VoiceRoute,
  type VoiceSettingsReach,
  type VoiceSettingsView
} from '@shared/speech-route'
import {
  VOICE_DEVICE_FALLBACK_KEY,
  VOICE_HANDS_FREE_KEY,
  VOICE_PTT_KEY,
  PTT_KEYS,
  onOff,
  parseDeviceFallback,
  parseHandsFree,
  parsePttKey
} from '@shared/voice-prefs'
import { ipcErrorMessage } from '@shared/voice-gate'
import { httpStatusFromError } from '@shared/daemon-api'

// Voice — Prometheus's own voice, on the Integrations page (Voice panel v2).
//
// NOT an integration entry: the generic contract below renders OTHER apps from their manifests; this card is Beacon's
// own voice through Prometheus (the speech route), so it lives above the connector list as its own section. Four parts:
//
//   Voice      the voices the box offers, each with a play button, and the speed       GET/PUT /api/speech/settings
//   Listening  silence sensitivity (the daemon's), hands-free and push-to-talk (this Beacon's, per Prometheus)
//   Engines    which STT and TTS engine Prometheus uses, presets plus custom ones       GET/PUT /api/speech/backends
//   Fallback   this computer's own voice when the voice box is down (this Beacon's, per Prometheus)
//
// FEATURE-DETECTED, every part: a route this Prometheus lacks (404/405), a field its settings answer does not carry, a
// device that is not the owner's (403) — each gets one plain line instead of empty controls. /api/speech/backends is
// PROVISIONAL: no Prometheus serves it yet (@shared/speech-route says which fields are Beacon's proposal).
//
// THE KEY of a custom engine is typed into an uncontrolled field and read once, on Save: it is never React state,
// the field is emptied before the request goes, and it travels to main on its own channel (voice.addBackend), which
// sends it to the daemon and scrubs it from any error. Nothing hands it back.
//
// Data flows only through window.beacon: daemon.get/write for the API (main owns the address and bearer), voice.preview
// for the audio (main collects the WAV; the renderer only plays it), settings.get/set for this Beacon's own choices.

const b = window.beacon

const card: CSSProperties = { background: 'var(--c-base)', border: '1px solid var(--c-line)', borderRadius: 10, padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }
const cardTitle: CSSProperties = { fontSize: 11, textTransform: 'uppercase', letterSpacing: 1, color: 'var(--c-text-faint)' }
const partTitle: CSSProperties = { fontSize: 12, fontWeight: 600, color: 'var(--c-text)', marginTop: 4 }
const part: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 6, borderTop: '1px solid var(--c-line)', paddingTop: 10 }
const dim: CSSProperties = { color: 'var(--c-text-dim)', fontSize: 12 }
const errText: CSSProperties = { color: 'var(--c-err-text)', fontSize: 12 }
const mono: CSSProperties = { fontFamily: 'var(--font-mono, monospace)', fontSize: 12 }
const badge = (color: string): CSSProperties => ({ display: 'inline-block', width: 8, height: 8, borderRadius: 4, background: color, marginRight: 6, flexShrink: 0 })
const btn = (disabled = false): CSSProperties => ({ padding: '5px 12px', borderRadius: 6, cursor: disabled ? 'not-allowed' : 'pointer', fontSize: 12, border: '1px solid var(--c-line)', background: 'var(--c-inset)', color: disabled ? 'var(--c-text-faint)' : 'var(--c-text)' })
const playBtn = (disabled = false): CSSProperties => ({ ...btn(disabled), padding: '2px 9px', minWidth: 30 })
const selectStyle: CSSProperties = { ...mono, background: 'var(--c-inset)', border: '1px solid var(--c-line)', borderRadius: 6, padding: '4px 8px', color: 'var(--c-text)', minWidth: 160 }
const inputStyle: CSSProperties = { ...selectStyle, minWidth: 220 }
const rowStyle: CSSProperties = { display: 'flex', alignItems: 'center', gap: 10, minHeight: 30 }
const labelStyle: CSSProperties = { fontSize: 12.5, width: 150, flexShrink: 0 }

type Dot = 'ok' | 'down' | 'unknown' | 'off'
const dotColor = (d: Dot): string => (d === 'ok' ? 'var(--online)' : d === 'down' ? 'var(--c-err)' : d === 'unknown' ? 'var(--c-warn)' : 'var(--c-text-faint)')
const halfDot = (h: SpeechHalfHealth | undefined): Dot => (!h ? 'unknown' : !h.configured ? 'off' : h.state)

interface Choice { value: string; label: string; disabled?: boolean }

/** One dropdown row. No choices → the control is shown disabled with the current value, so the panel never invents
 *  choices the voice box did not offer. */
function SettingSelect({ label, value, options, disabled, onChange, children, testId }: {
  label: string
  value: string | null
  options: Choice[]
  disabled?: boolean
  onChange: (v: string) => void
  children?: ReactNode
  testId?: string
}) {
  const off = disabled || options.length === 0
  return (
    <div style={rowStyle}>
      <span style={labelStyle}>{label}</span>
      <select
        style={{ ...selectStyle, color: off ? 'var(--c-text-faint)' : 'var(--c-text)', cursor: off ? 'not-allowed' : 'pointer' }}
        disabled={off}
        value={value ?? ''}
        onChange={(e) => onChange(e.target.value)}
        data-testid={testId ?? `voice-setting-${label.toLowerCase().replace(/\s+/g, '-')}`}
      >
        {value !== null && !options.some((o) => o.value === value) ? <option value={value}>{value}</option> : null}
        {value === null ? <option value="">unknown</option> : null}
        {options.map((o) => <option key={o.value} value={o.value} disabled={o.disabled}>{o.label}</option>)}
      </select>
      {children}
      {options.length === 0 && !disabled ? <span style={{ ...dim, fontSize: 11 }}>the voice box listed none</span> : null}
    </div>
  )
}

function Toggle({ label, on, disabled, onChange, testId, children }: { label: string; on: boolean; disabled?: boolean; onChange: (v: boolean) => void; testId: string; children?: ReactNode }) {
  return (
    <div style={rowStyle}>
      <span style={labelStyle}>{label}</span>
      <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, cursor: disabled ? 'not-allowed' : 'pointer' }}>
        <input type="checkbox" checked={on} disabled={disabled} onChange={(e) => onChange(e.target.checked)} data-testid={testId} />
        {on ? 'On' : 'Off'}
      </label>
      {children}
    </div>
  )
}

const numChoices = (steps: number[]): Choice[] => steps.map((n) => ({ value: String(n), label: String(n) }))

/** What a failed daemon read came to: its status and, when the body says, the refusal's code. */
function reachOf(e: unknown): VoiceSettingsReach {
  const body = errorBody(e)
  return settingsReach(httpStatusFromError(e), refusalErrorCode(body), unavailableReason(body))
}

/** The one line for a settings or engines read that has no controls to draw. */
function reachLine(r: VoiceSettingsReach, what: 'settings' | 'engines'): string | null {
  switch (r) {
    case 'absent':
      return what === 'settings'
        ? 'This Prometheus has no voice settings yet (it needs a newer version). Health and the preview work; the choices appear when it does.'
        : 'This Prometheus can’t switch speech engines yet (it needs a newer version), so it uses the voice box it was set up with.'
    case 'owner_only':
      return what === 'settings' ? 'Only the owner of this Prometheus can see or change its voice settings.' : 'Only the owner of this Prometheus can see or change its speech engines.'
    case 'remote_box':
      return 'The voice box is on another computer, and this Prometheus only changes one on its own computer (the owner can allow it with speech.settings.allow_remote).'
    case 'unsupported':
      return 'The voice box this Prometheus uses has no settings to change.'
    case 'down':
      return 'The voice box is not answering, so its choices can’t be read right now.'
    case 'not_configured':
      return 'No voice box is set up on this Prometheus.'
    default:
      return null
  }
}

/** A refusal in the route's own words, or the error's. */
function refusalWords(e: unknown, fallback: string): string {
  return settingsRefusal(errorBody(e)) ?? ipcErrorMessage(e, fallback)
}

export function VoiceSection() {
  const [route, setRoute] = useState<VoiceRoute>('prometheus')
  const [health, setHealth] = useState<SpeechHealth | null>(null)
  const [healthErr, setHealthErr] = useState<string | null>(null)
  const [settings, setSettings] = useState<VoiceSettingsView | null>(null)
  /** null = still loading; otherwise what reading the settings came to (said plainly below when not ok). */
  const [reach, setReach] = useState<VoiceSettingsReach | null>(null)
  const [readErr, setReadErr] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [saveErr, setSaveErr] = useState<string | null>(null)
  const [previewing, setPreviewing] = useState<string | null>(null)
  const [previewErr, setPreviewErr] = useState<string | null>(null)
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const urlRef = useRef<string | null>(null)

  // Engines (provisional route).
  const [backends, setBackends] = useState<SpeechBackendsView | null>(null)
  const [backendsReach, setBackendsReach] = useState<VoiceSettingsReach | null>(null)
  const [backendsErr, setBackendsErr] = useState<string | null>(null)
  const [engineBusy, setEngineBusy] = useState(false)
  const [engineErr, setEngineErr] = useState<string | null>(null)
  const [tests, setTests] = useState<Partial<Record<SpeechHalf, EngineTestResult | 'testing'>>>({})
  const [testAbsent, setTestAbsent] = useState(false)

  // This Beacon's own choices for this Prometheus.
  const [handsFree, setHandsFree] = useState(true)
  const [pttKey, setPttKey] = useState('')
  const [deviceFallback, setDeviceFallback] = useState(false)
  const [oaraListener, setOaraListener] = useState<boolean | null>(null)
  const [deviceVoices, setDeviceVoices] = useState<number | null>(null)

  // Health per component, polled like the integration rows below it (the daemon's own check TTL
  // is 30 s; 15 s here keeps a recovery visible without hammering the box).
  useEffect(() => {
    let alive = true
    const load = (): void => {
      void b.daemon.get('/api/speech').then(
        (raw) => {
          if (!alive) return
          const h = parseSpeechHealth(raw)
          setHealth(h)
          setHealthErr(h ? null : 'the speech route did not answer with its health record')
        },
        (e) => alive && (setHealth(null), setHealthErr(ipcErrorMessage(e, 'the speech route is not reachable')))
      )
    }
    load()
    const t = setInterval(load, 15_000)
    return () => { alive = false; clearInterval(t) }
  }, [])

  // A 404 is the honest "not on this Prometheus yet" state and a 403 "only the owner", not errors to retry forever.
  const loadSettings = useCallback((): void => {
    void b.daemon.get(SPEECH_SETTINGS_PATH).then(
      (raw) => {
        const v = parseVoiceSettings(raw)
        setSettings(v)
        setReach(v ? 'ok' : 'absent')
        setReadErr(null)
      },
      (e) => {
        setSettings(null)
        const r = reachOf(e)
        setReach(r)
        setReadErr(r === 'error' ? ipcErrorMessage(e, 'the voice settings could not be read') : null)
      }
    )
  }, [])
  useEffect(() => { loadSettings() }, [loadSettings])

  const loadBackends = useCallback((): void => {
    void b.daemon.get(SPEECH_BACKENDS_PATH).then(
      (raw) => {
        const v = parseSpeechBackends(raw)
        setBackends(v)
        setBackendsReach(v ? 'ok' : 'absent')
        setBackendsErr(null)
      },
      (e) => {
        setBackends(null)
        const r = reachOf(e)
        setBackendsReach(r)
        setBackendsErr(r === 'error' ? ipcErrorMessage(e, 'the speech engines could not be read') : null)
      }
    )
  }, [])
  useEffect(() => { loadBackends() }, [loadBackends])

  useEffect(() => {
    void b.settings.get(VOICE_ROUTE_KEY).then((raw) => setRoute(parseVoiceRoute(raw))).catch(() => undefined)
    void b.settings.get(VOICE_HANDS_FREE_KEY).then((raw) => setHandsFree(parseHandsFree(raw))).catch(() => undefined)
    void b.settings.get(VOICE_PTT_KEY).then((raw) => setPttKey(parsePttKey(raw))).catch(() => undefined)
    void b.settings.get(VOICE_DEVICE_FALLBACK_KEY).then((raw) => setDeviceFallback(parseDeviceFallback(raw))).catch(() => undefined)
    // Hands-free's listener is the oara integration's (detecting speech stays on the device), so say when it is missing.
    void b.integrations.status().then(
      (st) => setOaraListener(st.some((s) => s.entry.id === 'oara' && s.entry.enabled)),
      () => setOaraListener(false)
    )
  }, [])

  // The device's own voices: the synthesiser lists them late (voiceschanged), and a computer may have none.
  useEffect(() => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      setDeviceVoices(0)
      return
    }
    const synth = window.speechSynthesis
    const read = (): void => setDeviceVoices(synth.getVoices().length)
    read()
    synth.addEventListener('voiceschanged', read)
    return () => synth.removeEventListener('voiceschanged', read)
  }, [])

  const flipRoute = useCallback((next: VoiceRoute): void => {
    setRoute(next)
    void b.settings.set(VOICE_ROUTE_KEY, next).catch(() => undefined)
  }, [])
  const keepLocal = useCallback((key: string, value: string): void => {
    void b.settings.set(key, value).catch(() => undefined)
  }, [])

  // One changed field per PUT. The answer is the settings after the change, so the panel shows the daemon's truth
  // (including its warnings, e.g. a change that did not reach the box); a refusal is shown in the route's own words.
  const save = useCallback(async (control: VoiceControl, value: string | number): Promise<boolean> => {
    if (!settings) return false
    const body = settingsPutBody(settings, control, value)
    if (!body) return false
    setSaveErr(null)
    setSaving(true)
    try {
      const raw = await b.daemon.write(SPEECH_SETTINGS_PATH, body, 'PUT')
      const v = parseVoiceSettings(raw)
      if (v) setSettings(v)
      else loadSettings()
      return true
    } catch (e) {
      setSaveErr(refusalWords(e, 'the change was not saved'))
      loadSettings()
      return false
    } finally {
      setSaving(false)
    }
  }, [settings, loadSettings])

  const play = useCallback((which: string): void => {
    setPreviewing(which)
    setPreviewErr(null)
    void b.voice.preview().then((res) => {
      setPreviewing(null)
      if (!res.ok) {
        setPreviewErr(res.error)
        return
      }
      // Stop and replace any previous preview; the object URL is revoked when replaced/unmounted.
      audioRef.current?.pause()
      if (urlRef.current) URL.revokeObjectURL(urlRef.current)
      const bin = atob(res.audioBase64)
      const bytes = new Uint8Array(bin.length)
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
      const url = URL.createObjectURL(new Blob([bytes], { type: 'audio/wav' }))
      urlRef.current = url
      const el = new Audio(url)
      audioRef.current = el
      void el.play().catch(() => setPreviewErr('the preview could not be played'))
    }).catch((e) => {
      setPreviewing(null)
      setPreviewErr(ipcErrorMessage(e, 'the preview failed'))
    })
  }, [])
  useEffect(() => () => {
    audioRef.current?.pause()
    if (urlRef.current) URL.revokeObjectURL(urlRef.current)
  }, [])

  /** A voice's play button. The speak route has no voice of its own (it speaks with what the box holds), so playing
   *  another voice chooses it first: the button says so in its title, and a refused change plays nothing. */
  const playVoice = useCallback(async (voice: string): Promise<void> => {
    if (settings && settings.voice !== voice) {
      setPreviewing(voice)
      const ok = await save('voice', voice)
      if (!ok) {
        setPreviewing(null)
        return
      }
    }
    play(voice)
  }, [settings, save, play])

  const selectEngine = useCallback((half: SpeechHalf, id: string): void => {
    setEngineErr(null)
    setEngineBusy(true)
    setTests((t) => ({ ...t, [half]: undefined }))
    void b.daemon.write(SPEECH_BACKENDS_PATH, backendSelectBody(half, id), 'PUT').then(
      (raw) => {
        setEngineBusy(false)
        const v = parseSpeechBackends(raw)
        if (v) setBackends(v)
        else loadBackends()
        loadSettings() // another engine offers other voices and models
      },
      (e) => {
        setEngineBusy(false)
        setEngineErr(refusalWords(e, 'the engine was not changed'))
        loadBackends()
      }
    )
  }, [loadBackends, loadSettings])

  const testEngine = useCallback((half: SpeechHalf, id: string): void => {
    setTests((t) => ({ ...t, [half]: 'testing' }))
    void b.daemon.write(SPEECH_BACKENDS_TEST_PATH, { half, id }, 'POST').then(
      (raw) => {
        const r = parseEngineTest(raw)
        setTests((t) => ({ ...t, [half]: r ?? { ok: false, state: 'unknown', detail: 'Prometheus answered the test with something Beacon does not read' } }))
      },
      (e) => {
        const status = httpStatusFromError(e)
        if (status === 404 || status === 405) {
          setTestAbsent(true)
          setTests((t) => ({ ...t, [half]: undefined }))
          return
        }
        setTests((t) => ({ ...t, [half]: { ok: false, state: 'down', detail: refusalWords(e, 'the test did not run') } }))
      }
    )
  }, [])

  const onAdded = useCallback((v: SpeechBackendsView | null): void => {
    setTests({}) // the added engine is now in use: an earlier test was of another one
    if (v) setBackends(v)
    else loadBackends()
    loadSettings()
  }, [loadBackends, loadSettings])

  const onRoute = route === 'prometheus'
  const controlsOff = !onRoute || reach !== 'ok' || saving
  const settingsLine = reach ? reachLine(reach, 'settings') : null
  const has = (c: VoiceControl): boolean => !!settings && !!settings.wire[c]
  const isFixed = (c: VoiceControl): boolean => !!settings && settings.fixed.includes(c)
  const synthOk = deviceVoices !== null && deviceVoices > 0

  return (
    <div style={card} data-testid="voice-section">
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <span style={{ ...cardTitle, flex: 1 }}>Voice — through Prometheus</span>
        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--c-text-dim)' }}>
          Route
          <select
            style={{ ...selectStyle, minWidth: 0 }}
            value={route}
            onChange={(e) => flipRoute(parseVoiceRoute(e.target.value))}
            data-testid="voice-route-select"
            title="The legacy direct bridge stays available until the old voice stack is retired"
          >
            <option value="prometheus">Prometheus (speech route)</option>
            <option value="bridge">Legacy bridge (direct)</option>
          </select>
        </label>
      </div>
      <div style={dim}>
        {onRoute
          ? 'Voice goes through Prometheus only — the daemon owns the voice box. The choices marked “this computer” are kept for this Prometheus only.'
          : 'Voice talks to the oara bridge directly (the old path). Kept until the old voice stack is retired; switch back to Prometheus when it is.'}
      </div>
      {settingsLine ? <div style={dim} data-testid={`voice-settings-${reach === 'owner_only' ? 'owner-only' : reach}`}>{settingsLine}</div> : null}
      {reach === 'error' && readErr ? <div style={errText} data-testid="voice-settings-error">{readErr}</div> : null}
      {reach === 'ok' && settings && !settings.configured ? <div style={dim}>No voice box is set up on this Prometheus.</div> : null}

      {/* ── Voice ─────────────────────────────────────────────────────────────────────────── */}
      <div style={part} data-testid="voice-part-voice">
        <span style={partTitle}>Voice</span>
        {reach === 'ok' && settings && has('voice') ? (
          <VoiceList
            settings={settings}
            disabled={controlsOff || isFixed('voice')}
            canPlay={onRoute}
            previewing={previewing}
            onPlay={(v) => void playVoice(v)}
          />
        ) : (
          <div style={rowStyle}>
            <span style={labelStyle}>Current voice</span>
            <button style={playBtn(previewing !== null || !onRoute)} disabled={previewing !== null || !onRoute} onClick={() => play('current')} data-testid="voice-preview" title="Hear the voice Prometheus speaks with now">
              {previewing === 'current' ? '…' : '▶'}
            </button>
            {reach === 'ok' && settings ? <span style={dim}>This Prometheus doesn’t offer a choice of voice.</span> : null}
          </div>
        )}
        {reach === 'ok' && settings ? (
          has('speed') ? (
            <SettingSelect
              label="Speed"
              value={settings.speed !== null ? String(settings.speed) : null}
              options={numChoices(rangeSteps(settings.speedRange, 0.25, SPEED_PRESETS, settings.speed))}
              disabled={controlsOff || isFixed('speed')}
              onChange={(v) => void save('speed', Number(v))}
            />
          ) : <div style={dim}>This Prometheus has no speed setting.</div>
        ) : null}
      </div>

      {/* ── Listening ─────────────────────────────────────────────────────────────────────── */}
      <div style={part} data-testid="voice-part-listening">
        <span style={partTitle}>Listening</span>
        {reach === 'ok' && settings ? (
          has('sensitivity') ? (
            <SettingSelect
              label="Silence sensitivity"
              value={settings.sensitivity !== null ? String(settings.sensitivity) : null}
              options={numChoices(rangeSteps(settings.sensitivityRange, 0.1, VAD_PRESETS, settings.sensitivity))}
              disabled={controlsOff || isFixed('sensitivity')}
              onChange={(v) => void save('sensitivity', Number(v))}
              testId="voice-setting-sensitivity"
            >
              <span style={{ ...dim, fontSize: 11 }}>lower waits longer before your turn ends</span>
            </SettingSelect>
          ) : <div style={dim} data-testid="voice-sensitivity-absent">This Prometheus has no silence sensitivity setting.</div>
        ) : null}
        {reach === 'ok' && settings && has('silenceGate') ? (
          <SettingSelect
            label="Level gate"
            value={settings.silenceGateRms !== null ? String(settings.silenceGateRms) : null}
            options={numChoices(rangeSteps(settings.gateRange, 50, GATE_PRESETS, settings.silenceGateRms))}
            disabled={controlsOff || isFixed('silenceGate')}
            onChange={(v) => void save('silenceGate', Number(v))}
            testId="voice-setting-level-gate"
          >
            <span style={{ ...dim, fontSize: 11 }}>sound quieter than this is not sent to speech-to-text · 0 turns it off</span>
          </SettingSelect>
        ) : null}
        <Toggle
          label="Hands-free"
          on={handsFree}
          onChange={(v) => { setHandsFree(v); keepLocal(VOICE_HANDS_FREE_KEY, onOff(v)) }}
          testId="voice-hands-free"
        >
          <span style={{ ...dim, fontSize: 11 }}>
            {oaraListener === false ? 'needs the oara integration’s listener, which isn’t set up here' : 'this computer · offers the Voice control beside the composer'}
          </span>
        </Toggle>
        <div style={rowStyle}>
          <span style={labelStyle}>Push-to-talk key</span>
          <select
            style={{ ...selectStyle, minWidth: 0 }}
            value={pttKey}
            onChange={(e) => { const k = parsePttKey(e.target.value); setPttKey(k); keepLocal(VOICE_PTT_KEY, k) }}
            data-testid="voice-ptt-key"
          >
            {PTT_KEYS.map((k) => <option key={k.code || 'off'} value={k.code}>{k.label}</option>)}
          </select>
          <span style={{ ...dim, fontSize: 11 }}>{pttKey ? 'this computer · hold it while Beacon is in front, release to send' : 'this computer'}</span>
        </div>
      </div>

      {/* ── Engines ───────────────────────────────────────────────────────────────────────── */}
      <div style={part} data-testid="voice-part-engines">
        <span style={partTitle}>Engines</span>
        {backendsReach && backendsReach !== 'ok' ? (
          <div style={backendsReach === 'error' ? errText : dim} data-testid={`voice-engines-${backendsReach === 'owner_only' ? 'owner-only' : backendsReach}`}>
            {reachLine(backendsReach, 'engines') ?? backendsErr}
          </div>
        ) : null}
        {backendsReach === 'ok' && backends ? (
          <>
            <EnginePicker
              half="stt"
              label="Speech-to-text"
              data={backends.stt}
              health={health?.stt}
              disabled={!onRoute || engineBusy}
              test={tests.stt}
              testAbsent={testAbsent}
              onSelect={selectEngine}
              onTest={testEngine}
              onAdded={onAdded}
            />
            <EnginePicker
              half="tts"
              label="Text-to-speech"
              data={backends.tts}
              health={health?.tts}
              disabled={!onRoute || engineBusy}
              test={tests.tts}
              testAbsent={testAbsent}
              onSelect={selectEngine}
              onTest={testEngine}
              onAdded={onAdded}
            />
            {testAbsent ? <div style={dim} data-testid="voice-engine-test-absent">This Prometheus can’t test an engine yet; the dot shows its last health check.</div> : null}
            {engineErr ? <div style={errText} data-testid="voice-engine-error">{engineErr}</div> : null}
          </>
        ) : (
          // No engine choice here: the health of what it uses, and the box's own model and engine when its settings
          // answer names them.
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }} data-testid="voice-health">
            {healthErr ? <div style={errText}>{healthErr}</div> : null}
            {health ? (
              <>
                <HealthRow testId="voice-health-stt" label="Speech-to-text" h={health.stt} />
                <HealthRow testId="voice-health-tts" label="Text-to-speech" h={health.tts} />
              </>
            ) : healthErr ? null : <div style={dim}>checking the voice components…</div>}
          </div>
        )}
        {reach === 'ok' && settings && has('sttModel') ? (
          <SettingSelect
            label="STT model"
            value={settings.sttModel}
            options={settings.sttModels.map((m) => ({ value: m.id, label: m.tier ? `${m.id} (${m.tier})` : m.id }))}
            disabled={controlsOff || isFixed('sttModel')}
            onChange={(v) => void save('sttModel', v)}
          >
            {isFixed('sttModel') ? <span style={{ ...dim, fontSize: 11 }}>set by the voice box when it starts</span> : null}
          </SettingSelect>
        ) : null}
        {reach === 'ok' && settings && has('ttsEngine') ? (
          <SettingSelect
            label="TTS engine"
            value={settings.ttsEngine}
            options={settings.ttsEngines.map((e) => ({
              value: e.id,
              label: e.available ? e.id : `${e.id} (not available${e.reason ? `: ${e.reason}` : ''})`,
              disabled: !e.available
            }))}
            disabled={controlsOff || isFixed('ttsEngine')}
            onChange={(v) => void save('ttsEngine', v)}
          />
        ) : null}
      </div>

      {/* ── Fallback ──────────────────────────────────────────────────────────────────────── */}
      <div style={part} data-testid="voice-part-fallback">
        <span style={partTitle}>Fallback</span>
        {synthOk || deviceVoices === null ? (
          <Toggle
            label="This computer’s voice"
            on={deviceFallback}
            onChange={(v) => { setDeviceFallback(v); keepLocal(VOICE_DEVICE_FALLBACK_KEY, onOff(v)) }}
            testId="voice-device-fallback"
          >
            <span style={{ ...dim, fontSize: 11 }}>this computer · reads the reply aloud when the voice box is down</span>
          </Toggle>
        ) : (
          <div style={dim} data-testid="voice-device-fallback-absent">This computer has no voice of its own to fall back on.</div>
        )}
        {!onRoute ? <div style={dim}>The fallback works on the Prometheus route only.</div> : null}
      </div>

      {settings?.discovery === 'unavailable' ? (
        <div style={dim}>The voice box could not list what it offers, so these are fixed steps. Prometheus still checks each change.</div>
      ) : null}
      {settings?.pending ? <div style={dim}>A saved change takes effect when Prometheus restarts.</div> : null}
      {settings?.warnings.map((w, i) => <div key={i} style={{ color: 'var(--c-warn)', fontSize: 12 }}>{w}</div>)}
      {saveErr ? <div style={errText} data-testid="voice-save-error">{saveErr}</div> : null}
      {previewErr ? <div style={errText} data-testid="voice-preview-error">{previewErr}</div> : null}
    </div>
  )
}

function HealthRow({ label, h, testId }: { label: string; h: SpeechHalfHealth; testId: string }) {
  return (
    <div style={rowStyle} data-testid={testId}>
      <span style={badge(dotColor(halfDot(h)))} />
      <span style={labelStyle}>{label}</span>
      <span style={{ ...mono, fontSize: 11 }}>{halfHealthLabel(h)}</span>
    </div>
  )
}

/** The voices the box offers, each with a play button. The current one is marked; playing another chooses it. */
function VoiceList({ settings, disabled, canPlay, previewing, onPlay }: {
  settings: VoiceSettingsView
  disabled: boolean
  canPlay: boolean
  previewing: string | null
  onPlay: (voice: string) => void
}) {
  const voices = settings.voices.length > 0 ? settings.voices : settings.voice ? [settings.voice] : []
  const ordered = settings.voice && !voices.includes(settings.voice) ? [settings.voice, ...voices] : voices
  if (ordered.length === 0) return <div style={dim}>The voice box listed no voices.</div>
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 2, maxHeight: 220, overflowY: 'auto' }} data-testid="voice-list" role="list">
      {ordered.map((v) => {
        const current = v === settings.voice
        const off = previewing !== null || !canPlay || (!current && disabled)
        return (
          <div key={v} style={{ ...rowStyle, minHeight: 26 }} role="listitem" data-testid={`voice-item-${v}`}>
            <button
              style={playBtn(off)}
              disabled={off}
              onClick={() => onPlay(v)}
              aria-label={current ? `Play ${v}` : `Switch to ${v} and play it`}
              title={current ? 'Hear this voice' : 'Switches Prometheus to this voice, then plays it'}
              data-testid={current ? 'voice-preview' : `voice-play-${v}`}
            >
              {previewing === v || (current && previewing === 'current') ? '…' : '▶'}
            </button>
            <span style={{ ...mono, fontWeight: current ? 600 : 400 }}>{v}</span>
            {current ? <span style={{ ...dim, fontSize: 11 }}>in use</span> : null}
          </div>
        )
      })}
      {settings.fixed.includes('voice') ? <span style={{ ...dim, fontSize: 11 }}>the voice is fixed on this Prometheus</span> : null}
    </div>
  )
}

/** One half's engine choice: the picker, its status dot, Test, and Add custom. */
function EnginePicker({ half, label, data, health, disabled, test, testAbsent, onSelect, onTest, onAdded }: {
  half: SpeechHalf
  label: string
  data: SpeechBackendHalf
  health: SpeechHalfHealth | undefined
  disabled: boolean
  test: EngineTestResult | 'testing' | undefined
  testAbsent: boolean
  onSelect: (half: SpeechHalf, id: string) => void
  onTest: (half: SpeechHalf, id: string) => void
  onAdded: (v: SpeechBackendsView | null) => void
}) {
  const [adding, setAdding] = useState(false)
  const current: SpeechEngine | undefined = data.engines.find((e) => e.id === data.current)
  // The dot: a test's answer first, then the engine's own state, then the route's health for the half in use.
  const dot: Dot =
    test && test !== 'testing' ? test.state : current && current.state !== 'unknown' ? current.state : halfDot(health)
  const engineLabel = (e: SpeechEngine): string => `${e.label}${e.model ? ` · ${e.model}` : ''}${e.kind === 'custom' ? ' (custom)' : ''}`
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }} data-testid={`voice-engine-${half}`}>
      <div style={rowStyle}>
        <span style={badge(dotColor(dot))} data-testid={`voice-engine-${half}-dot`} title={dot} />
        <span style={{ ...labelStyle, width: 136 }}>{label}</span>
        <select
          style={{ ...selectStyle, color: disabled ? 'var(--c-text-faint)' : 'var(--c-text)' }}
          disabled={disabled || data.engines.length === 0}
          value={data.current ?? ''}
          onChange={(e) => onSelect(half, e.target.value)}
          data-testid={`voice-engine-${half}-select`}
        >
          {!current ? <option value={data.current ?? ''}>{data.current ?? 'none chosen'}</option> : null}
          {data.engines.map((e) => <option key={e.id} value={e.id}>{engineLabel(e)}</option>)}
        </select>
        {!testAbsent ? (
          <button
            style={btn(disabled || !data.current || test === 'testing')}
            disabled={disabled || !data.current || test === 'testing'}
            onClick={() => data.current && onTest(half, data.current)}
            data-testid={`voice-engine-${half}-test`}
          >
            {test === 'testing' ? 'Testing…' : 'Test'}
          </button>
        ) : null}
        {data.canAddCustom && !adding ? (
          <button style={btn(disabled)} disabled={disabled} onClick={() => setAdding(true)} data-testid={`voice-engine-${half}-add`}>Add custom…</button>
        ) : null}
      </div>
      {test && test !== 'testing' ? (
        <div style={{ ...(test.ok ? dim : errText), paddingLeft: 164 }} data-testid={`voice-engine-${half}-test-result`}>
          {test.ok ? `Answered${test.detail ? ` — ${test.detail}` : ''}` : `Did not answer${test.detail ? ` — ${test.detail}` : ''}`}
        </div>
      ) : null}
      {current?.state === 'down' && current.reason && !(test && test !== 'testing') ? (
        <div style={{ ...errText, paddingLeft: 164 }}>{current.reason}</div>
      ) : null}
      {current?.kind === 'custom' ? (
        <div style={{ ...dim, fontSize: 11, paddingLeft: 164 }}>{current.keySet ? 'a key is kept for it (never shown)' : 'no key kept for it'}</div>
      ) : null}
      {!data.canAddCustom ? null : adding ? (
        <CustomEngineForm half={half} onDone={(v) => { setAdding(false); if (v !== undefined) onAdded(v) }} />
      ) : null}
    </div>
  )
}

/**
 * Add a custom engine: a name, an address, a model and a key. The key field is UNCONTROLLED: its value is read once,
 * on Save, the field is emptied at once, and the value goes to main on voice.addBackend — never into React state,
 * never into a log, and never shown again. A refusal comes back with the key already taken out by main.
 */
function CustomEngineForm({ half, onDone }: { half: SpeechHalf; onDone: (v: SpeechBackendsView | null | undefined) => void }) {
  const [name, setName] = useState('')
  const [url, setUrl] = useState('')
  const [model, setModel] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const keyRef = useRef<HTMLInputElement | null>(null)

  const submit = (): void => {
    const problem = customEngineProblem({ label: name, url, model, key: keyRef.current?.value ?? '' })
    if (problem) {
      setErr(problem)
      return
    }
    const field = keyRef.current
    const key = field?.value ?? ''
    if (field) field.value = '' // emptied before the request goes: a failed save asks for the key again
    setErr(null)
    setBusy(true)
    void b.voice.addBackend({ half, label: name, url, model, key }).then(
      (res) => {
        setBusy(false)
        if (res.ok) onDone(res.backends)
        else setErr(res.error)
      },
      (e) => {
        setBusy(false)
        setErr(ipcErrorMessage(e, 'the engine was not added'))
      }
    )
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: 10, marginLeft: 150, border: '1px dashed var(--c-line)', borderRadius: 8 }} data-testid={`voice-engine-${half}-form`}>
      <div style={rowStyle}>
        <span style={{ ...labelStyle, width: 70 }}>Name</span>
        <input style={inputStyle} value={name} onChange={(e) => setName(e.target.value)} placeholder="optional" maxLength={64} spellCheck={false} data-testid="voice-custom-name" />
      </div>
      <div style={rowStyle}>
        <span style={{ ...labelStyle, width: 70 }}>Address</span>
        <input style={inputStyle} value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://…" spellCheck={false} autoComplete="off" data-testid="voice-custom-url" />
      </div>
      <div style={rowStyle}>
        <span style={{ ...labelStyle, width: 70 }}>Model</span>
        <input style={inputStyle} value={model} onChange={(e) => setModel(e.target.value)} maxLength={128} spellCheck={false} autoComplete="off" data-testid="voice-custom-model" />
      </div>
      <div style={rowStyle}>
        <span style={{ ...labelStyle, width: 70 }}>Key</span>
        <input
          style={inputStyle}
          ref={keyRef}
          type="password"
          defaultValue=""
          placeholder="optional"
          autoComplete="new-password"
          spellCheck={false}
          data-testid="voice-custom-key"
        />
      </div>
      <div style={{ ...dim, fontSize: 11 }}>Prometheus keeps the key. Beacon sends it once and never shows it again.</div>
      <div style={{ display: 'flex', gap: 8 }}>
        <button style={btn(busy)} disabled={busy} onClick={submit} data-testid="voice-custom-save">{busy ? 'Adding…' : 'Add and use'}</button>
        <button style={btn(busy)} disabled={busy} onClick={() => { if (keyRef.current) keyRef.current.value = ''; onDone(undefined) }} data-testid="voice-custom-cancel">Cancel</button>
      </div>
      {err ? <div style={errText} data-testid="voice-custom-error">{err}</div> : null}
    </div>
  )
}
