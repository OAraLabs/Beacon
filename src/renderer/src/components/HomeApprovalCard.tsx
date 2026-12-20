import type { ApprovalSurface } from '@shared/approval-critical'
import { useEffect, useState, type CSSProperties, useRef } from 'react'
import type { ApprovalDecision, ApprovalRequest } from '@shared/ipc'
import { approvalKey, isTypingTarget } from '@shared/approval-keys'
import { COLLAPSE_AFTER, homeCardView } from '@shared/home-approval'
import { Icon } from './Icon'
import { HomeTierBadge } from './HomeTierBadge'
import { approvalKeysHint, approvalCardStyle, approvalHeaderStyle, approvalNoteStyle, approvalVerbChip } from './ExecApprovalCard'
import { trace } from '../ui-trace-client'

/**
 * The approval card for a Home Assistant control call (docs/HA-UI-DATA-CONTRACT.md §3.1).
 *
 * It renders what the daemon sent in `approval.home`: which devices, their tier, and current → requested
 * state, in the daemon's words. The card decides nothing. Three rules it keeps:
 *
 *   * A tier is a word and a glyph (HomeTierBadge), never a colour alone.
 *   * A lasting option appears only when homeCardView says so (Ordinary, or Sensitive with "Ask once" on
 *     for every device, and the daemon sent an extent). Its text is the daemon's extent, verbatim.
 *   * A Critical call has Deny only, and a sentence saying why.
 *
 * Same keys as the generic card: A approves once, D denies (@shared/approval-keys), and the lasting
 * options sit behind a disclosure, so nothing that outlives the call is one click from Approve.
 */

const body: CSSProperties = { padding: '11px 12px', display: 'flex', flexDirection: 'column', gap: 10 }
const list: CSSProperties = { listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 6 }
const row: CSSProperties = { display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, fontSize: 12.5, lineHeight: 1.4 }
const change: CSSProperties = { fontFamily: 'var(--font-mono)', fontSize: 11.5, color: 'var(--ink-soft)', overflowWrap: 'anywhere' }
const link: CSSProperties = { background: 'transparent', border: 'none', padding: 0, font: 'inherit', fontSize: 11.5, color: 'var(--lapis-text)', cursor: 'pointer', textAlign: 'left' }

function age(ms: number): string {
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000))
  return s < 60 ? `${s}s ago` : `${Math.floor(s / 60)}m ago`
}

export function HomeApprovalCard({
  approval,
  error,
  cannotApprove = null,
  disclosureOpen = false,
  onToggleDisclosure,
  critical = false,
  onResolve
}: {
  approval: ApprovalRequest
  error?: string | null
  cannotApprove?: string | null
  disclosureOpen?: boolean
  onToggleDisclosure?: () => void
  /** Prometheus marked this request critical (`isCardOnly`): `A` does not approve it; its button does. */
  critical?: boolean
  /** `from`: 'card' for this card's own buttons, 'key' for `A`/`D` (main refuses a critical approve that is not from 'card'). */
  onResolve: (d: ApprovalDecision, from: ApprovalSurface) => void
}) {
  const [expanded, setExpanded] = useState(false)
  const view = homeCardView(approval, expanded)
  const total = view.deviceCount
  const previewCount = approval.home?.devices.length ?? 0
  const canApprove = view.canApprove && !cannotApprove
  // Focus is on this card, so `A`/`D` answer it; the key hints are shown only then.
  const [keysLive, setKeysLive] = useState(false)
  const cardRef = useRef<HTMLDivElement | null>(null)
  // No blur is fired when the focused element is REMOVED: focus drops to the page and the hints
  // would go on saying the keys work. Checked after each render, as on the generic card.
  useEffect(() => {
    if (keysLive && !cardRef.current?.contains(document.activeElement)) setKeysLive(false)
  })

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const action = approvalKey({
        key: e.key,
        modified: e.metaKey || e.ctrlKey || e.altKey,
        typing: isTypingTarget(e.target as HTMLElement | null),
        // The same rule as every approval card (@shared/approval-keys): only the card focus is on,
        // never a held key, and never `A` on a request marked critical.
        onThisCard: (document.activeElement?.closest?.('[data-approval-id]') as HTMLElement | null)?.dataset.approvalId === approval.requestId,
        repeat: e.repeat,
        critical
      })
      if (!action) return
      if (action === 'approve' && !canApprove) return // Critical, or refused for who is asking: `A` falls through
      e.preventDefault()
      if (action === 'approve') {
        trace({ point: 'card:click', requestId: approval.requestId, scope: 'once' })
        onResolve({ kind: 'approve', scope: 'once' }, 'key')
      } else onResolve({ kind: 'deny' }, 'key')
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [approval.requestId, critical, onResolve, canApprove])

  return (
    <div
      style={approvalCardStyle}
      ref={cardRef}
      className="approval-card"
      role="group"
      aria-label={`Home approval request: ${view.title}`}
      aria-describedby={`approval-keys-${approval.requestId}`}
      data-testid="home-approval"
      data-tier={view.tier}
      data-request={approval.requestId}
      data-approval-id={approval.requestId}
      data-critical={critical ? 'yes' : 'no'}
      data-keys-live={keysLive ? 'yes' : 'no'}
      // Focusable by a click or from code, not a Tab stop of its own: its buttons are.
      tabIndex={-1}
      onFocus={() => setKeysLive(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setKeysLive(false)
      }}
    >
      <div style={approvalHeaderStyle}>
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="var(--lapis)" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="m3 11 9-8 9 8" />
          <path d="M5 10v10h14V10" />
        </svg>
        <span style={{ fontSize: 11.5, color: 'var(--lapis-text)' }}>Home · permission needed</span>
        <span style={{ marginLeft: 'auto', fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--ink3)' }}>{age(approval.createdAt)}</span>
      </div>
      <div style={body}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <strong style={{ fontSize: 13.5 }} data-testid="home-title">{view.title}</strong>
          <HomeTierBadge tier={view.tier} />
          {view.deviceCount === 1 && previewCount === 1 ? (
            <span style={{ fontSize: 11.5, color: 'var(--c-text-dim)' }} data-testid="home-device-count">
              {view.deviceCountLabel}
            </span>
          ) : null}
          {view.tierReason ? <span style={{ fontSize: 11.5, color: 'var(--c-text-dim)' }}>{view.tierReason}</span> : null}
        </div>
        {/* The devices and tiers below are the Home extension's description of the call, which Prometheus checked names the
            same targets but did not otherwise check: said in Prometheus's own words. */}
        {approval.extensionClaim ? (
          <div style={{ fontSize: 11.5, color: 'var(--c-text-dim)' }} role="note" data-testid="home-claim">{approval.extensionClaim.label}</div>
        ) : null}

        <ul style={list} aria-label="Devices this will change">
          {view.rows.map((r) => (
            <li key={r.id} style={row} data-testid="home-row">
              <span style={{ flexShrink: 0 }}>
                {r.name}
                {r.room ? <span style={{ color: 'var(--c-text-dim)' }}> · {r.room}</span> : null}
              </span>
              {total > 1 ? <HomeTierBadge tier={r.tier} /> : null}
              <span style={change} data-unknown={r.currentUnknown ? '1' : '0'}>{r.change}</span>
            </li>
          ))}
        </ul>
        {view.moreLabel ? (
          <button style={link} onClick={() => setExpanded(true)} aria-expanded={false} data-testid="home-more">
            {view.moreLabel}
          </button>
        ) : expanded && previewCount > COLLAPSE_AFTER ? (
          <button style={link} onClick={() => setExpanded(false)} aria-expanded={true} data-testid="home-more">
            Show fewer
          </button>
        ) : null}

        {approval.description ? <div style={{ fontSize: 11.5, color: 'var(--c-text-dim)', overflowWrap: 'anywhere' }}>{approval.description}</div> : null}

        {error ? (
          <div role="alert" style={{ padding: '7px 10px', borderRadius: 6, border: '1px solid var(--sang)', color: 'var(--c-err-text)', fontSize: 12, fontFamily: 'var(--font-mono, monospace)', whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
            {error}
          </div>
        ) : null}
        {cannotApprove ? <div style={{ fontSize: 12.5, lineHeight: 1.5 }} data-testid="approval-cannot-approve">{cannotApprove}</div> : null}
        {view.criticalNote ? (
          <div style={{ display: 'flex', gap: 7, fontSize: 12.5, lineHeight: 1.5 }} data-testid="home-critical-note">
            <Icon name="lock" size={13} />
            <span>{view.criticalNote}</span>
          </div>
        ) : null}

        {/* Always here, one fixed-height line; only its words change with focus (see ExecApprovalCard:
            a line that came and went moved the buttons under the pointer mid-click). */}
        <div style={approvalKeysHint} id={`approval-keys-${approval.requestId}`} data-testid="approval-keys-hint">
          {keysLive
            ? critical || !canApprove
              ? 'D denies.'
              : 'A approves once, D denies.'
            : critical || !canApprove
              ? 'Click this card, or Tab to it, to deny with D.'
              : 'Click this card, or Tab to it, to answer with A or D.'}
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          {canApprove ? (
            <button
              className="approval-btn approval-btn-approve"
              onClick={() => {
                trace({ point: 'card:click', requestId: approval.requestId, scope: 'once' })
                onResolve({ kind: 'approve', scope: 'once' }, 'card')
              }}
            >
              Approve once
            </button>
          ) : null}
          <button className="approval-btn approval-btn-deny" onClick={() => onResolve({ kind: 'deny' }, 'card')}>
            Deny
          </button>
        </div>

        {view.lasting.length > 0 ? (
          <div>
            <button
              className="approval-disclosure-head"
              onClick={() => onToggleDisclosure?.()}
              aria-expanded={disclosureOpen}
              title={disclosureOpen ? 'Hide the options that create a lasting grant' : 'Show the options that create a lasting grant'}
            >
              <Icon name={disclosureOpen ? 'chevron-down' : 'chevron-right'} size={11} />
              <span>Always allow… ({view.lasting.length} option{view.lasting.length === 1 ? '' : 's'})</span>
            </button>
            {disclosureOpen ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 6 }}>
                {view.lasting.map(([verb, describes]) => (
                  <button
                    key={verb}
                    className="approval-scope-btn"
                    title={describes}
                    onClick={() => {
                      trace({ point: 'card:click', requestId: approval.requestId, scope: verb })
                      onResolve({ kind: 'approve', scope: verb }, 'card')
                    }}
                  >
                    <span style={approvalVerbChip}>{verb}</span>
                    <span style={{ display: 'block', marginTop: 2, color: 'var(--c-text-dim)' }}>{describes}</span>
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        ) : view.canApprove && !cannotApprove ? (
          <div style={approvalNoteStyle}>
            {view.tier === 'sensitive'
              ? 'Sensitive: asked every time. Turn on "Ask once" for a device under Integrations → Home to be offered Always allow.'
              : 'This action is approved once, each time — no lasting grant is on offer.'}
          </div>
        ) : null}
      </div>
    </div>
  )
}
