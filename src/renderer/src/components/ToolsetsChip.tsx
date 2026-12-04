import { useCallback, useEffect, useRef, useState } from 'react'
import {
  groupCount,
  parseToolsets,
  toolsetsChipLabel,
  toolsetsFromError,
  toolsetsOffReasons,
  toolsetsPath,
  toolsetsRestricted,
  toolsetsSentence,
  type ToolsetsAnswer
} from '@shared/toolsets'
import { Icon } from './Icon'
import { ServiceBadge } from './ServiceBadge'

/**
 * Which groups of tools this chat's next run is offered (Prometheus PR 988, GET /api/sessions/{id}/toolsets).
 * Read-only: the groups follow from the chat's profile, a hold on its device, or its voice origin, and are changed
 * there. Each group says how many of its tools are on, or, when it is off, the daemon's own reason. A Prometheus
 * without the route, no agent loop, or a chat that is not this device's is said in a plain sentence.
 *
 * Asked again whenever the menu opens and whenever `refreshKey` moves (a turn ended, the profile changed), so the
 * answer describes the run that would start now. Names only: the daemon sends no arguments, paths or commands.
 *
 * The chip shows only when something is held back (@shared/toolsets toolsetsRestricted): with everything on, "Tools
 * 15/15" was noise, and read as fifteen tools when it meant fifteen groups. Otherwise the panel opens from the chat's ⋯
 * menu, which sets `open`; the chip stays visible while its panel is open, so the panel has its anchor.
 */
export function ToolsetsChip({
  sessionId,
  refreshKey,
  open,
  onOpenChange,
  returnFocus,
  placement = 'topbar'
}: {
  sessionId: string
  refreshKey?: unknown
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Where focus goes when the panel closes and the chip hides with it (the ⋯ button that opened it). */
  returnFocus?: () => void
  /** 'topbar' opens downward right-aligned; 'composer' opens upward beside ProfilePicker. */
  placement?: 'topbar' | 'composer'
}) {
  const setOpen = (v: boolean | ((o: boolean) => boolean)): void => onOpenChange(typeof v === 'function' ? v(open) : v)
  const [answer, setAnswer] = useState<ToolsetsAnswer | null>(null)
  const [expanded, setExpanded] = useState<string | null>(null)
  const ref = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  /** Only the newest read may land: an older one answering late (a read on open racing one when a turn ended) is
   *  dropped, so the menu never goes back to a stale answer. */
  const latest = useRef(0)
  const restrictedRef = useRef(false)

  const load = useCallback((): (() => void) => {
    let alive = true
    const ticket = ++latest.current
    const b = window.beacon
    if (!b) {
      setAnswer({ kind: 'failed' })
      return () => undefined
    }
    const land = (a: ToolsetsAnswer): void => {
      if (alive && ticket === latest.current) setAnswer(a)
    }
    void b.daemon.get(toolsetsPath(sessionId)).then(
      (body) => land(parseToolsets(body)),
      (e) => land(toolsetsFromError(e))
    )
    return () => {
      alive = false
    }
  }, [sessionId])

  // A different chat: forget the last one's answer, so its groups are never shown under this chat's name.
  useEffect(() => {
    setAnswer(null)
    setExpanded(null)
  }, [sessionId])
  useEffect(() => load(), [load, refreshKey])
  // Opened from the ⋯ menu, the row that had focus has gone: focus the chip, which shows while its panel is open.
  useEffect(() => {
    if (open && !ref.current?.contains(document.activeElement)) button.current?.focus()
  }, [open])
  useEffect(() => {
    if (!open) return
    const off = load()
    const onDoc = (e: MouseEvent): void => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    // Esc closes this menu, not whatever is behind it (the dock), and gives focus back to the chip.
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return
      // In a conversation kept off screen (an inert pane, @shared/kept-panes) this Esc is not for
      // us: close quietly and let it reach what is on screen.
      if (button.current?.closest('[inert]')) return void setOpen(false)
      e.stopPropagation()
      setOpen(false)
      // The chip is about to hide when nothing is held back: focus goes back to what opened the panel instead.
      if (restrictedRef.current) button.current?.focus()
      else returnFocus?.()
    }
    document.addEventListener('mousedown', onDoc)
    document.addEventListener('keydown', onKey, true)
    return () => {
      off()
      document.removeEventListener('mousedown', onDoc)
      document.removeEventListener('keydown', onKey, true)
    }
  }, [open, load])

  const t = answer?.kind === 'toolsets' ? answer.toolsets : null
  const restricted = toolsetsRestricted(answer)
  restrictedRef.current = restricted
  const chipLabel = t && restricted ? toolsetsChipLabel(t) : 'Tools'
  const offReasons = t ? toolsetsOffReasons(t) : ''
  const sentence = answer ? toolsetsSentence(answer) : null

  if (!restricted && !open) return null

  const compact = placement === 'composer'
  const hostCls = compact ? 'model-switcher model-switcher-toolsets' : 'model-switcher model-switcher-topbar'
  const tip = offReasons
    ? `${chipLabel}\nOff for this chat's next run:\n${offReasons}`
    : compact
      ? `${chipLabel} — click to inspect`
      : "Which groups of tools this chat's next run is offered"

  return (
    <div className={hostCls} ref={ref} data-testid="toolsets-chip">
      <button
        ref={button}
        className={`model-switcher-btn${compact ? ' is-icon-only' : ''}`}
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={chipLabel}
        title={tip}
      >
        {compact ? (
          <>
            <Icon name="wrench" size={12} />
            {restricted ? <span className="toolsets-dot" aria-hidden="true" /> : null}
          </>
        ) : (
          <>
            <Icon name="code" size={11} />
            <span className="model-switcher-label">{chipLabel}</span>
            <Icon name="chevron-down" size={9} />
          </>
        )}
      </button>
      {open ? (
        <div className="model-switcher-menu" role="dialog" aria-label="Tools this chat can use" data-testid="toolsets-menu" style={{ minWidth: 320, maxHeight: 440, overflowY: 'auto' }}>
          <div className="menu-foot" style={{ borderTop: 'none', borderBottom: '1px solid var(--c-line)' }}>
            {restricted ? chipLabel : "What this chat's next run can use"}
          </div>
          {!answer ? (
            <div style={{ padding: '8px 12px', fontSize: 12, color: 'var(--c-text-dim)' }}>Loading…</div>
          ) : sentence ? (
            <div data-testid="toolsets-statement" style={{ padding: '8px 12px', fontSize: 12, color: 'var(--c-text-dim)', lineHeight: 1.45, maxWidth: 320 }}>
              {sentence}
            </div>
          ) : (
            t?.groups.map((g) => {
              const isOpen = expanded === g.id
              const body = (
                <>
                  <ServiceBadge name={`${g.id} ${g.label}`} size={12} />
                  <span
                    aria-hidden
                    style={{ width: 7, height: 7, borderRadius: 4, marginTop: 7, flexShrink: 0, background: g.enabled ? 'var(--c-ok)' : 'var(--c-text-faint)' }}
                  />
                  <span className="opt-main">
                    <span className="opt-label">
                      {g.label}
                      <span className="sr-only">{g.enabled ? ' (on)' : ' (off)'}</span>
                    </span>
                    {/* The reason a group is off, in the daemon's words. Its size is beside it, on or off. */}
                    {g.enabled ? null : (
                      <span className="opt-hint" data-testid="toolset-line" style={{ whiteSpace: 'normal' }}>
                        {g.reason ?? 'off'}
                      </span>
                    )}
                  </span>
                  {groupCount(g) ? (
                    <span className="opt-auth" data-testid="toolset-count" style={{ flexShrink: 0, whiteSpace: 'nowrap' }}>
                      {groupCount(g)}
                    </span>
                  ) : null}
                </>
              )
              return (
                <div key={g.id} data-testid="toolset-group" data-group={g.id}>
                  {/* A group with no tools cannot open: a plain row, so it reads as text (its reason) and not as a
                      control that never expands. */}
                  {g.tools.length === 0 ? (
                    <div className="model-switcher-opt" style={{ alignItems: 'flex-start', opacity: g.enabled ? 1 : 0.75, cursor: 'default' }}>
                      {body}
                    </div>
                  ) : (
                    <button
                      className="model-switcher-opt"
                      aria-expanded={isOpen}
                      onClick={() => setExpanded(isOpen ? null : g.id)}
                      style={{ alignItems: 'flex-start', opacity: g.enabled ? 1 : 0.75 }}
                    >
                      {body}
                    </button>
                  )}
                  {isOpen ? (
                    <ul data-testid="toolset-tools" style={{ listStyle: 'none', margin: 0, padding: '0 12px 6px 30px' }}>
                      {g.tools.map((tool) => (
                        <li key={tool.name} style={{ fontSize: 11, lineHeight: 1.6, color: tool.enabled ? 'var(--c-text)' : 'var(--c-text-faint)', display: 'flex', gap: 6, alignItems: 'baseline' }}>
                          <span style={{ fontFamily: 'var(--font-mono, ui-monospace, Menlo, monospace)', overflowWrap: 'anywhere' }}>{tool.name}</span>
                          {tool.readOnly ? <span style={{ fontSize: 10, color: 'var(--c-text-dim)' }}>reads only</span> : null}
                          {tool.enabled ? null : <span style={{ fontSize: 10, color: 'var(--c-text-faint)' }}>off</span>}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              )
            })
          )}
          <div className="menu-foot">Applies when the next run starts · set by the chat&apos;s profile</div>
        </div>
      ) : null}
    </div>
  )
}
