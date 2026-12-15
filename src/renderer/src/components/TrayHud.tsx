import { useEffect, useState, type CSSProperties } from 'react'
import type { ApprovalRequest, ConnectionStatus } from '@shared/ipc'
import { formatRecordElapsed, idleSkillRecordState, type SkillRecordState } from '@shared/skill-record'
import { fmtUptime, type AgentStatusDTO } from '@shared/daemon-api'
import { eventRowTs, type EventRow } from '@shared/gateway-events'
import { Icon } from './Icon'
import { OaraMark } from './OaraMark'

/** Unified Menu-Bar Popover (#hud) — parked directly under the Armilla menu-bar icon.
 * Combines 1-tap circular icon launchers for Screen Lasso, Record Skill, and Box-to-Act
 * with live Beacon status, pending approvals, Micro-Soul Deck, and Open Beacon. */

const MONO = 'var(--font-mono, ui-monospace, Menlo, monospace)'
const POLL_MS = 5_000

function rel(ms: number): string {
  const s = Math.floor((Date.now() - ms) / 1000)
  if (s < 60) return `${s}s ago`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m ago`
  return `${Math.floor(m / 60)}h ago`
}

function formatAccelShort(accel: string): string {
  if (!accel) return 'No hotkey'
  const isMac = typeof navigator !== 'undefined' && /mac/i.test(navigator.platform)
  if (!isMac) return accel.replace('CommandOrControl', 'Ctrl')
  return accel
    .replace('CommandOrControl', '⌘')
    .replace('Shift', '⇧')
    .replace('Alt', '⌥')
    .replace(/\+/g, '')
}

const STATE_DOT: Record<ConnectionStatus['state'], string> = {
  connected: 'var(--c-ok)',
  connecting: 'var(--c-warn)',
  reconnecting: 'var(--c-warn)',
  failed: 'var(--c-err)',
  idle: 'var(--c-idle)'
}

const iconHeaderBtn: CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  width: 28,
  height: 28,
  borderRadius: 'var(--r-round)',
  border: '1px solid var(--c-line)',
  background: 'var(--c-inset)',
  color: 'var(--c-text-dim)',
  cursor: 'pointer',
  padding: 0
}

const heroTileBtn: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  gap: 6,
  padding: '10px 6px',
  borderRadius: 'var(--r-3)',
  border: '1px solid var(--c-line)',
  background: 'var(--c-raise)',
  color: 'var(--c-text)',
  cursor: 'pointer',
  font: 'inherit',
  minWidth: 0
}

const circleIconWrap = (variant: 'lasso' | 'record' | 'recording' | 'act'): CSSProperties => ({
  width: 44,
  height: 44,
  borderRadius: 'var(--r-round)',
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  border:
    variant === 'recording'
      ? '2px solid var(--c-err)'
      : variant === 'lasso'
        ? '1.5px solid var(--sang)'
        : variant === 'record'
          ? '1.5px solid var(--c-err)'
          : '1.5px solid var(--c-arc)',
  background:
    variant === 'recording'
      ? 'var(--c-err)'
      : variant === 'lasso'
        ? 'var(--sang)'
        : 'var(--c-inset)',
  color:
    variant === 'recording' || variant === 'lasso'
      ? 'var(--on-sang)'
      : variant === 'record'
        ? 'var(--c-err)'
        : 'var(--c-arc)',
  boxShadow: '0 4px 12px color-mix(in srgb, var(--c-base) 45%, transparent)'
})

const footerBtn: CSSProperties = {
  flex: 1,
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: 6,
  font: 'inherit',
  fontSize: 11.5,
  fontWeight: 500,
  padding: '8px 10px',
  borderRadius: 'var(--r-2)',
  border: '1px solid var(--c-line)',
  background: 'var(--c-inset)',
  color: 'var(--c-text)',
  cursor: 'pointer'
}

export function TrayHud() {
  const [conn, setConn] = useState<ConnectionStatus>({ state: 'idle', gateway: null })
  const [status, setStatus] = useState<AgentStatusDTO | null>(null)
  const [approvals, setApprovals] = useState<ApprovalRequest[]>([])
  const [outboxFailed, setOutboxFailed] = useState(0)
  const [lastEvent, setLastEvent] = useState<{ label: string; ts: number } | null>(null)
  const [recState, setRecState] = useState<SkillRecordState>(idleSkillRecordState)
  const [lassoAccel, setLassoAccel] = useState('')
  const [nowMs, setNowMs] = useState(() => Date.now())

  useEffect(() => {
    const b = window.beacon
    if (!b) return
    const load = (): void => {
      void b.connection.status().then(setConn).catch(() => undefined)
      // An approved device may not read /api/status (Prometheus refuses it), so it is not asked, and the line below says so plainly.
      void b.connection
        .status()
        .then((c) => (c.role === 'limited' ? null : b.daemon.get('/api/status').then((d) => setStatus((d as AgentStatusDTO) ?? null))))
        .catch(() => setStatus(null))
      void b.approvals.list().then(setApprovals).catch(() => undefined)
      void b.outbox.status().then((o) => setOutboxFailed(o.failed)).catch(() => undefined)
      void b.events
        .recent(1)
        .then((rows: EventRow[]) => {
          const r = rows[0]
          if (r) setLastEvent({ label: r.signal_type ?? 'event', ts: eventRowTs(r.timestamp) })
        })
        .catch(() => undefined)
      void b.lasso
        .getPrefs()
        .then((snap) => setLassoAccel(snap.prefs.accelerator))
        .catch(() => undefined)
    }
    load()
    void b.skillRecord.state().then(setRecState).catch(() => undefined)
    const offRec = b.skillRecord.onChanged(setRecState)
    const iv = setInterval(load, POLL_MS)
    const offStatus = b.connection.onStatus(setConn)
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') window.close()
    }
    window.addEventListener('keydown', onKey)
    return () => {
      clearInterval(iv)
      offStatus()
      offRec()
      window.removeEventListener('keydown', onKey)
    }
  }, [])

  useEffect(() => {
    if (recState.status !== 'recording') return
    const iv = setInterval(() => setNowMs(Date.now()), 1000)
    return () => clearInterval(iv)
  }, [recState.status])

  const needs = approvals.length + (outboxFailed > 0 ? 1 : 0)
  const isRecording = recState.status === 'recording'

  return (
    <div
      style={{
        height: '100vh',
        display: 'flex',
        flexDirection: 'column',
        padding: '13px 14px 12px',
        gap: 11,
        boxSizing: 'border-box',
        background: 'var(--c-base)',
        border: '1px solid var(--c-line-bright)',
        borderRadius: 'var(--r-3)'
      }}
      data-testid="tray-hud-popover"
    >
      {/* Header: OAra mark + Beacon title + live connection dot + quick recordings & settings */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
        <OaraMark size={18} />
        <span style={{ fontFamily: 'var(--font-display)', fontSize: 16, fontWeight: 600, color: 'var(--c-text)' }}>Beacon</span>
        <span style={{ width: 7, height: 7, borderRadius: '50%', background: STATE_DOT[conn.state], flex: 'none' }} />
        <span style={{ fontFamily: MONO, fontSize: 9.5, letterSpacing: '0.12em', textTransform: 'uppercase', color: 'var(--c-text-faint)' }}>
          {conn.state}
        </span>
        <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 6 }}>
          <button
            style={iconHeaderBtn}
            onClick={() => void window.beacon?.skillRecord.openFolder()}
            title="Open saved skill recordings folder"
            aria-label="Open recordings folder"
          >
            <Icon name="files" size={14} />
          </button>
          <button
            style={iconHeaderBtn}
            onClick={() => window.beacon?.lasso.openSettings()}
            title="Screen Lasso settings & Micro-Soul Deck"
            aria-label="Screen Lasso settings"
          >
            <Icon name="config" size={14} />
          </button>
        </div>
      </div>

      {/* 3 Circular Hero Icon Launchers */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 8 }} data-testid="tray-hud-hero-grid">
        <button
          style={heroTileBtn}
          onClick={() => void window.beacon?.lasso.start()}
          title="Capture a window or region, annotate, copy, or send with Voice & Micro-Souls"
          data-testid="tray-hud-lasso-btn"
        >
          <span style={circleIconWrap('lasso')}>
            <Icon name="lasso" size={20} />
          </span>
          <span style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--c-text)', whiteSpace: 'nowrap' }}>Screen Lasso</span>
          <span style={{ fontFamily: MONO, fontSize: 10, color: 'var(--c-text-faint)' }}>
            {formatAccelShort(lassoAccel)}
          </span>
        </button>

        <button
          style={heroTileBtn}
          onClick={() => {
            if (isRecording) void window.beacon?.skillRecord.stop()
            else void window.beacon?.lasso.start({ mode: 'record' })
          }}
          title={isRecording ? 'Stop active Skill Recording' : 'Record a screen region as a reusable skill (3-2-1 countdown)'}
          data-testid="tray-hud-record-btn"
        >
          <span style={circleIconWrap(isRecording ? 'recording' : 'record')}>
            <Icon name={isRecording ? 'stop' : 'camera'} size={20} />
          </span>
          <span style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--c-text)', whiteSpace: 'nowrap' }}>
            {isRecording ? 'Stop Rec' : 'Record Skill'}
          </span>
          <span style={{ fontFamily: MONO, fontSize: 10, color: 'var(--c-text-faint)' }}>
            {isRecording ? formatRecordElapsed(recState.startedAt ?? nowMs, nowMs) : '3·2·1 box'}
          </span>
        </button>

        <button
          style={heroTileBtn}
          onClick={() => void window.beacon?.lasso.start({ mode: 'act' })}
          title="Draw a box to launch an approval-gated Computer Use task"
          data-testid="tray-hud-act-btn"
        >
          <span style={circleIconWrap('act')}>
            <Icon name="reticle" size={20} />
          </span>
          <span style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--c-text)', whiteSpace: 'nowrap' }}>Box-to-Act</span>
          <span style={{ fontFamily: MONO, fontSize: 10, color: 'var(--c-text-faint)' }}>Computer Use</span>
        </button>
      </div>

      {/* Live Model & Approvals Card */}
      <div
        style={{
          border: '1px solid var(--c-line)',
          borderColor: needs > 0 ? 'var(--c-amber)' : 'var(--c-line)',
          borderRadius: 'var(--r-3)',
          background: 'var(--c-raise)',
          padding: '10px 12px',
          display: 'flex',
          flexDirection: 'column',
          gap: 6
        }}
      >
        {conn.role === 'limited' ? (
          <div style={{ fontSize: 11, color: 'var(--c-text-dim)', lineHeight: 1.4 }}>
            Approved device: Prometheus&apos;s model and status are for its owner.
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            <span style={{ fontFamily: MONO, fontSize: 11.5, color: 'var(--c-text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {status?.model ?? '—'}
            </span>
            <span style={{ fontFamily: MONO, fontSize: 10, color: 'var(--c-text-faint)' }}>
              {status ? `${status.provider ?? '—'} · up ${fmtUptime(status.uptime_seconds)}` : 'daemon unreachable'}
            </span>
          </div>
        )}

        <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, paddingTop: 4, borderTop: '1px solid var(--c-line)' }}>
          <span style={{ fontFamily: MONO, fontSize: 16, fontVariantNumeric: 'tabular-nums', color: needs > 0 ? 'var(--c-amber)' : 'var(--c-text)' }}>
            {needs}
          </span>
          <span style={{ fontSize: 11.5, color: 'var(--c-text-dim)' }}>
            need{needs === 1 ? 's' : ''} you
            {approvals.length > 0 ? ` · ${approvals.length} approval${approvals.length === 1 ? '' : 's'}` : ''}
            {outboxFailed > 0 ? ` · ${outboxFailed} failed` : ''}
          </span>
        </div>

        <div style={{ fontFamily: MONO, fontSize: 10, color: 'var(--c-text-faint)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {lastEvent ? `last: ${lastEvent.label} · ${rel(lastEvent.ts)}` : 'no recent signals'}
        </div>
      </div>

      {/* Footer Actions */}
      <div style={{ marginTop: 'auto', display: 'flex', flexDirection: 'column', gap: 6 }}>
        <div style={{ display: 'flex', gap: 8 }}>
          <button style={footerBtn} onClick={() => window.beacon?.capture.openMain('')}>
            <Icon name="panel" size={13} />
            <span>Open Beacon</span>
          </button>
          <button style={footerBtn} onClick={() => window.beacon?.lasso.openSettings()}>
            <Icon name="zap" size={13} />
            <span>Micro-Souls</span>
          </button>
        </div>
        <div style={{ textAlign: 'center', fontFamily: MONO, fontSize: 9.5, color: 'var(--c-text-faint)' }}>
          Right-click Armilla icon for classic menu &amp; Quit
        </div>
      </div>
    </div>
  )
}
