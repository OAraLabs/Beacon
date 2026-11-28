import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import {
  VOICE_ROUTE_KEY,
  parseVoiceRoute,
  parseSpeechHealth,
  parseVoiceSettings,
  settingsPutBody,
  settingsReach,
  SPEECH_SETTINGS_PATH,
  settingsRefusal,
  rangeSteps,
  halfHealthLabel,
  SPEED_PRESETS,
  VAD_PRESETS,
  GATE_PRESETS,
  type SpeechHealth,
  type VoiceRoute,
  type VoiceSettingsReach,
  type VoiceSettingsView,
  type VoiceSettingField
} from '@shared/speech-route'
import { ipcErrorMessage } from '@shared/voice-gate'
import { httpStatusFromError } from '@shared/daemon-api'

// Voice — Prometheus's own voice, on the Integrations page (feat/voice-speech-route).
//
// NOT an integration entry: the generic contract below renders OTHER apps from their manifests;
// this card is Beacon's own voice through Prometheus (the speech route), so it lives above the
// connector list as its own section. Health comes from GET /api/speech (per component: STT, TTS);
// the settings controls read GET /api/speech/settings and write PUT (Prometheus PR 970). A daemon
// without that route (404) or a device that is not the owner's (403) gets one plain line instead of
// empty dropdowns. The preview
// button speaks one sentence through POST /api/speech/speak with the daemon's current settings.
//
// The route switch is the retirement flag for the legacy direct bridge (:8015): 'prometheus' is
// the default; 'bridge' keeps the old path until the old oara-voice stack is retired. It is a
// local setting (settings KV), read by main on every voice request — no restart needed.
//
// Data flows only through window.beacon: daemon.get/write for the API (main owns the address and
// bearer), voice.preview for the audio (main collects the WAV; the renderer only plays it).

const b = window.beacon

const card: CSSProperties = { background: 'var(--c-base)', border: '1px solid var(--c-line)', borderRadius: 10, padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }
const cardTitle: CSSProperties = { fontSize: 11, textTransform: 'uppercase', letterSpacing: 1, color: 'var(--c-text-faint)' }
const dim: CSSProperties = { color: 'var(--c-text-dim)', fontSize: 12 }
const mono: CSSProperties = { fontFamily: 'var(--font-mono, monospace)', fontSize: 12 }
const badge = (color: string): CSSProperties => ({ display: 'inline-block', width: 8, height: 8, borderRadius: 4, background: color, marginRight: 6, flexShrink: 0 })
const btn = (disabled = false): CSSProperties => ({ padding: '5px 12px', borderRadius: 6, cursor: disabled ? 'not-allowed' : 'pointer', fontSize: 12, border: '1px solid var(--c-line)', background: 'var(--c-inset)', color: disabled ? 'var(--c-text-faint)' : 'var(--c-text)' })
const selectStyle: CSSProperties = { ...mono, background: 'var(--c-inset)', border: '1px solid var(--c-line)', borderRadius: 6, padding: '4px 8px', color: 'var(--c-text)', minWidth: 160 }
const rowStyle: CSSProperties = { display: 'flex', alignItems: 'center', gap: 10, minHeight: 30 }
const labelStyle: CSSProperties = { fontSize: 12.5, width: 150, flexShrink: 0 }

function healthColor(state: 'ok' | 'down' | 'unknown', configured: boolean): string {
  if (!configured) return 'var(--c-text-faint)'
  return state === 'ok' ? 'var(--online)' : state === 'down' ? 'var(--c-err)' : 'var(--c-warn)'
}

interface Choice { value: string; label: string; disabled?: boolean }

/** One dropdown row. No choices → the control is shown disabled with the current value, so the panel never invents
 *  choices the voice box did not offer. */
function SettingSelect({ label, value, options, disabled, onChange, children }: {
  label: string
  value: string | null
  options: Choice[]
  disabled?: boolean
  onChange: (v: string) => void
  children?: ReactNode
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
        data-testid={`voice-setting-${label.toLowerCase().replace(/\s+/g, '-')}`}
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

const numChoices = (steps: number[]): Choice[] => steps.map((n) => ({ value: String(n), label: String(n) }))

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
  const [previewing, setPreviewing] = useState(false)
  const [previewErr, setPreviewErr] = useState<string | null>(null)
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const urlRef = useRef<string | null>(null)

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
        const r = settingsReach(httpStatusFromError(e))
        setReach(r)
        setReadErr(r === 'error' ? ipcErrorMessage(e, 'the voice settings could not be read') : null)
      }
    )
  }, [])
  useEffect(() => { loadSettings() }, [loadSettings])

  useEffect(() => {
    void b.settings.get(VOICE_ROUTE_KEY).then((raw) => setRoute(parseVoiceRoute(raw))).catch(() => undefined)
  }, [])

  const flipRoute = useCallback((next: VoiceRoute): void => {
    setRoute(next)
    void b.settings.set(VOICE_ROUTE_KEY, next).catch(() => undefined)
  }, [])

  // One changed field per PUT. The answer is the settings after the change, so the panel shows the daemon's truth
  // (including its warnings, e.g. a change that did not reach the box); a refusal is shown in the route's own words.
  const save = useCallback((field: VoiceSettingField, value: string | number): void => {
    setSaveErr(null)
    setSaving(true)
    void b.daemon.write(SPEECH_SETTINGS_PATH, settingsPutBody(field, value), 'PUT').then(
      (raw) => {
        setSaving(false)
        const v = parseVoiceSettings(raw)
        if (v) setSettings(v)
        else loadSettings()
      },
      (e) => {
        setSaving(false)
        const msg = e instanceof Error ? e.message : ''
        const dash = msg.indexOf(' — ')
        const words = dash >= 0 ? settingsRefusal(msg.slice(dash + 3)) : null
        setSaveErr(words ?? ipcErrorMessage(e, 'the change was not saved'))
        loadSettings()
      }
    )
  }, [loadSettings])

  const preview = useCallback((): void => {
    setPreviewing(true)
    setPreviewErr(null)
    void b.voice.preview().then((res) => {
      setPreviewing(false)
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
      setPreviewing(false)
      setPreviewErr(ipcErrorMessage(e, 'the preview failed'))
    })
  }, [])
  useEffect(() => () => {
    audioRef.current?.pause()
    if (urlRef.current) URL.revokeObjectURL(urlRef.current)
  }, [])

  const controlsOff = route !== 'prometheus' || reach !== 'ok' || saving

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
        {route === 'prometheus'
          ? 'Voice goes through Prometheus only — the daemon owns the voice box. Hands-free listening still uses the oara integration’s listener when one is connected.'
          : 'Voice talks to the oara bridge directly (the old path). Kept until the old voice stack is retired; switch back to Prometheus when it is.'}
      </div>

      {/* Health per component — the speech route's own record, never a local guess. */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }} data-testid="voice-health">
        {healthErr ? <div style={{ color: 'var(--c-err-text)', fontSize: 12 }}>{healthErr}</div> : null}
        {health ? (
          <>
            <div style={rowStyle} data-testid="voice-health-stt">
              <span style={badge(healthColor(health.stt.state, health.stt.configured))} />
              <span style={labelStyle}>Speech-to-text</span>
              <span style={{ ...mono, fontSize: 11 }}>{halfHealthLabel(health.stt)}</span>
            </div>
            <div style={rowStyle} data-testid="voice-health-tts">
              <span style={badge(healthColor(health.tts.state, health.tts.configured))} />
              <span style={labelStyle}>Text-to-speech</span>
              <span style={{ ...mono, fontSize: 11 }}>{halfHealthLabel(health.tts)}</span>
            </div>
          </>
        ) : healthErr ? null : <div style={dim}>checking the voice components…</div>}
      </div>

      {/* The settings controls. No route, not the owner, or a failed read → one plain line, no empty dropdowns. */}
      {reach === 'absent' ? (
        <div style={dim} data-testid="voice-settings-absent">
          This Prometheus has no voice settings yet (it needs a newer version). Health and the preview work; the choices appear when it does.
        </div>
      ) : null}
      {reach === 'owner_only' ? (
        <div style={dim} data-testid="voice-settings-owner-only">
          Only the owner of this Prometheus can see or change its voice settings. Health and the preview work here.
        </div>
      ) : null}
      {reach !== null && !(reach === 'ok' && settings) ? (
        <div style={rowStyle}>
          <span style={labelStyle}>Current voice</span>
          <button style={btn(previewing || route !== 'prometheus')} disabled={previewing || route !== 'prometheus'} onClick={preview} data-testid="voice-preview">
            {previewing ? 'Speaking…' : 'Preview'}
          </button>
        </div>
      ) : null}
      {reach === 'error' && readErr ? <div style={{ color: 'var(--c-err-text)', fontSize: 12 }} data-testid="voice-settings-error">{readErr}</div> : null}
      {reach === 'ok' && settings ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }} data-testid="voice-settings">
          {!settings.configured ? <div style={dim}>No voice box is set up on this Prometheus.</div> : null}
          <SettingSelect
            label="STT model"
            value={settings.sttModel}
            options={settings.sttModels.map((m) => ({ value: m.id, label: m.tier ? `${m.id} (${m.tier})` : m.id }))}
            disabled={controlsOff}
            onChange={(v) => save('stt_model', v)}
          />
          <SettingSelect
            label="TTS engine"
            value={settings.ttsEngine}
            options={settings.ttsEngines.map((e) => ({
              value: e.id,
              label: e.available ? e.id : `${e.id} (not available${e.reason ? `: ${e.reason}` : ''})`,
              disabled: !e.available
            }))}
            disabled={controlsOff}
            onChange={(v) => save('tts_engine', v)}
          />
          <SettingSelect
            label="Voice"
            value={settings.voice}
            options={settings.voices.map((v) => ({ value: v, label: v }))}
            disabled={controlsOff}
            onChange={(v) => save('voice', v)}
          >
            <button style={btn(previewing || route !== 'prometheus')} disabled={previewing || route !== 'prometheus'} onClick={preview} data-testid="voice-preview">
              {previewing ? 'Speaking…' : 'Preview'}
            </button>
          </SettingSelect>
          <SettingSelect
            label="Speed"
            value={settings.speed !== null ? String(settings.speed) : null}
            options={numChoices(rangeSteps(settings.speedRange, 0.25, SPEED_PRESETS, settings.speed))}
            disabled={controlsOff}
            onChange={(v) => save('speed', Number(v))}
          />
          <SettingSelect
            label="Listening sensitivity"
            value={settings.vadSensitivity !== null ? String(settings.vadSensitivity) : null}
            options={numChoices(rangeSteps(settings.vadRange, 0.1, VAD_PRESETS, settings.vadSensitivity))}
            disabled={controlsOff}
            onChange={(v) => save('vad_sensitivity', Number(v))}
          />
          <SettingSelect
            label="Silence threshold"
            value={settings.silenceGateRms !== null ? String(settings.silenceGateRms) : null}
            options={numChoices(rangeSteps(settings.gateRange, 50, GATE_PRESETS, settings.silenceGateRms))}
            disabled={controlsOff}
            onChange={(v) => save('silence_gate_rms', Number(v))}
          />
          {settings.discovery === 'unavailable' ? (
            <div style={dim}>The voice box could not list what it offers, so these are fixed steps. Prometheus still checks each change.</div>
          ) : null}
          {settings.pending ? <div style={dim}>A saved change takes effect when Prometheus restarts.</div> : null}
          {settings.warnings.map((w, i) => <div key={i} style={{ color: 'var(--c-warn)', fontSize: 12 }}>{w}</div>)}
          {saveErr ? <div style={{ color: 'var(--c-err-text)', fontSize: 12 }} data-testid="voice-save-error">{saveErr}</div> : null}
        </div>
      ) : null}
      {previewErr ? <div style={{ color: 'var(--c-err-text)', fontSize: 12 }} data-testid="voice-preview-error">{previewErr}</div> : null}
    </div>
  )
}