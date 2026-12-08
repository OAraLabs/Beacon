import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { httpStatusFromError, isAuthError } from '@shared/daemon-api'
import {
  BOTS_LIST_PATH,
  BOTS_RELOAD_PATH,
  botBudgetTone,
  botDetailPath,
  botGrantsPath,
  botSpendPct,
  extraCriticalCount,
  fmtDeploymentBadge,
  fmtExposureBadge,
  fmtMemoryBadge,
  fmtUsd,
  isBotsRouteMissing,
  parseBotDetail,
  parseBotsRoster,
  type BotDetailDTO,
  type BotRevokeGrantsResultDTO,
  type BotSummaryDTO,
  type BotTone,
  type BotsRosterDTO
} from '@shared/bots'
import { NotAuthorized } from './NotAuthorized'

// Activity › Bots: owner-only declarative Bots roster (WP-X.48 Phase 3).
// Reads GET /api/bots, POST /api/bots/reload, GET /api/bots/{id}, DELETE /api/bots/{id}/grants.
// Never mounts for scoped devices (gated by OWNER_ONLY_VIEWS in MainView).

const pageStyle: CSSProperties = {
  flex: 1,
  minHeight: 0,
  display: 'flex',
  flexDirection: 'column',
  overflow: 'hidden',
  background: 'var(--c-bg)',
  color: 'var(--c-text)'
}

const headerStyle: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: 12,
  padding: '14px 20px',
  borderBottom: '1px solid var(--c-border)',
  flexShrink: 0
}

const bodyStyle: CSSProperties = {
  flex: 1,
  minHeight: 0,
  display: 'flex',
  overflow: 'hidden'
}

const listColStyle: CSSProperties = {
  width: 340,
  minWidth: 280,
  maxWidth: '42%',
  borderRight: '1px solid var(--c-border)',
  overflowY: 'auto',
  padding: 14,
  display: 'flex',
  flexDirection: 'column',
  gap: 10
}

const detailColStyle: CSSProperties = {
  flex: 1,
  minWidth: 0,
  overflowY: 'auto',
  padding: '18px 22px',
  display: 'flex',
  flexDirection: 'column',
  gap: 16
}

const cardStyle: CSSProperties = {
  background: 'var(--c-surface)',
  border: '1px solid var(--c-border)',
  borderRadius: 10,
  padding: 14,
  display: 'flex',
  flexDirection: 'column',
  gap: 10
}

const sectionTitleStyle: CSSProperties = {
  fontSize: 11,
  fontWeight: 600,
  letterSpacing: '0.06em',
  textTransform: 'uppercase',
  color: 'var(--c-text-faint)',
  margin: 0
}

const monoStyle: CSSProperties = {
  fontFamily: 'var(--font-mono)',
  fontSize: 12
}

function btnStyle(disabled: boolean, danger = false): CSSProperties {
  return {
    fontSize: 12,
    fontWeight: 500,
    padding: '6px 12px',
    borderRadius: 6,
    border: `1px solid ${disabled ? 'var(--c-border)' : danger ? 'var(--c-err)' : 'var(--c-border-strong)'}`,
    background: disabled ? 'var(--c-surface)' : danger ? 'var(--c-err-soft)' : 'var(--c-raise)',
    color: disabled ? 'var(--c-text-faint)' : danger ? 'var(--c-err)' : 'var(--c-text)',
    cursor: disabled ? 'not-allowed' : 'pointer',
    font: 'inherit'
  }
}

function toneColors(tone: BotTone): { border: string; bg: string; fg: string } {
  if (tone === 'err') return { border: 'var(--c-err)', bg: 'var(--c-err-soft)', fg: 'var(--c-err)' }
  if (tone === 'warn') return { border: 'var(--c-amber)', bg: 'var(--c-amber-soft)', fg: 'var(--c-amber)' }
  if (tone === 'ok') return { border: 'var(--c-ok)', bg: 'var(--c-ok-soft)', fg: 'var(--c-ok)' }
  return { border: 'var(--c-border)', bg: 'var(--c-raise)', fg: 'var(--c-text-dim)' }
}

function Badge({ label, tone }: { label: string; tone: BotTone }) {
  const c = toneColors(tone)
  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        fontSize: 11,
        fontWeight: 500,
        padding: '2px 7px',
        borderRadius: 999,
        border: `1px solid ${c.border}`,
        background: c.bg,
        color: c.fg,
        whiteSpace: 'nowrap'
      }}
    >
      {label}
    </span>
  )
}

function SpendBar({ spent, cap }: { spent: number; cap: number }) {
  const pct = botSpendPct(spent, cap)
  const tone = botBudgetTone(spent, cap)
  const fillColor =
    tone === 'err' ? 'var(--c-err)' : tone === 'warn' ? 'var(--c-amber)' : 'var(--c-ok)'
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: 'var(--c-text-dim)' }}>
        <span>Daily spend</span>
        <span style={monoStyle}>
          {fmtUsd(spent)} / {fmtUsd(cap)} ({pct}%)
        </span>
      </div>
      <div
        role="img"
        aria-label={`Daily spend ${pct} percent`}
        style={{
          height: 6,
          borderRadius: 999,
          background: 'var(--c-raise)',
          border: '1px solid var(--c-border)',
          overflow: 'hidden'
        }}
      >
        <div
          style={{
            height: '100%',
            width: `${pct}%`,
            background: fillColor,
            borderRadius: 999
          }}
        />
      </div>
    </div>
  )
}

function BotRowCard({
  bot,
  selected,
  onSelect
}: {
  bot: BotSummaryDTO
  selected: boolean
  onSelect: () => void
}) {
  const dep = fmtDeploymentBadge(bot.deployment)
  const exp = fmtExposureBadge(bot.exposure)
  const mem = fmtMemoryBadge(bot.memory, bot.can_read_main_memory, bot.can_write_main_memory)
  return (
    <button
      type="button"
      onClick={onSelect}
      style={{
        textAlign: 'left',
        width: '100%',
        padding: 12,
        borderRadius: 10,
        border: `1px solid ${selected ? 'var(--c-accent)' : 'var(--c-border)'}`,
        background: selected ? 'var(--c-raise)' : 'var(--c-surface)',
        color: 'var(--c-text)',
        cursor: 'pointer',
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        font: 'inherit'
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8 }}>
        <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--c-text)' }}>{bot.name}</span>
        <span style={{ ...monoStyle, fontSize: 11, color: 'var(--c-text-faint)' }}>{bot.id}</span>
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
        <Badge label={dep.label} tone={dep.tone} />
        <Badge label={exp.label} tone={exp.tone} />
        <Badge label={mem.label} tone={mem.tone} />
        {!bot.enabled && <Badge label="Disabled" tone="muted" />}
        {bot.paused && <Badge label="Paused" tone="warn" />}
      </div>
      <SpendBar spent={bot.spent_today_usd} cap={bot.limits.spend_daily_usd} />
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: 'var(--c-text-faint)' }}>
        <span>{bot.routines.length} routine{bot.routines.length === 1 ? '' : 's'}</span>
        <span>{bot.grants_count} scoped grant{bot.grants_count === 1 ? '' : 's'}</span>
      </div>
    </button>
  )
}

export function BotsPanel() {
  const [roster, setRoster] = useState<BotsRosterDTO | null>(null)
  const [loading, setLoading] = useState(true)
  const [reloading, setReloading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [authError, setAuthError] = useState(false)
  const [unsupported, setUnsupported] = useState(false)

  const [selectedId, setSelectedId] = useState<string | null>(null)
  const selectedIdRef = useRef<string | null>(null)
  const detailReqRef = useRef(0)
  const [detail, setDetail] = useState<BotDetailDTO | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [detailError, setDetailError] = useState<string | null>(null)

  const [confirmRevokeBotId, setConfirmRevokeBotId] = useState<string | null>(null)
  const [revoking, setRevoking] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)

  selectedIdRef.current = selectedId

  const loadRoster = useCallback(async (mode: 'get' | 'reload' = 'get') => {
    if (mode === 'reload') setReloading(true)
    else setLoading(true)
    setError(null)
    setAuthError(false)
    setUnsupported(false)
    try {
      const raw =
        mode === 'reload'
          ? await window.beacon.daemon.write(BOTS_RELOAD_PATH, undefined, 'POST')
          : await window.beacon.daemon.get(BOTS_LIST_PATH)
      const parsed = parseBotsRoster(raw)
      setRoster(parsed)
      setSelectedId((prev) => {
        const next = prev && parsed.bots.some((b) => b.id === prev) ? prev : (parsed.bots[0]?.id ?? null)
        if (next !== prev) {
          selectedIdRef.current = next
          setDetail(null)
          setDetailError(null)
          setConfirmRevokeBotId(null)
        }
        return next
      })
    } catch (err) {
      if (isAuthError(err)) {
        setAuthError(true)
      } else if (isBotsRouteMissing(httpStatusFromError(err))) {
        setUnsupported(true)
      } else {
        setError(err instanceof Error ? err.message : String(err))
      }
    } finally {
      setLoading(false)
      setReloading(false)
    }
  }, [])

  const loadDetail = useCallback(async (botId: string) => {
    const reqId = ++detailReqRef.current
    setDetailLoading(true)
    setDetailError(null)
    setConfirmRevokeBotId(null)
    try {
      const raw = await window.beacon.daemon.get(botDetailPath(botId))
      if (reqId !== detailReqRef.current || selectedIdRef.current !== botId) return
      const parsed = parseBotDetail(raw)
      if (!parsed || parsed.bot.id !== botId) throw new Error('Unexpected bot detail response')
      setDetail(parsed)
    } catch (err) {
      if (reqId !== detailReqRef.current || selectedIdRef.current !== botId) return
      if (isAuthError(err)) {
        setAuthError(true)
        return
      }
      setDetailError(err instanceof Error ? err.message : String(err))
      setDetail(null)
    } finally {
      if (reqId === detailReqRef.current) setDetailLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadRoster('get')
  }, [loadRoster])

  useEffect(() => {
    setConfirmRevokeBotId(null)
    if (!selectedId) {
      detailReqRef.current++
      setDetail(null)
      setDetailError(null)
      setDetailLoading(false)
      return
    }
    void loadDetail(selectedId)
  }, [selectedId, loadDetail])

  const revokeBotGrants = useCallback(
    async (targetBotId: string) => {
      if (!targetBotId || targetBotId !== selectedIdRef.current || confirmRevokeBotId !== targetBotId) return
      setRevoking(true)
      setNotice(null)
      try {
        const res = (await window.beacon.daemon.write(
          botGrantsPath(targetBotId),
          undefined,
          'DELETE'
        )) as BotRevokeGrantsResultDTO
        const count = typeof res?.revoked_count === 'number' ? res.revoked_count : 0
        setConfirmRevokeBotId((cur) => (cur === targetBotId ? null : cur))
        if (selectedIdRef.current === targetBotId) {
          setNotice(
            count === 0
              ? `No remembered grants were active for ${targetBotId}.`
              : `Revoked ${count} scoped grant${count === 1 ? '' : 's'} for ${targetBotId}.`
          )
          await Promise.all([loadDetail(targetBotId), loadRoster('get')])
        } else {
          await loadRoster('get')
        }
      } catch (err) {
        if (selectedIdRef.current !== targetBotId) return
        if (isAuthError(err)) {
          setAuthError(true)
          return
        }
        setDetailError(err instanceof Error ? err.message : String(err))
      } finally {
        setRevoking(false)
      }
    },
    [confirmRevokeBotId, loadDetail, loadRoster]
  )

  const counts = useMemo(() => {
    const bots = roster?.bots ?? []
    const light = bots.filter((b) => b.deployment === 'light').length
    const heavy = bots.filter((b) => b.deployment === 'heavy').length
    return { total: bots.length, light, heavy }
  }, [roster])

  if (authError) return <NotAuthorized what="bots" />

  const errorEntries = Object.entries(roster?.errors ?? {})

  return (
    <div style={pageStyle}>
      <header style={headerStyle}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <h2 style={{ margin: 0, fontSize: 16, fontWeight: 600 }}>Bots</h2>
            {roster && (
              <span style={{ fontSize: 12, color: 'var(--c-text-dim)' }}>
                {counts.total} configured · {counts.light} light · {counts.heavy} heavy
              </span>
            )}
          </div>
          {roster?.bots_dir && (
            <span style={{ ...monoStyle, fontSize: 11, color: 'var(--c-text-faint)' }}>
              {roster.bots_dir}
            </span>
          )}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <button
            type="button"
            disabled={loading || reloading}
            style={btnStyle(loading || reloading)}
            onClick={() => void loadRoster('reload')}
          >
            {reloading ? 'Reloading…' : 'Reload manifests'}
          </button>
        </div>
      </header>

      {roster?.paused && (
        <div
          style={{
            padding: '10px 20px',
            background: 'var(--c-amber-soft)',
            borderBottom: '1px solid var(--c-amber)',
            color: 'var(--c-amber)',
            fontSize: 12,
            fontWeight: 500
          }}
        >
          Pause Everything is active — all bot turns and scheduled routines are frozen until resumed.
        </div>
      )}

      {errorEntries.length > 0 && (
        <div
          style={{
            padding: '10px 20px',
            background: 'var(--c-err-soft)',
            borderBottom: '1px solid var(--c-err)',
            color: 'var(--c-err)',
            fontSize: 12,
            display: 'flex',
            flexDirection: 'column',
            gap: 4
          }}
        >
          <strong>
            {errorEntries.length} bot manifest{errorEntries.length === 1 ? '' : 's'} refused validation
          </strong>
          {errorEntries.map(([path, msg]) => (
            <div key={path} style={{ ...monoStyle, fontSize: 11 }}>
              {path}: {msg}
            </div>
          ))}
        </div>
      )}

      {unsupported ? (
        <div style={{ padding: 28, maxWidth: 520, color: 'var(--c-text-dim)', fontSize: 13, lineHeight: 1.55 }}>
          <div style={{ fontWeight: 600, color: 'var(--c-text)', marginBottom: 6 }}>
            Bots roster is not available on this Prometheus yet
          </div>
          This Prometheus does not expose the <code style={monoStyle}>/api/bots</code> roster routes yet. Update
          Prometheus to inspect declarative bot packages, daily spend caps, and per-bot scoped grants here.
        </div>
      ) : error ? (
        <div style={{ padding: 24, color: 'var(--c-err)', fontSize: 13 }}>
          Could not load bots roster: {error}
        </div>
      ) : loading && !roster ? (
        <div style={{ padding: 24, color: 'var(--c-text-dim)', fontSize: 13 }}>Loading bots roster…</div>
      ) : roster && roster.bots.length === 0 ? (
        <div style={{ padding: 28, maxWidth: 560, color: 'var(--c-text-dim)', fontSize: 13, lineHeight: 1.6 }}>
          <div style={{ fontWeight: 600, color: 'var(--c-text)', marginBottom: 6 }}>No bots configured</div>
          Bots are declarative YAML packages over Prometheus&apos;s single runtime and security gate (off by default).
          Add a bot manifest under <code style={monoStyle}>{roster.bots_dir || '~/.prometheus/bots'}</code> and click{' '}
          <strong>Reload manifests</strong> to inspect its isolation posture, daily spend cap, routines, and scoped
          grants here.
        </div>
      ) : (
        <div style={bodyStyle}>
          <aside style={listColStyle} aria-label="Bots roster">
            {(roster?.bots ?? []).map((bot) => (
              <BotRowCard
                key={bot.id}
                bot={bot}
                selected={bot.id === selectedId}
                onSelect={() => {
                  if (bot.id === selectedId) return
                  selectedIdRef.current = bot.id
                  setNotice(null)
                  setDetail(null)
                  setDetailError(null)
                  setConfirmRevokeBotId(null)
                  setSelectedId(bot.id)
                }}
              />
            ))}
          </aside>

          <main style={detailColStyle}>
            {detailLoading && (!detail || detail.bot.id !== selectedId) ? (
              <div style={{ color: 'var(--c-text-dim)', fontSize: 13 }}>Loading bot details…</div>
            ) : detailError ? (
              <div style={{ color: 'var(--c-err)', fontSize: 13 }}>{detailError}</div>
            ) : !detail || detail.bot.id !== selectedId ? (
              <div style={{ color: 'var(--c-text-dim)', fontSize: 13 }}>Select a bot to inspect its configuration and grants.</div>
            ) : (
              <>
                {notice && (
                  <div
                    style={{
                      padding: '8px 12px',
                      borderRadius: 8,
                      border: '1px solid var(--c-ok)',
                      background: 'var(--c-ok-soft)',
                      color: 'var(--c-ok)',
                      fontSize: 12
                    }}
                  >
                    {notice}
                  </div>
                )}

                <section style={cardStyle}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
                    <div>
                      <h3 style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>{detail.bot.name}</h3>
                      <div style={{ ...monoStyle, fontSize: 11, color: 'var(--c-text-faint)' }}>
                        id: {detail.bot.id} · profile: {detail.bot.profile}
                      </div>
                    </div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                      <Badge {...fmtDeploymentBadge(detail.bot.deployment)} />
                      <Badge {...fmtExposureBadge(detail.bot.exposure)} />
                      <Badge
                        {...fmtMemoryBadge(
                          detail.bot.memory,
                          detail.bot.can_read_main_memory,
                          detail.bot.can_write_main_memory
                        )}
                      />
                      {!detail.bot.enabled && <Badge label="Disabled" tone="muted" />}
                      {detail.bot.paused && <Badge label="Paused" tone="warn" />}
                    </div>
                  </div>
                  <SpendBar spent={detail.bot.spent_today_usd} cap={detail.bot.limits.spend_daily_usd} />
                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))',
                      gap: 10,
                      fontSize: 12
                    }}
                  >
                    <div>
                      <div style={{ color: 'var(--c-text-faint)', fontSize: 11 }}>Model / plan</div>
                      <div style={monoStyle}>
                        {detail.bot.model.backend || '—'} · {detail.bot.model.plan || '—'}
                        {detail.bot.model.model ? ` · ${detail.bot.model.model}` : ''}
                      </div>
                    </div>
                    <div>
                      <div style={{ color: 'var(--c-text-faint)', fontSize: 11 }}>Remaining today</div>
                      <div style={monoStyle}>{fmtUsd(detail.bot.remaining_usd)}</div>
                    </div>
                    <div>
                      <div style={{ color: 'var(--c-text-faint)', fontSize: 11 }}>Turn cap / run</div>
                      <div style={monoStyle}>{detail.bot.limits.max_turns_per_run}</div>
                    </div>
                    <div>
                      <div style={{ color: 'var(--c-text-faint)', fontSize: 11 }}>Main memory access</div>
                      <div>
                        {detail.bot.can_read_main_memory ? 'Read-only (internal)' : 'Blocked (isolated)'} · Write:{' '}
                        <strong style={detail.bot.can_write_main_memory ? { color: 'var(--c-err)' } : undefined}>
                          {detail.bot.can_write_main_memory ? 'Allowed' : 'Never'}
                        </strong>
                      </div>
                    </div>
                  </div>
                  {detail.bot.workspace && (
                    <div style={{ fontSize: 11, color: 'var(--c-text-faint)' }}>
                      Workspace: <span style={monoStyle}>{detail.bot.workspace}</span>
                    </div>
                  )}
                </section>

                <section style={cardStyle}>
                  <h4 style={sectionTitleStyle}>
                    Additive extra-critical rules ({extraCriticalCount(detail.bot.extra_critical)})
                  </h4>
                  {extraCriticalCount(detail.bot.extra_critical) === 0 ? (
                    <div style={{ fontSize: 12, color: 'var(--c-text-dim)' }}>
                      Inherits Prometheus base critical rules with no additional bot-specific rules.
                    </div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12 }}>
                      {detail.bot.extra_critical.tools.length > 0 && (
                        <div>
                          <span style={{ color: 'var(--c-text-faint)' }}>Tools: </span>
                          <span style={monoStyle}>{detail.bot.extra_critical.tools.join(', ')}</span>
                        </div>
                      )}
                      {detail.bot.extra_critical.commands.length > 0 && (
                        <div>
                          <span style={{ color: 'var(--c-text-faint)' }}>Commands: </span>
                          <span style={monoStyle}>{detail.bot.extra_critical.commands.join(', ')}</span>
                        </div>
                      )}
                      {detail.bot.extra_critical.paths.length > 0 && (
                        <div>
                          <span style={{ color: 'var(--c-text-faint)' }}>Paths: </span>
                          <span style={monoStyle}>{detail.bot.extra_critical.paths.join(', ')}</span>
                        </div>
                      )}
                    </div>
                  )}
                </section>

                <section style={cardStyle}>
                  <h4 style={sectionTitleStyle}>Routines ({detail.bot.routines.length})</h4>
                  {detail.bot.routines.length === 0 ? (
                    <div style={{ fontSize: 12, color: 'var(--c-text-dim)' }}>No scheduled routines declared.</div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                      {detail.bot.routines.map((r) => (
                        <div
                          key={r.id}
                          style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            padding: '6px 10px',
                            borderRadius: 6,
                            background: 'var(--c-raise)',
                            border: '1px solid var(--c-border)',
                            fontSize: 12
                          }}
                        >
                          <div>
                            <span style={{ fontWeight: 500 }}>{r.id}</span>{' '}
                            <span style={{ ...monoStyle, color: 'var(--c-text-faint)' }}>{r.schedule}</span>
                          </div>
                          <Badge
                            label={detail.paused ? 'Paused' : r.enabled ? 'Enabled' : 'Disabled'}
                            tone={detail.paused ? 'warn' : r.enabled ? 'ok' : 'muted'}
                          />
                        </div>
                      ))}
                    </div>
                  )}
                </section>

                <section style={cardStyle}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                    <h4 style={sectionTitleStyle}>Scoped grants ({detail.grants.length})</h4>
                    {confirmRevokeBotId !== detail.bot.id ? (
                      <button
                        type="button"
                        disabled={revoking || detail.grants.length === 0 || detail.bot.id !== selectedId}
                        style={btnStyle(revoking || detail.grants.length === 0 || detail.bot.id !== selectedId, true)}
                        onClick={() => setConfirmRevokeBotId(detail.bot.id)}
                      >
                        Revoke bot grants
                      </button>
                    ) : (
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <span style={{ fontSize: 12, color: 'var(--c-err)' }}>
                          Revoke all {detail.grants.length} grant{detail.grants.length === 1 ? '' : 's'} for{' '}
                          <strong>{detail.bot.id}</strong>?
                        </span>
                        <button
                          type="button"
                          disabled={revoking || detail.bot.id !== selectedId}
                          style={btnStyle(revoking || detail.bot.id !== selectedId, true)}
                          onClick={() => void revokeBotGrants(detail.bot.id)}
                        >
                          {revoking ? 'Revoking…' : 'Confirm revoke'}
                        </button>
                        <button
                          type="button"
                          disabled={revoking}
                          style={btnStyle(revoking)}
                          onClick={() => setConfirmRevokeBotId(null)}
                        >
                          Cancel
                        </button>
                      </div>
                    )}
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--c-text-faint)' }}>
                    Grants shown here are scoped strictly to this bot. Owner grants and other bots&apos; grants are never
                    shared or affected.
                  </div>
                  {detail.grants.length === 0 ? (
                    <div style={{ fontSize: 12, color: 'var(--c-text-dim)' }}>
                      No remembered grants scoped to this bot.
                    </div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                      {detail.grants.map((g) => (
                        <div
                          key={g.id}
                          style={{
                            padding: '8px 10px',
                            borderRadius: 6,
                            background: 'var(--c-raise)',
                            border: '1px solid var(--c-border)',
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            gap: 10,
                            fontSize: 12
                          }}
                        >
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                            <span>{g.describes}</span>
                            <span style={{ ...monoStyle, fontSize: 11, color: 'var(--c-text-faint)' }}>
                              {g.kind} · {g.scope} · id {g.id}
                            </span>
                          </div>
                          <Badge label={g.tool ?? g.kind} tone="muted" />
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              </>
            )}
          </main>
        </div>
      )}
    </div>
  )
}
