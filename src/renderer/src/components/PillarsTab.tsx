import { useCallback, useEffect, useRef, useState } from 'react'
import {
  PILLAR_MODES,
  PILLARS_COPY,
  PILLARS_LIST_PATH,
  applyPillarUpdate,
  buildPillarPatch,
  isPillarModeAvailable,
  parsePillarError,
  parsePillarUpdateResponse,
  parsePillarsResponse,
  pillarDescription,
  pillarModeExplanation,
  pillarModeLabel,
  pillarStateDisplay,
  pillarStatsLines,
  pillarUpdatePath,
  type PillarDTO,
  type PillarMode,
  type PillarPatch
} from '@shared/pillars'

interface PillarsTabProps {
  /** Initial payload seeded by ConfigPanel's GET /api/pillars (optional when refreshed directly). */
  data: unknown
  /** Triggers a parent reload if needed. */
  reload?: () => void
}

/**
 * Settings → Pillars (owner-only, Full mode only, gated on daemon `pillars` capability).
 *
 * One card per pillar:
 * - Name, status dot, version/model, and one plain sentence
 * - Three-way mode control (Off / Watch only / Help); unavailable modes disabled with "Needs a newer Prometheus"
 * - Plain explanation of what the active mode does
 * - "Can read your messages" toggle with "Stays on the computer running Prometheus." when local_only is true,
 *   and inline confirmation before turning it ON
 * - Last 7 days stats in plain sentences (or "Nothing recorded yet. Send a message.")
 * - "Changes apply from the next message. No restart needed."
 * - Failed saves keep the previous value intact and surface a clear inline message
 * - Switching to another Prometheus clears stale cards/prompts and reloads from the new daemon
 */
export function PillarsTab({ data }: PillarsTabProps) {
  const [pillars, setPillars] = useState<PillarDTO[]>(() => parsePillarsResponse(data))
  const [savingId, setSavingId] = useState<string | null>(null)
  const [confirmReadsFor, setConfirmReadsFor] = useState<string | null>(null)
  const [errorsById, setErrorsById] = useState<Record<string, string>>({})
  const [loadError, setLoadError] = useState<string | null>(null)
  const [refreshing, setRefreshing] = useState(false)

  // Generation counter + last seen gateway so switching Prometheus cancels stale responses
  // and immediately clears any open confirmation prompts or errors from the previous daemon.
  const genRef = useRef(0)
  const lastGatewayRef = useRef<string | null>(null)

  useEffect(() => {
    setPillars(parsePillarsResponse(data))
  }, [data])

  const fetchPillars = useCallback(async () => {
    const b = window.beacon
    if (!b) return
    const gen = ++genRef.current
    setRefreshing(true)
    setLoadError(null)
    try {
      const raw = await b.daemon.get(PILLARS_LIST_PATH)
      if (gen !== genRef.current) return
      setPillars(parsePillarsResponse(raw))
    } catch (err) {
      if (gen !== genRef.current) return
      setLoadError(parsePillarError(err).message)
    } finally {
      if (gen === genRef.current) setRefreshing(false)
    }
  }, [])

  // Handle switching to another Prometheus (or reconnecting to a newly upgraded one).
  useEffect(() => {
    const b = window.beacon
    if (!b) return
    let alive = true
    const handleStatus = (s: { gateway?: string | null; state?: string; pillars?: boolean } | null | undefined): void => {
      if (!alive || !s) return
      const gw = s.gateway ?? ''
      if (lastGatewayRef.current === null) {
        lastGatewayRef.current = gw
        return
      }
      if (gw && gw !== lastGatewayRef.current) {
        lastGatewayRef.current = gw
        genRef.current += 1
        setSavingId(null)
        setConfirmReadsFor(null)
        setErrorsById({})
        setLoadError(null)
        setPillars([])
        if (s.state === 'connected' && s.pillars === true) {
          void fetchPillars()
        }
      }
    }
    void b.connection.status().then(handleStatus).catch(() => undefined)
    const off = b.connection.onStatus(handleStatus)
    return () => {
      alive = false
      off()
    }
  }, [fetchPillars])

  const commitPatch = useCallback(async (pillar: PillarDTO, patch: PillarPatch) => {
    const b = window.beacon
    if (!b) return
    const gen = genRef.current
    setSavingId(pillar.id)
    setErrorsById((prev) => {
      if (!(pillar.id in prev)) return prev
      const next = { ...prev }
      delete next[pillar.id]
      return next
    })
    try {
      const path = pillarUpdatePath(pillar.id)
      const body = buildPillarPatch(patch)
      const raw = await b.daemon.write(path, body, 'PUT')
      if (gen !== genRef.current) return
      const updated = parsePillarUpdateResponse(raw, pillar.id)
      if (!updated) {
        setErrorsById((prev) => ({
          ...prev,
          [pillar.id]: 'Prometheus returned an unexpected response. Your previous setting was kept.'
        }))
        return
      }
      setPillars((prev) => applyPillarUpdate(prev, updated))
    } catch (err) {
      if (gen !== genRef.current) return
      // Keep the old value untouched on any failed save.
      setErrorsById((prev) => ({
        ...prev,
        [pillar.id]: parsePillarError(err).message
      }))
    } finally {
      if (gen === genRef.current) setSavingId(null)
    }
  }, [])

  const onPickMode = (pillar: PillarDTO, nextMode: PillarMode): void => {
    if (savingId !== null) return
    if (pillar.mode === nextMode) return
    if (!isPillarModeAvailable(pillar, nextMode)) return
    setConfirmReadsFor((cur) => (cur === pillar.id ? null : cur))
    void commitPatch(pillar, { mode: nextMode })
  }

  const onToggleReadsMessages = (pillar: PillarDTO): void => {
    if (savingId !== null || pillar.state === 'not_set_up') return
    if (!pillar.reads_messages) {
      // Turning the toggle ON asks for confirmation first.
      setConfirmReadsFor(pillar.id)
      return
    }
    setConfirmReadsFor(null)
    void commitPatch(pillar, { reads_messages: false })
  }

  const onConfirmReadsMessages = (pillar: PillarDTO): void => {
    setConfirmReadsFor(null)
    void commitPatch(pillar, { reads_messages: true })
  }

  return (
    <div className="pillars-panel" data-testid="pillars-panel">
      <div className="pillars-intro-row">
        <p className="pillars-intro-note">{PILLARS_COPY.appliesNotice}</p>
        <button
          type="button"
          className="pillars-refresh-btn"
          disabled={refreshing || savingId !== null}
          onClick={() => void fetchPillars()}
        >
          {refreshing ? 'Refreshing…' : 'Refresh'}
        </button>
      </div>

      {loadError && (
        <div className="pillars-error-banner" role="alert" data-testid="pillars-load-error">
          {loadError}
        </div>
      )}

      {pillars.length === 0 && !refreshing && !loadError ? (
        <div className="pillars-empty">{PILLARS_COPY.noPillars}</div>
      ) : (
        <div className="pillars-grid">
          {pillars.map((pillar) => {
            const stateInfo = pillarStateDisplay(pillar)
            const stats = pillarStatsLines(pillar.stats)
            const busy = savingId === pillar.id
            const notSetUp = pillar.state === 'not_set_up'
            const cardError = errorsById[pillar.id]
            const awaitingConfirm = confirmReadsFor === pillar.id
            const metaParts = [
              pillar.version ? `v${pillar.version}` : null,
              pillar.model ?? null
            ].filter((x): x is string => Boolean(x))

            return (
              <section
                key={pillar.id}
                className="pillar-card"
                data-testid={`pillar-card-${pillar.id}`}
                data-pillar-state={pillar.state}
                data-pillar-mode={pillar.mode}
              >
                <div className="pillar-card-head">
                  <div className="pillar-card-title-row">
                    <span
                      className={`pillar-status-dot is-${stateInfo.tone}`}
                      aria-hidden="true"
                    />
                    <h3 className="pillar-card-name">{pillar.name}</h3>
                    <span className={`pillar-state-pill is-${stateInfo.tone}`}>
                      {stateInfo.label}
                    </span>
                    {busy && <span className="pillar-saving-tag">Saving…</span>}
                  </div>
                  {metaParts.length > 0 && (
                    <div className="pillar-card-meta" data-testid={`pillar-meta-${pillar.id}`}>
                      {metaParts.join(' · ')}
                    </div>
                  )}
                </div>

                <p className="pillar-card-desc">{pillarDescription(pillar.id)}</p>

                {stateInfo.banner && (
                  <div
                    className={`pillar-state-banner is-${stateInfo.tone}`}
                    role={stateInfo.tone === 'err' ? 'alert' : 'status'}
                    data-testid={`pillar-state-banner-${pillar.id}`}
                  >
                    {stateInfo.banner}
                  </div>
                )}

                <div className="pillar-section">
                  <div className="pillar-section-label">Mode</div>
                  <div
                    className="pillar-mode-group"
                    role="radiogroup"
                    aria-label={`${pillar.name} mode`}
                    data-testid={`pillar-mode-group-${pillar.id}`}
                  >
                    {PILLAR_MODES.map((m) => {
                      const available = pillar.modes_available.includes(m)
                      const selected = pillar.mode === m
                      const disabled = notSetUp || !available || savingId !== null
                      return (
                        <button
                          key={m}
                          type="button"
                          role="radio"
                          aria-checked={selected}
                          disabled={disabled}
                          title={!available ? PILLARS_COPY.needsNewerPrometheus : undefined}
                          className={`pillar-mode-btn${selected ? ' is-selected' : ''}${!available ? ' is-unavailable' : ''}`}
                          data-testid={`pillar-mode-${pillar.id}-${m}`}
                          onClick={() => onPickMode(pillar, m)}
                        >
                          <span className="pillar-mode-btn-label">{pillarModeLabel(m)}</span>
                          {!available && (
                            <span className="pillar-mode-unavail-note">
                              {PILLARS_COPY.needsNewerPrometheus}
                            </span>
                          )}
                        </button>
                      )
                    })}
                  </div>
                  <p className="pillar-mode-explain" data-testid={`pillar-mode-explain-${pillar.id}`}>
                    {pillarModeExplanation(pillar.mode)}
                  </p>
                </div>

                <div className="pillar-section pillar-toggle-section">
                  <div className="pillar-toggle-row">
                    <div className="pillar-toggle-copy">
                      <span className="pillar-toggle-label">{PILLARS_COPY.readsMessagesLabel}</span>
                      {pillar.local_only && (
                        <span
                          className="pillar-local-only-note"
                          data-testid={`pillar-local-note-${pillar.id}`}
                        >
                          {PILLARS_COPY.localOnlyNote}
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={pillar.reads_messages}
                      aria-label={PILLARS_COPY.readsMessagesLabel}
                      disabled={notSetUp || savingId !== null}
                      className={`pillar-switch${pillar.reads_messages ? ' is-on' : ''}`}
                      data-testid={`pillar-reads-toggle-${pillar.id}`}
                      onClick={() => onToggleReadsMessages(pillar)}
                    >
                      <span className="pillar-switch-thumb" aria-hidden="true" />
                    </button>
                  </div>

                  {awaitingConfirm && (
                    <div
                      className="pillar-confirm-box"
                      role="alertdialog"
                      aria-label={`Confirm ${pillar.name} reading your messages`}
                      data-testid={`pillar-reads-confirm-${pillar.id}`}
                    >
                      <p className="pillar-confirm-text">
                        Allow {pillar.name} to read your messages?
                        {pillar.local_only ? ` ${PILLARS_COPY.localOnlyNote}` : ''}
                      </p>
                      <div className="pillar-confirm-actions">
                        <button
                          type="button"
                          className="pillar-btn-primary"
                          disabled={savingId !== null}
                          data-testid={`pillar-reads-confirm-yes-${pillar.id}`}
                          onClick={() => onConfirmReadsMessages(pillar)}
                        >
                          Allow
                        </button>
                        <button
                          type="button"
                          className="pillar-btn-secondary"
                          disabled={savingId !== null}
                          data-testid={`pillar-reads-confirm-no-${pillar.id}`}
                          onClick={() => setConfirmReadsFor(null)}
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                <div className="pillar-section pillar-stats-section" data-testid={`pillar-stats-${pillar.id}`}>
                  <div className="pillar-section-label">
                    {stats ? stats.heading : 'Last 7 days'}
                  </div>
                  {stats && stats.lines.length > 0 ? (
                    <ul className="pillar-stats-list">
                      {stats.lines.map((line, i) => (
                        <li key={i}>{line}</li>
                      ))}
                    </ul>
                  ) : (
                    <p className="pillar-stats-empty">{PILLARS_COPY.emptyStats}</p>
                  )}
                </div>

                {cardError && (
                  <div
                    className="pillars-error-banner"
                    role="alert"
                    data-testid={`pillar-error-${pillar.id}`}
                  >
                    {cardError}
                  </div>
                )}

                {pillar.applies !== 'next message' && (
                  <div className="pillar-card-foot">
                    Changes apply from the {pillar.applies}. No restart needed.
                  </div>
                )}
              </section>
            )
          })}
        </div>
      )}
    </div>
  )
}
