import { useEffect, useState, type CSSProperties } from 'react'
import { formatRecordElapsed, idleSkillRecordState, type SkillRecordState } from '@shared/skill-record'

// Floating live Recording Pill (#record-pill) — parked strictly outside the recorded Lasso region
// so the user always sees a clear live timer + 1-click Stop & Save / Cancel controls.

const shellStyle: CSSProperties = {
  width: '100vw',
  height: '100vh',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: 8,
  padding: '0 10px 0 12px',
  boxSizing: 'border-box',
  background: 'var(--c-raise)',
  border: '1px solid var(--sang)',
  borderRadius: 'var(--r-round)',
  color: 'var(--c-text)',
  userSelect: 'none',
  WebkitAppRegion: 'drag'
} as CSSProperties

const dotStyle: CSSProperties = {
  width: 9,
  height: 9,
  borderRadius: 'var(--r-round)',
  background: 'var(--c-err)',
  flexShrink: 0
}

const noDragBtn = (primary: boolean, disabled: boolean): CSSProperties =>
  ({
    padding: '5px 11px',
    borderRadius: 'var(--r-round)',
    border: `1px solid ${primary ? 'var(--sang)' : 'var(--c-line)'}`,
    background: primary ? 'var(--sang)' : 'var(--c-inset)',
    color: disabled ? 'var(--c-text-faint)' : primary ? 'var(--on-sang)' : 'var(--c-text)',
    fontSize: 11,
    fontWeight: primary ? 600 : 500,
    fontFamily: 'inherit',
    cursor: disabled ? 'not-allowed' : 'pointer',
    whiteSpace: 'nowrap',
    WebkitAppRegion: 'no-drag'
  }) as CSSProperties

export function RecordPill() {
  const [recState, setRecState] = useState<SkillRecordState>(idleSkillRecordState)
  const [nowMs, setNowMs] = useState(() => Date.now())
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    const b = window.beacon
    if (!b) return
    void b.skillRecord.state().then(setRecState).catch(() => undefined)
    return b.skillRecord.onChanged(setRecState)
  }, [])

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 500)
    return () => clearInterval(id)
  }, [])

  const elapsed = formatRecordElapsed(recState.startedAt ?? nowMs, nowMs)

  const handleStop = (): void => {
    if (busy) return
    setBusy(true)
    void window.beacon?.skillRecord.stop().finally(() => setBusy(false))
  }

  const handleCancel = (): void => {
    if (busy) return
    setBusy(true)
    void window.beacon?.skillRecord.cancel().finally(() => setBusy(false))
  }

  return (
    <div style={shellStyle} role="status" aria-label="Skill recording active">
      <div style={{ display: 'flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
        <span style={dotStyle} />
        <span style={{ fontFamily: 'var(--font-mono)', fontSize: 12, fontWeight: 600, color: 'var(--c-text)' }}>
          REC {elapsed}
        </span>
        {recState.withAudio ? (
          <span
            style={{
              fontFamily: 'var(--font-mono)',
              fontSize: 10,
              color: 'var(--c-text-dim)',
              whiteSpace: 'nowrap'
            }}
            title="Microphone narration enabled"
          >
            · Mic
          </span>
        ) : null}
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <button style={noDragBtn(true, busy)} disabled={busy} onClick={handleStop} title="Stop recording, save .mov & send to Prometheus">
          {busy ? 'Saving…' : 'Stop & Save'}
        </button>
        <button style={noDragBtn(false, busy)} disabled={busy} onClick={handleCancel} aria-label="Cancel recording" title="Cancel and discard recording">
          ×
        </button>
      </div>
    </div>
  )
}
