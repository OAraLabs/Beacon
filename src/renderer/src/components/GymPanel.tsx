import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { GymControlCard } from './GymControlCard'
import {
  GYM_FORM_COPY,
  GYM_POLL_MS,
  GYM_READ_COPY,
  GYM_REFERENCE,
  along,
  barAt,
  activePhase,
  barWords,
  postTrainFacts,
  codeWords,
  defaultRoundsFilter,
  deltaDomain,
  fmtAgo,
  fmtBig,
  fmtCount,
  fmtDuration,
  fmtGib,
  fmtPts,
  fmtShare,
  groupScorecards,
  gymFormProblem,
  isReferenceCard,
  roundsOptions,
  runStatus,
  gapStarts,
  gradHealth,
  isStale,
  linePoints,
  mountWords,
  nightHeadline,
  nightWords,
  reasonWords,
  serviceLine,
  servicesHeadline,
  trainingSummary,
  visibleAlerts,
  share,
  type GymCount,
  type GymCriterion,
  type GymGenWindow,
  type GymHost,
  type GymInterimEval,
  type GymPipeline,
  type GymPostTrain,
  type GymRead,
  type GymRoundsFilter,
  type GymScorecard,
  type GymSettings,
  type GymStatus,
  type GymTone,
  type GymTraining,
  type GymUsage
} from '@shared/gym'

// Activity › Gym: a fine-tuning gym's status, read-only (@shared/gym). Four sections: Now, Rounds, Data, Hosts.
//
// This file draws a GymStatus and nothing else. It does not know where the status came from (main's transport does,
// src/main/gym-transport.ts) or what the document looked like on the wire (the parser does, @shared/gym).
//
// Nothing here changes anything on the gym: the only things it keeps are where the gym is and this computer's token for it,
// both kept by main on this computer; the token is given to main and never comes back. Every word on screen is Beacon's; from
// the gym come numbers, times and identifiers only (the parser drops the rest), so there is no place a trace, a prompt or a
// task's text could be drawn.

type Section = 'now' | 'rounds' | 'data' | 'hosts'
const SECTIONS: { id: Section; label: string }[] = [
  { id: 'now', label: 'Now' },
  { id: 'rounds', label: 'Rounds' },
  { id: 'data', label: 'Data' },
  { id: 'hosts', label: 'Hosts' }
]

const clock = (at: number): string => new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
const day = (at: number): string => new Date(at).toLocaleDateString([], { month: 'short', day: 'numeric' })
const dayClock = (at: number): string => `${day(at)}, ${clock(at)}`
const NOT = 'Not reported'
const n0 = (n: number | null, f: (x: number) => string = fmtCount): string => (n === null ? NOT : f(n))

function Card({ title, children, wide }: { title: string; children: ReactNode; wide?: boolean }) {
  return (
    <section className={`gym-card${wide ? ' is-wide' : ''}`}>
      <h3 className="gym-card-title">{title}</h3>
      {children}
    </section>
  )
}
function KV({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="gym-kv">
      <span className="gym-k">{label}</span>
      <span className="gym-v">{children}</span>
    </div>
  )
}
/** A state said in a word with a mark beside it: never by colour alone. */
function State({ tone, children }: { tone: GymTone; children: ReactNode }) {
  const mark = tone === 'ok' ? '✓' : tone === 'err' ? '✕' : tone === 'warn' ? '!' : '·'
  return (
    <span className={`gym-state is-${tone}`}>
      <span aria-hidden="true" className="gym-state-mark">
        {mark}
      </span>
      {children}
    </span>
  )
}
function Meter({ percent, label }: { percent: number; label: string }) {
  return (
    <div className="gym-meter" role="img" aria-label={label}>
      <div className="gym-meter-fill" style={{ width: `${percent}%` }} />
    </div>
  )
}
const Empty = ({ children }: { children: ReactNode }) => <p className="gym-empty">{children}</p>

type ChartTone = 'lapis' | 'online' | 'brass' | 'sang'

/** One series over one axis. Subtle area wash and semantic Codex stroke colour; the ends of the y scale and of the x range are
 *  written beside it, and moving over the chart reads out the nearest point. */
function LineChart({
  series,
  label,
  fmtX,
  fmtY,
  short,
  tone = 'lapis'
}: {
  series: readonly (readonly [number, number])[]
  label: string
  fmtX: (x: number) => string
  fmtY: (y: number) => string
  short?: boolean
  tone?: ChartTone
}) {
  const W = 600
  const H = 120
  const gradId = useId()
  const geo = useMemo(() => linePoints(series, W, H, 4), [series])
  const [hover, setHover] = useState<number | null>(null)
  const box = useRef<HTMLDivElement>(null)
  // One reading is a dot with its value beside it, not an empty chart: a new training run has exactly one for its first
  // stretch (it is evaluated at the start, then only every so often), and "nothing yet" would be wrong.
  if (series.length === 1)
    return (
      <div className={`gym-chart is-tone-${tone}${short ? ' is-short' : ''}`} data-testid="gym-one-reading">
        <div className="gym-chart-y">
          <span>{fmtY(series[0][1])}</span>
        </div>
        <div className="gym-chart-plot" role="img" aria-label={`${label}: one reading so far, ${fmtY(series[0][1])} at ${fmtX(series[0][0])}`}>
          <div className="gym-dot is-only" />
        </div>
        <div className="gym-chart-x">
          <span>{fmtX(series[0][0])}</span>
          <span>one reading so far</span>
        </div>
      </div>
    )
  if (!geo) return <Empty>No readings yet.</Empty>
  const gaps = gapStarts(series) // no line across a stretch with no readings
  // A reading with a gap on both sides (or the newest one, after a gap) is a stretch of one: it is drawn as a dot (a line
  // to itself, which the round cap paints), or it would not be drawn at all.
  const alone = (i: number): boolean => (i === 0 || gaps.has(i)) && (i === geo.points.length - 1 || gaps.has(i + 1))
  const path = geo.points.map((p, i) => `${i === 0 || gaps.has(i) ? 'M' : 'L'}${p[0].toFixed(1)} ${p[1].toFixed(1)}${alone(i) ? ` L${p[0].toFixed(1)} ${p[1].toFixed(1)}` : ''}`).join(' ')
  // Build closed area fill segments split at gaps so missing stretches stay open.
  const areaSegments: string[] = []
  let segStart = 0
  for (let i = 0; i <= geo.points.length; i++) {
    const endOfRun = i === geo.points.length || (i > segStart && gaps.has(i))
    if (endOfRun) {
      if (i - segStart >= 2) {
        const run = geo.points.slice(segStart, i)
        const d =
          run.map((p, k) => `${k === 0 ? 'M' : 'L'}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(' ') +
          ` L${run[run.length - 1][0].toFixed(1)} ${H} L${run[0][0].toFixed(1)} ${H} Z`
        areaSegments.push(d)
      }
      segStart = i
    }
  }
  const onMove = (clientX: number): void => {
    const r = box.current?.getBoundingClientRect()
    if (!r || r.width === 0) return
    const x = ((clientX - r.left) / r.width) * W
    let best = 0
    for (let i = 1; i < geo.points.length; i++) if (Math.abs(geo.points[i][0] - x) < Math.abs(geo.points[best][0] - x)) best = i
    setHover(best)
  }
  const h = hover !== null && hover < series.length ? { left: (geo.points[hover][0] / W) * 100, top: (geo.points[hover][1] / H) * 100, x: series[hover][0], y: series[hover][1] } : null
  const last = series[series.length - 1]
  const lastPt = geo.points[geo.points.length - 1]
  return (
    <div className={`gym-chart is-tone-${tone}${short ? ' is-short' : ''}`}>
      <div className="gym-chart-y">
        <span>{fmtY(geo.max)}</span>
        <span>{fmtY(geo.min)}</span>
      </div>
      <div className="gym-chart-plot" ref={box} onMouseMove={(e) => onMove(e.clientX)} onMouseLeave={() => setHover(null)}>
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={`${label}: ${fmtY(series[0][1])} at ${fmtX(series[0][0])}, ${fmtY(last[1])} at ${fmtX(last[0])}`}>
          <defs>
            <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" className="gym-area-stop-top" />
              <stop offset="100%" className="gym-area-stop-bot" />
            </linearGradient>
          </defs>
          <line x1="0" y1={H * 0.25} x2={W} y2={H * 0.25} className="gym-gridline" vectorEffect="non-scaling-stroke" />
          <line x1="0" y1={H * 0.65} x2={W} y2={H * 0.65} className="gym-gridline" vectorEffect="non-scaling-stroke" />
          {areaSegments.map((d, i) => (
            <path key={i} d={d} fill={`url(#${gradId})`} />
          ))}
          <path d={path} className="gym-line" vectorEffect="non-scaling-stroke" />
        </svg>
        <div className="gym-endpoint" style={{ left: `${(lastPt[0] / W) * 100}%`, top: `${(lastPt[1] / H) * 100}%` }} aria-hidden="true" />
        {h ? (
          <>
            <div className="gym-cross" style={{ left: `${h.left}%` }} />
            <div className="gym-dot" style={{ left: `${h.left}%`, top: `${h.top}%` }} />
            <div className={`gym-tip${h.left > 60 ? ' is-left' : ''}`} style={{ left: `${h.left}%` }}>
              <strong>{fmtY(h.y)}</strong> {fmtX(h.x)}
            </div>
          </>
        ) : null}
      </div>
      <div className="gym-chart-x">
        <span>{fmtX(series[0][0])}</span>
        <span>{fmtX(last[0])}</span>
      </div>
    </div>
  )
}

/** `rows` are named by the gym's own identifiers (a source, an area, a round): they are drawn as they are, never through
 *  Beacon's word table, where an area called `data` would come out as a round's phase. */
function Ranked({ rows, fmt = fmtCount, tone = 'lapis', showShare = true }: { rows: GymCount[]; fmt?: (n: number) => string; tone?: ChartTone; showShare?: boolean }) {
  const top = Math.max(...rows.map((r) => r.n), 1)
  const total = rows.reduce((n, r) => n + r.n, 0)
  return (
    <div className={`gym-ranked is-tone-${tone}`}>
      {rows.map((r) => {
        const pct = Math.round(share(r.n, total))
        return (
          <div className="gym-ranked-row" key={r.id} title={`${r.id}: ${fmt(r.n)} (${pct}%)`}>
            <span className="gym-ranked-name">{r.id}</span>
            <div className="gym-ranked-track">
              <div className="gym-ranked-fill" style={{ width: `${share(r.n, top)}%` }} />
            </div>
            <span className="gym-ranked-n">
              {fmt(r.n)}
              {showShare && rows.length > 1 && total > 0 ? <span className="gym-ranked-share"> · {pct}%</span> : null}
            </span>
          </div>
        )
      })}
    </div>
  )
}

// ── Now ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
/** Training. While it is the live phase: the whole card, with its run status said in words. Once it is finished (the round is past
 *  training): one summary line that is a button, and the same detail under it when it is opened. */
function TrainingCard({ t, p, now, live, pct }: { t: GymTraining | null; p: GymPostTrain | null; now: number; live: boolean; pct: number | null }) {
  const [open, setOpen] = useState(false)
  if (!t) return <Card title="Training" wide><Empty>The gym hasn’t reported on training.</Empty></Card>
  const status = runStatus(t.status, null)
  const gh = gradHealth(t.gradNormLatest)
  const latestChosen = t.rewardChosen.length > 0 ? t.rewardChosen[t.rewardChosen.length - 1][1] : null
  const latestRejected = t.rewardRejected.length > 0 ? t.rewardRejected[t.rewardRejected.length - 1][1] : null
  const latestMargin = t.rewardMargin.length > 0 ? t.rewardMargin[t.rewardMargin.length - 1][1] : latestChosen !== null && latestRejected !== null ? latestChosen - latestRejected : null
  const latestValAcc = t.valAcc.length > 0 ? t.valAcc[t.valAcc.length - 1][1] : null
  const detail = (
    <>
      <div className="gym-hero">
        <span className="gym-hero-n">{pct !== null ? `${Math.round(pct)}%` : codeWords(t.status)}</span>
        <span className="gym-hero-sub">
          {t.step !== null && t.total !== null ? `step ${fmtCount(t.step)} of ${fmtCount(t.total)}` : ''}
          {t.epoch !== null && t.epochs !== null ? ` · epoch ${t.epoch.toFixed(2)} of ${t.epochs}` : ''}
        </span>
      </div>
      <RunState status={status} />
      {pct !== null ? <Meter percent={pct} label={`Training ${Math.round(pct)}% done`} /> : null}
      <div className="gym-facts">
        {live ? <KV label="Expected to finish">{t.eta !== null ? `${dayClock(t.eta)}${t.eta > now ? ` (in ${fmtDuration((t.eta - now) / 1000)})` : ''}` : NOT}</KV> : null}
        {live ? <KV label="Must stop by">{t.windowStopAt !== null ? dayClock(t.windowStopAt) : NOT}</KV> : null}
        <KV label="Speed">{n0(t.tokensPerS, (x) => `${fmtCount(x)} tokens a second`)}</KV>
        {t.secPerStep !== null ? <KV label="Step time">{`${t.secPerStep.toFixed(1)} s / step`}</KV> : null}
        {gh && t.gradNormLatest !== null ? (
          <KV label="Gradient norm">
            <State tone={gh.tone}>
              {gh.label} ({t.gradNormLatest.toFixed(2)})
            </State>
          </KV>
        ) : null}
        {latestMargin !== null ? (
          <KV label="Reward margin">
            {latestMargin >= 0 ? `+${latestMargin.toFixed(3)}` : latestMargin.toFixed(3)}
            {latestChosen !== null && latestRejected !== null ? ` (${latestChosen.toFixed(2)} vs ${latestRejected.toFixed(2)})` : ''}
          </KV>
        ) : null}
        {latestValAcc !== null ? <KV label="Validation accuracy">{fmtShare(latestValAcc <= 1 ? latestValAcc : latestValAcc / 100)}</KV> : null}
        <KV label="Last heard from">{t.updatedAt !== null ? fmtAgo(t.updatedAt, now) : NOT}</KV>
      </div>
      <div className="gym-multiples">
        {(
          [
            ['Validation loss', t.valLoss, (y: number) => y.toFixed(3), 'online'],
            ['Validation accuracy', t.valAcc, (y: number) => fmtShare(y <= 1 ? y : y / 100), 'online'],
            ['Gradient norm', t.gradNorm, (y: number) => y.toFixed(2), 'lapis'],
            ['Reward margin', t.rewardMargin, (y: number) => (y >= 0 ? `+${y.toFixed(2)}` : y.toFixed(2)), 'online'],
            ['Probe loss', t.probeLoss, (y: number) => y.toFixed(3), 'brass'],
            ['Training loss', t.trainLoss, (y: number) => y.toFixed(3), 'brass']
          ] as const
        ).map(([name, series, fmtY, tone]) =>
          series.length > 0 ? (
            <div key={name}>
              <div className="gym-sub-row">
                <h4 className="gym-sub">{name}, by step</h4>
                {series.length > 1 ? (
                  <span className={`gym-delta-pill is-tone-${tone}`}>
                    {fmtY(series[0][1])} → {fmtY(series[series.length - 1][1])}
                  </span>
                ) : null}
              </div>
              <LineChart short tone={tone} series={series} label={name} fmtX={(x) => `step ${fmtCount(x)}`} fmtY={fmtY} />
            </div>
          ) : null
        )}
      </div>
    </>
  )
  if (live) {
    return (
      <Card title="Training" wide>
        {detail}
      </Card>
    )
  }
  return (
    <section className="gym-card is-wide gym-finished" data-testid="gym-training-finished">
      <button type="button" className="gym-collapse" aria-expanded={open} aria-controls="gym-training-detail" onClick={() => setOpen((v) => !v)} data-testid="gym-training-toggle">
        <span aria-hidden="true" className="gym-chev">
          {open ? '▾' : '▸'}
        </span>
        <span className="gym-collapse-line">{trainingSummary(t, p)}</span>
        <span className="gym-collapse-hint">{open ? 'Hide' : 'Show detail'}</span>
      </button>
      {open ? (
        <div id="gym-training-detail" className="gym-collapse-body">
          {detail}
        </div>
      ) : null}
    </section>
  )
}

/** A run state with its mark: "▸ Running", "■ Stopped", "✓ Done", "· Waiting". Words, so it never rests on colour. */
function RunState({ status }: { status: { tone: GymTone; mark: string; text: string } }) {
  return (
    <div className="gym-runstate" data-testid="gym-run-status">
      <span className={`gym-state is-${status.tone}`}>
        <span aria-hidden="true" className="gym-state-mark">
          {status.mark}
        </span>
        {status.text}
      </span>
    </div>
  )
}

/** The after-training checks. Live (the round is past training): first on the page, with what it is doing now and when it was last
 *  heard from. No "N of M" bar: the pipeline's total grows as it records steps. */
function PostTrainCard({ p, now, live }: { p: GymPostTrain | null; now: number; live: boolean }) {
  if (!p) return null
  const status = runStatus(p.status, p.outcome)
  return (
    <Card title="After-training checks" wide={live}>
      <RunState status={status} />
      {postTrainFacts(p, now).map((f) => (
        <KV key={f.label} label={f.label}>
          {f.text}
        </KV>
      ))}
      {p.candidates.map((c) => (
        <KV key={c.id} label={`Candidate ${c.id}`}>
          {c.valLoss !== null ? `validation loss ${c.valLoss.toFixed(3)}${c.step !== null ? ` at step ${fmtCount(c.step)}` : ''}` : NOT}
        </KV>
      ))}
    </Card>
  )
}

/** Pick the clearest headline gate result from scorecards (prefers a passing primary gate on the latest/active round). */
function pickHeadlineCriterion(cards: readonly GymScorecard[], preferRound?: string | null): { card: GymScorecard; criterion: GymCriterion } | null {
  const real = cards.filter((c) => !isReferenceCard(c))
  if (real.length === 0) return null
  const ordered = [...real].sort((left, right) => {
    const lPref = preferRound && left.round === preferRound ? 1 : 0
    const rPref = preferRound && right.round === preferRound ? 1 : 0
    if (lPref !== rPref) return rPref - lPref
    const lSel = left.promoted ? 2 : left.selected ? 1 : 0
    const rSel = right.promoted ? 2 : right.selected ? 1 : 0
    if (lSel !== rSel) return rSel - lSel
    return right.round.localeCompare(left.round, undefined, { numeric: true })
  })
  let bestPass: { card: GymScorecard; criterion: GymCriterion } | null = null
  let bestAny: { card: GymScorecard; criterion: GymCriterion } | null = null
  for (const card of ordered) {
    for (const criterion of card.criteria) {
      if (criterion.deltaPts === null) continue
      if (criterion.status === 'pass') {
        if (!bestPass || (criterion.deltaPts > (bestPass.criterion.deltaPts ?? -Infinity) && card.round === bestPass.card.round)) {
          bestPass = { card, criterion }
        }
      }
      if (!bestAny || (bestAny.criterion.status === 'underpowered' && criterion.status !== 'underpowered')) {
        bestAny = { card, criterion }
      }
    }
    if (bestPass) return bestPass
  }
  return bestAny
}

/** Top-of-page closed-loop pipeline + KPI summary for Activity › Gym › Now. Read-only, built strictly from GymStatus. */
function GymForgeOverview({ s }: { s: GymStatus }) {
  const r = s.round
  const t = s.training
  const p = s.postTrain
  const ln = s.lastNight
  const poolTotal = s.data?.pool?.rowsTotal ?? null
  const toolShare = s.data?.dataset?.toolCallShare ?? null
  const trainRows = r?.trainRows ?? s.data?.dataset?.trainRows ?? null
  const pct = t && t.step !== null && t.total ? share(t.step, t.total) : null
  const valSeries = t?.valLoss ?? []
  const valFirst = valSeries.length > 0 ? valSeries[0][1] : null
  const valLast = valSeries.length > 0 ? valSeries[valSeries.length - 1][1] : null
  const valDropPct = valFirst && valLast !== null && valSeries.length > 1 ? ((valLast - valFirst) / valFirst) * 100 : null
  const headline = pickHeadlineCriterion(s.scorecards, r?.id)
  const trainGpu = s.hosts.find((h) => h.id === 'train_host')?.gpu ?? null
  const peakPowerW = ln?.gpu?.maxPowerW ?? trainGpu?.powerW ?? null
  const peakTempC = ln?.gpu?.maxTempC ?? trainGpu?.tempC ?? null

  const postLive = activePhase(s) === 'post_train'
  const trainDone = t?.status === 'done' || postLive
  const trainRunning = t?.status === 'running' || r?.phase === 'training'
  const evalPassed = headline?.criterion.status === 'pass'
  const evalRunning = p?.status === 'running'
  const promoted = s.servingChampion !== null || r?.decision === 'pass'

  const stage1Tone: GymTone = poolTotal !== null || trainRows !== null ? 'ok' : 'idle'
  const stage2Tone: GymTone = trainDone ? 'ok' : trainRunning ? 'warn' : t?.status === 'failed' ? 'err' : 'idle'
  const stage3Tone: GymTone = evalPassed ? 'ok' : evalRunning ? 'warn' : r?.decision === 'fail' ? 'warn' : 'idle'
  const stage4Tone: GymTone = promoted ? 'ok' : r?.decision === 'fail' ? 'idle' : 'idle'

  const steps: { num: string; title: string; tone: GymTone; active?: boolean; value: string; sub: string }[] = [
    {
      num: '01',
      title: 'Traces',
      tone: stage1Tone,
      value: poolTotal !== null ? `${fmtCount(poolTotal)} captured` : trainRows !== null ? `${fmtCount(trainRows)} examples` : 'Collecting',
      sub: toolShare !== null ? `${fmtShare(toolShare)} with tool calls` : trainRows !== null ? `${fmtCount(trainRows)} in round` : 'Local agent runs'
    },
    {
      num: '02',
      title: 'Local GPU',
      tone: stage2Tone,
      active: trainRunning && !trainDone,
      value: t && t.step !== null && t.total !== null ? `${fmtCount(t.step)} / ${fmtCount(t.total)} steps` : r?.base ?? 'Ready',
      sub:
        valLast !== null
          ? `val ${valLast.toFixed(3)}${peakPowerW !== null ? ` · ${peakPowerW.toFixed(0)} W` : ''}`
          : peakPowerW !== null
            ? `${peakPowerW.toFixed(0)} W peak`
            : r?.base ?? 'On-device training'
    },
    {
      num: '03',
      title: 'Paired Evals',
      tone: stage3Tone,
      active: evalRunning || (!promoted && !trainRunning && headline !== null),
      value: headline && headline.criterion.deltaPts !== null ? `${fmtPts(headline.criterion.deltaPts)} ${headline.criterion.status === 'pass' ? 'pass' : 'delta'}` : evalRunning ? 'Running checks' : p ? codeWords(p.status) : 'Awaiting run',
      sub: headline ? codeWords(headline.criterion.id) : 'Paired non-regression gates'
    },
    {
      num: '04',
      title: 'Serve',
      tone: stage4Tone,
      active: promoted,
      value: s.servingChampion ? `Serving ${s.servingChampion.id}` : r?.decision === 'fail' ? 'Held by strict gate' : 'Standby',
      sub: s.servingChampion?.quant ? quantWords(s.servingChampion.quant) : r?.decision === 'fail' ? 'Safe fallback active' : 'Local Prometheus runtime'
    }
  ]

  const stageMark = (tone: GymTone, active?: boolean): string => (tone === 'ok' ? '✓' : active ? '●' : tone === 'err' ? '✕' : '·')

  return (
    <div className="gym-forge" data-testid="gym-forge-overview">
      <div className="gym-loop">
        <div className="gym-loop-head">
          <span className="gym-loop-title">Prometheus closed-loop training pipeline</span>
          <span className="gym-loop-tag">
            {r?.base ? `${r.base}${r.id ? ` · ${r.id}` : ''}` : 'Local traces & GPU'}
          </span>
        </div>
        <div className="gym-loop-steps" role="list" aria-label="Closed-loop training pipeline">
          {steps.map((st, idx) => (
            <div key={st.num} className="gym-loop-slot" role="listitem">
              {idx > 0 ? (
                <span className="gym-loop-arrow" aria-hidden="true">
                  →
                </span>
              ) : null}
              <div className={`gym-lstep is-${st.tone}${st.active ? ' is-active' : ''}`}>
                <div className="gym-lstep-h">
                  <span>
                    {st.num} · {st.title}
                  </span>
                  <span aria-hidden="true">{stageMark(st.tone, st.active)}</span>
                </div>
                <div className="gym-lstep-v">{st.value}</div>
                <div className="gym-lstep-s">{st.sub}</div>
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="gym-kpis" data-testid="gym-now-kpis">
        <div className="gym-kpi">
          <div className="gym-kpi-k">Trace pool</div>
          <div className="gym-kpi-v is-tone-brass">
            {poolTotal !== null ? fmtCount(poolTotal) : trainRows !== null ? fmtCount(trainRows) : '—'}
          </div>
          <div className="gym-kpi-s">
            {trainRows !== null && r?.id ? `${fmtCount(trainRows)} used in ${r.id}` : toolShare !== null ? `${fmtShare(toolShare)} with tool calls` : 'Local agent traces'}
          </div>
        </div>

        <div className="gym-kpi">
          <div className="gym-kpi-k">Validation loss</div>
          <div className="gym-kpi-v is-tone-online">
            {valLast !== null ? valLast.toFixed(3) : '—'}
            {valDropPct !== null ? <span className="gym-delta-pill is-tone-online">{`${valDropPct > 0 ? '+' : ''}${valDropPct.toFixed(1)}%`}</span> : null}
          </div>
          <div className="gym-kpi-s">
            {valFirst !== null && valLast !== null && valSeries.length > 1
              ? `${valFirst.toFixed(3)} → ${valLast.toFixed(3)}`
              : t?.epoch !== null && t?.epoch !== undefined && t.epochs !== null
                ? `epoch ${t.epoch.toFixed(2)} of ${t.epochs}`
                : 'Evaluated on held-out traces'}
          </div>
        </div>

        <div className="gym-kpi">
          <div className="gym-kpi-k">{headline ? 'Top gate delta' : 'Training progress'}</div>
          <div className={`gym-kpi-v${headline?.criterion.status === 'pass' ? ' is-tone-online' : ''}`}>
            {headline && headline.criterion.deltaPts !== null ? (
              <>
                {fmtPts(headline.criterion.deltaPts)}
                {headline.criterion.status === 'pass' ? <span className="gym-delta-pill is-tone-online">Pass</span> : null}
              </>
            ) : pct !== null ? (
              `${Math.round(pct)}%`
            ) : (
              '—'
            )}
          </div>
          <div className="gym-kpi-s">
            {headline && headline.criterion.candidatePts !== null && headline.criterion.basePts !== null
              ? `${headline.criterion.candidatePts.toFixed(1)} vs ${headline.criterion.basePts.toFixed(1)} (${headline.card.round})`
              : t && t.step !== null && t.total !== null
                ? `step ${fmtCount(t.step)} of ${fmtCount(t.total)}`
                : 'Paired against base model'}
          </div>
        </div>

        <div className="gym-kpi">
          <div className="gym-kpi-k">Local GPU</div>
          <div className="gym-kpi-v">
            {peakPowerW !== null ? `${peakPowerW.toFixed(0)} W` : peakTempC !== null ? `${peakTempC.toFixed(0)} °C` : '—'}
            {peakPowerW !== null && peakTempC !== null ? <span className="gym-delta-pill is-tone-brass">{`${peakTempC.toFixed(0)} °C`}</span> : null}
          </div>
          <div className="gym-kpi-s">
            {ln?.training && ln.training.stepFrom !== null && ln.training.stepTo !== null
              ? `${fmtCount(ln.training.stepTo - ln.training.stepFrom)} steps overnight`
              : trainGpu?.vramUsedMib !== null && trainGpu?.vramUsedMib !== undefined && trainGpu?.vramTotalMib
                ? `${(trainGpu.vramUsedMib / 1024).toFixed(1)} / ${(trainGpu.vramTotalMib / 1024).toFixed(1)} GiB VRAM`
                : 'On-premise silicon'}
          </div>
        </div>
      </div>
    </div>
  )
}

function NowSection({ s, now }: { s: GymStatus; now: number }) {
  const r = s.round
  const t = s.training
  const p = s.postTrain
  const ln = s.lastNight
  const sv = servicesHeadline(s.hosts)
  const upcoming = s.schedule.filter((w) => w.at >= now)
  const failed = s.sources.filter((x) => !x.ok)
  const alerts = visibleAlerts(s)
  const pct = t && t.step !== null && t.total ? share(t.step, t.total) : null
  const head = ln ? nightHeadline(ln) : null
  // Past training the live card is the after-training checks; Training is then a finished card, collapsed to one line.
  const postLive = activePhase(s) === 'post_train'
  const boundRunId = r?.runId ?? s.pipeline?.runId ?? t?.run ?? null
  return (
    <>
      <GymForgeOverview s={s} />
      <div className="gym-grid">
      {postLive ? <PostTrainCard p={p} now={now} live /> : null}
      {s.pipeline ? <PipelineStepperCard pipeline={s.pipeline} hosts={s.hosts} now={now} /> : null}
      <Card title="Where it stands">
        <div className="gym-hero">
          <span className="gym-hero-n">{r?.id ?? 'No round'}</span>
          <span className="gym-hero-sub">{r ? codeWords(r.phase) : NOT}</span>
          {s.servingChampion ? (
            <span className="gym-champ-pill" data-testid="gym-serving-champion">
              Serving champion: {s.servingChampion.id}
              {s.servingChampion.quant ? ` · ${quantWords(s.servingChampion.quant)}` : ''}
            </span>
          ) : null}
        </div>
        {r ? (
          <>
            {boundRunId ? <KV label="Active run">{boundRunId}</KV> : null}
            {r.recipe ? <KV label="Recipe">{r.recipe}</KV> : null}
            {r.phaseSince !== null ? <KV label="In this phase since">{dayClock(r.phaseSince)}</KV> : null}
            <KV label="Decision">{r.decision ? codeWords(r.decision) : NOT}</KV>
            {r.base ? <KV label="Base model">{r.base}</KV> : null}
            {r.trainRows !== null ? <KV label="Training examples">{fmtCount(r.trainRows)}</KV> : null}
            {r.stopAfter ? <KV label="If it fails">Last round on this base</KV> : null}
          </>
        ) : null}
        {sv ? (
          <KV label="Services">
            <State tone={sv.tone}>{sv.text}</State>
          </KV>
        ) : null}
      </Card>

      <Card title="Last night">
        {ln && head ? (
          <>
            <div className="gym-hero">
              <State tone={head.tone}>{head.text}</State>
            </div>
            {ln.date ? <KV label="The night ending">{new Date(`${ln.date}T12:00:00`).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })}</KV> : null}
            {ln.windows.map((w, i) => (
              <KV key={i} label={w.host ? `${codeWords(w.host)}’s window` : 'Window'}>
                {w.openedAt !== null ? clock(w.openedAt) : '?'} to {w.closedAt !== null ? clock(w.closedAt) : 'still open'}
                {w.restoreOk === true ? ', restored' : w.restoreOk === false ? ', restore failed' : ''}
              </KV>
            ))}
            {ln.training && ln.training.stepFrom !== null && ln.training.stepTo !== null ? (
              <KV label="Training steps">
                {fmtCount(ln.training.stepFrom)} to {fmtCount(ln.training.stepTo)} ({fmtCount(ln.training.stepTo - ln.training.stepFrom)})
              </KV>
            ) : null}
            {ln.teacher ? <KV label="Teacher examples kept">{n0(ln.teacher.rows)}</KV> : null}
            {ln.gpu ? (
              <KV label="GPU at most">
                {n0(ln.gpu.maxTempC, (x) => `${x.toFixed(0)} °C`)}, {n0(ln.gpu.maxPowerW, (x) => `${x.toFixed(0)} W`)}
              </KV>
            ) : null}
            {ln.nightWatchHosts.map((w) => {
              const said = nightWords(w.result)
              return (
                <KV key={w.host} label={`Night watch, ${codeWords(w.host).toLowerCase()}`}>
                  <State tone={said.tone}>
                    {w.result === 'ok' ? 'Passed' : w.result === 'fail' ? 'Failed' : w.result === 'not_armed' ? 'Not armed' : 'Didn’t report'}
                    {w.problems !== null && w.problems > 0 ? `, ${w.problems} problem${w.problems === 1 ? '' : 's'}` : ''}
                    {w.reason ? `: ${reasonWords(w.reason)}` : ''}
                    {w.steps !== null ? `, ${fmtCount(w.steps)} step${w.steps === 1 ? '' : 's'}` : ''}
                    {w.checkedAt !== null ? `, checked ${clock(w.checkedAt)}` : ''}
                  </State>
                </KV>
              )
            })}
            <KV label="Alerts overnight">{n0(ln.alerts)}</KV>
          </>
        ) : (
          <Empty>The gym hasn’t reported on last night.</Empty>
        )}
      </Card>

      {s.interimEvals.length > 0 ? <InterimEvalsCard evals={s.interimEvals} now={now} /> : null}

      {postLive ? <TrainingCard t={t} p={p} now={now} live={false} pct={pct} /> : null}
      {postLive ? null : <TrainingCard t={t} p={p} now={now} live pct={pct} />}

      {postLive ? null : <PostTrainCard p={p} now={now} live={false} />}

      <Card title="Coming up">
        {upcoming.length > 0 ? (
          <ul className="gym-list">
            {upcoming.slice(0, 12).map((w, i) => (
              <li key={i}>
                <span className="gym-when">{dayClock(w.at)}</span>
                <span>
                  {codeWords(w.kind)}
                  {w.host ? <span className="gym-on"> · {codeWords(w.host)}</span> : null}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <Empty>Nothing is scheduled.</Empty>
        )}
      </Card>

      <Card title="Alerts">
        {alerts.length > 0 ? (
          <ul className="gym-list">
            {alerts.map((a, i) => (
              <li key={i}>
                <span className="gym-when">{a.since !== null ? `since ${dayClock(a.since)}` : ''}</span>
                <State tone={a.severity === 'critical' ? 'err' : a.severity === 'warn' ? 'warn' : 'idle'}>
                  {codeWords(a.kind)}
                  {a.service ? `: ${codeWords(a.service).toLowerCase()}` : ''}
                  {a.reason ? ` — ${reasonWords(a.reason)}` : ''}
                  {a.host ? ` · ${codeWords(a.host)}` : ''}
                  {a.count !== null && a.count > 1 ? ` (${a.count})` : ''}
                </State>
              </li>
            ))}
          </ul>
        ) : (
          <State tone="ok">Nothing is wrong right now</State>
        )}
      </Card>

      {failed.length > 0 ? (
        <Card title="What the gym couldn’t read">
          <ul className="gym-list">
            {failed.map((x, i) => (
              <li key={i}>
                <span className="gym-when">{x.host ? codeWords(x.host) : ''}</span>
                <span>
                  {codeWords(x.id)}: {x.error ? codeWords(x.error) : 'not read'}
                </span>
              </li>
            ))}
          </ul>
          <p className="gym-note">Anything that depends on these shows as not reported.</p>
        </Card>
      ) : null}

      <GymControlCard s={s} now={now} />

      <Card title="What happened" wide>
        {s.timeline.length > 0 ? (
          <ul className="gym-list">
            {s.timeline.slice(0, 40).map((e, i) => (
              <li key={i}>
                <span className="gym-when">{dayClock(e.at)}</span>
                <span>
                  {codeWords(e.kind)}
                  {e.value !== null ? ` (${fmtCount(e.value)})` : ''}
                  {e.host || e.round ? <span className="gym-on"> · {[e.host ? codeWords(e.host) : null, e.round].filter(Boolean).join(' · ')}</span> : null}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <Empty>Nothing has been recorded.</Empty>
        )}
      </Card>
      </div>
    </>
  )
}

function PipelineStepperCard({ pipeline, hosts, now }: { pipeline: GymPipeline; hosts: readonly GymHost[]; now: number }) {
  const trainGpu = hosts.find((h) => h.id === 'train_host')?.gpu ?? null
  const activeStageObj = pipeline.stages.find((st) => st.id === pipeline.activeStage) ?? null
  const secPerUnit = activeStageObj?.secPerUnit ?? pipeline.secPerUnit
  const unit = activeStageObj?.unit ?? pipeline.unit
  const stageTone = (status: string): GymTone => (status === 'done' ? 'ok' : status === 'running' ? 'warn' : status === 'failed' ? 'err' : 'idle')
  const stageMark = (status: string): string => (status === 'done' ? '✓' : status === 'running' ? '▸' : status === 'failed' ? '✕' : '·')
  return (
    <Card title="Pipeline progress" wide>
      <div className="gym-stepper" role="list" aria-label="Pipeline stages" data-testid="gym-pipeline-stepper">
        {pipeline.stages.map((st) => {
          const tone = stageTone(st.status)
          const metric = st.metricLabel !== null && st.metricValue !== null ? `${st.metricLabel} ${st.metricValue.toFixed(2)}` : null
          const count = st.done !== null && st.total !== null ? `${fmtCount(st.done)}/${fmtCount(st.total)}${st.unit ? ` ${st.unit}` : ''}` : null
          const sub = [metric, count, st.reason ? reasonWords(st.reason) : null].filter(Boolean).join(' · ')
          return (
            <div key={st.id} role="listitem" className={`gym-stage-pill is-${tone}${st.id === pipeline.activeStage ? ' is-active' : ''}`}>
              <span className="gym-stage-head">
                <span aria-hidden="true" className="gym-state-mark">
                  {stageMark(st.status)}
                </span>
                <span>{codeWords(st.id)}</span>
              </span>
              {sub ? <span className="gym-stage-sub">{sub}</span> : null}
            </div>
          )
        })}
      </div>
      <div className="gym-facts">
        {pipeline.runId ? <KV label="Active candidate run">{pipeline.runId}</KV> : null}
        {pipeline.activeStage ? <KV label="Active stage">{codeWords(pipeline.activeStage)}</KV> : null}
        {pipeline.updatedAt !== null ? <KV label="Stage heartbeat">{fmtAgo(pipeline.updatedAt, now)}</KV> : null}
        {secPerUnit !== null ? <KV label="Stage throughput">{`${secPerUnit.toFixed(1)} s / ${unit ?? 'unit'}`}</KV> : null}
        {trainGpu && trainGpu.tempC !== null ? (
          <KV label="Training GPU">
            {`${Math.round(trainGpu.tempC)} °C`}
            {trainGpu.utilPct !== null ? ` · ${Math.round(trainGpu.utilPct)}% util` : ''}
            {trainGpu.vramUsedMib !== null && trainGpu.vramTotalMib !== null ? ` · ${(trainGpu.vramUsedMib / 1024).toFixed(1)} / ${(trainGpu.vramTotalMib / 1024).toFixed(1)} GiB` : ''}
          </KV>
        ) : null}
        {pipeline.plannedServicePause && pipeline.status === 'running' ? (
          <KV label="GPU hold">
            <State tone="idle">{`${codeWords(pipeline.plannedServicePause)} paused by active gym stage`}</State>
          </KV>
        ) : null}
        {pipeline.reason && pipeline.status === 'failed' ? (
          <KV label="Failure reason">
            <State tone="err">{reasonWords(pipeline.reason)}</State>
          </KV>
        ) : null}
      </div>
    </Card>
  )
}

function InterimEvalsCard({ evals, now }: { evals: readonly GymInterimEval[]; now: number }) {
  if (evals.length === 0) return null
  return (
    <Card title="Live interim evaluations" wide>
      <table className="gym-interim" data-testid="gym-interim-evals">
        <thead>
          <tr>
            <th scope="col">Suite</th>
            <th scope="col">Candidate</th>
            <th scope="col">Champion</th>
            <th scope="col">Delta</th>
            <th scope="col">Progress</th>
          </tr>
        </thead>
        <tbody>
          {evals.map((e) => {
            const deltaTone: GymTone = e.deltaPts === null ? 'idle' : e.deltaPts >= 0 ? 'ok' : 'err'
            return (
              <tr key={e.suite}>
                <td>
                  <strong>{codeWords(e.suite)}</strong>
                  {e.updatedAt !== null ? <span className="gym-interim-meta"> · {fmtAgo(e.updatedAt, now)}</span> : null}
                </td>
                <td>{e.candidatePts !== null ? `${e.candidatePts.toFixed(1)}%` : NOT}</td>
                <td>{e.championPts !== null ? `${e.championPts.toFixed(1)}%` : '—'}</td>
                <td>{e.deltaPts !== null ? <State tone={deltaTone}>{fmtPts(e.deltaPts)}</State> : '—'}</td>
                <td>
                  {e.scored !== null && e.total !== null ? `${fmtCount(e.scored)} / ${fmtCount(e.total)}` : codeWords(e.status)}
                  {e.secPerCase !== null ? ` · ${e.secPerCase.toFixed(2)} s/case` : ''}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </Card>
  )
}

// ── Rounds ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────
const STATUS_TONE: Record<GymCriterion['status'], GymTone> = { pass: 'ok', fail: 'err', underpowered: 'warn', info: 'idle', other: 'idle' }
const STATUS_WORD: Record<GymCriterion['status'], string> = { pass: 'Pass', fail: 'Fail', underpowered: 'Too few samples', info: 'For information', other: 'Other' }

/** One criterion in one scorecard: the change against the base model as a dot on the row's shared scale, its confidence interval
 *  as a band, the bar it has to clear as a tick, and zero as a hairline. Pass or fail is said in words beside the number. */
function GateCell({ c, domain }: { c: GymCriterion; domain: { min: number; max: number } }) {
  const bar = barAt(c.bar)
  const said = `${c.deltaPts !== null ? fmtPts(c.deltaPts) : 'no change measured'} against the base model${c.ciLowPts !== null && c.ciHighPts !== null ? `, likely between ${fmtPts(c.ciLowPts)} and ${fmtPts(c.ciHighPts)}` : ''}; ${barWords(c.bar)}; ${STATUS_WORD[c.status].toLowerCase()}${c.candidatePts !== null && c.basePts !== null ? `. Candidate ${c.candidatePts.toFixed(1)}, base ${c.basePts.toFixed(1)}` : ''}${c.n !== null ? `, ${fmtCount(c.n)} samples` : ''}`
  return (
    <div className={`gym-gate is-${c.status}`} title={said}>
      <div className="gym-gate-top">
        <span className="gym-gate-n">{c.deltaPts !== null ? fmtPts(c.deltaPts) : '—'}</span>
        <State tone={STATUS_TONE[c.status]}>{STATUS_WORD[c.status]}</State>
      </div>
      <div className="gym-gate-track" role="img" aria-label={said}>
        <div className="gym-gate-zero" style={{ left: `${along(0, domain)}%` }} />
        {c.ciLowPts !== null && c.ciHighPts !== null ? <div className="gym-gate-ci" style={{ left: `${along(c.ciLowPts, domain)}%`, width: `${along(c.ciHighPts, domain) - along(c.ciLowPts, domain)}%` }} /> : null}
        {bar !== null ? <div className="gym-gate-bar" style={{ left: `${along(bar, domain)}%` }} /> : null}
        {c.deltaPts !== null ? <div className="gym-gate-dot" style={{ left: `${along(c.deltaPts, domain)}%` }} /> : null}
      </div>
      <div className="gym-gate-sub">{c.candidatePts !== null && c.basePts !== null ? `${c.candidatePts.toFixed(1)} vs ${c.basePts.toFixed(1)}` : ''}</div>
    </div>
  )
}

const colKey = (c: GymScorecard): string => [c.round, c.run, c.candidate, c.quant, c.vs].join('/')
const quantWords = (q: string): string => q.toUpperCase().replace(/_/g, ' ')

function FilterRow({ label, value, options, onPick }: { label: string; value: string; options: { id: string; label: string }[]; onPick: (id: string) => void }) {
  return (
    <div className="gym-filter" role="group" aria-label={label}>
      <span className="gym-filter-label">{label}</span>
      {options.map((o) => (
        <button key={o.id} className={`pill${o.id === value ? ' is-active' : ''}`} aria-pressed={o.id === value} onClick={() => onPick(o.id)}>
          {o.label}
        </button>
      ))}
    </div>
  )
}

function RoundsSection({ s }: { s: GymStatus }) {
  const all = s.scorecards
  const options = useMemo(() => roundsOptions(all), [all])
  // What you picked is kept while the status refreshes; null means "the default slice", which follows what the gym serves.
  const [picked, setPicked] = useState<GymRoundsFilter | null>(null)
  const filter = picked ?? defaultRoundsFilter(all)
  const set = (part: Partial<GymRoundsFilter>): void => setPicked({ ...filter, ...part })
  const groups = groupScorecards(all, filter)
  const cards = groups.flatMap((g) => g.cards)
  const headline = useMemo(() => pickHeadlineCriterion(cards, s.round?.id), [cards, s.round?.id])
  const ids: string[] = []
  const bars = new Map<string, GymCriterion['bar']>()
  for (const c of cards)
    for (const k of c.criteria)
      if (!bars.has(k.id)) {
        ids.push(k.id)
        bars.set(k.id, k.bar)
      }
  const sets = [...new Set(cards.flatMap((c) => c.replay.map((r) => r.set)))]
  if (all.length === 0) return <Empty>The gym hasn’t reported any gate results.</Empty>
  return (
    <div className="gym-rounds-wrap">
      {headline && headline.criterion.deltaPts !== null ? (
        <div className={`gym-rounds-hero${headline.criterion.status === 'pass' ? ' is-pass' : ''}`} data-testid="gym-rounds-hero">
          <div className="gym-rounds-hero-body">
            <span className="gym-rounds-hero-k">
              Paired promotion gates · {headline.card.round}
              {headline.card.quant ? ` · ${quantWords(headline.card.quant)}` : ''}
            </span>
            <div className="gym-rounds-hero-t">
              {codeWords(headline.criterion.id)}
              {headline.criterion.candidatePts !== null && headline.criterion.basePts !== null ? `: ${headline.criterion.candidatePts.toFixed(1)} vs ${headline.criterion.basePts.toFixed(1)}` : ''}
            </div>
            <div className="gym-rounds-hero-s">
              {headline.criterion.status === 'pass' && headline.card.verdict !== 'pass'
                ? 'Gate cleared — promotion held safely until all paired checks clear'
                : barWords(headline.criterion.bar)}
            </div>
          </div>
          <div className="gym-rounds-hero-stat">
            <span className="gym-rounds-hero-n">{fmtPts(headline.criterion.deltaPts)}</span>
            <State tone={STATUS_TONE[headline.criterion.status]}>{STATUS_WORD[headline.criterion.status]}</State>
          </div>
        </div>
      ) : null}
      <div className="gym-filters" data-testid="gym-rounds-filters">
        <FilterRow label="Quantisation" value={filter.quant} onPick={(quant) => set({ quant })} options={[...options.quants.map((q) => ({ id: q, label: quantWords(q) })), { id: 'all', label: 'All' }]} />
        <FilterRow label="Compared" value={filter.vs} onPick={(vs) => set({ vs })} options={[...options.vs.map((v) => ({ id: v, label: codeWords(v) })), { id: 'all', label: 'All' }]} />
        <FilterRow label="Candidate" value={filter.candidate} onPick={(candidate) => set({ candidate })} options={[{ id: 'kept', label: 'Kept' }, ...options.candidates.map((c) => ({ id: c, label: c })), { id: 'all', label: 'All' }]} />
      </div>
      {cards.length === 0 ? (
        <Empty>No gate result matches these three choices.</Empty>
      ) : (
        <>
          <div className="gym-legend" aria-hidden="true">
            <span>
              <i className="gym-key is-dot" /> Change against the base model
            </span>
            <span>
              <i className="gym-key is-ci" /> Where it likely lies
            </span>
            <span>
              <i className="gym-key is-bar" /> Bar to clear
            </span>
            <span>
              <i className="gym-key is-zero" /> No change
            </span>
          </div>
          <table className="gym-rounds">
            <thead>
              <tr>
                <th scope="col" rowSpan={2}>
                  Gate
                </th>
                {groups.map((g) => (
                  <th scope="colgroup" colSpan={g.cards.length} key={g.round} className="gym-round-head">
                    <span className="gym-round-id">{g.round === GYM_REFERENCE ? codeWords(GYM_REFERENCE) : g.round}</span>
                    {g.noneKept ? <span className="gym-round-state">no candidate was kept: showing all</span> : null}
                  </th>
                ))}
              </tr>
              <tr>
                {groups.map((g) =>
                  g.cards.map((c, i) => (
                    <th scope="col" key={colKey(c)} className={i === 0 ? 'gym-round-first' : undefined}>
                      <span className="gym-cand">{isReferenceCard(c) ? codeWords(c.candidate) : c.candidate}</span>
                      {isReferenceCard(c) ? (
                        <State tone="idle">Reference only</State>
                      ) : (
                        <State tone={c.verdict === 'pass' ? 'ok' : c.verdict === 'fail' ? 'err' : 'idle'}>
                          {c.verdict === 'pass' ? 'Pass' : c.verdict === 'fail' ? 'Fail' : 'No verdict'}
                          {c.outcome && c.outcome !== c.verdict ? ` · ${codeWords(c.outcome)}` : ''}
                        </State>
                      )}
                      <span className="gym-round-state">{[c.quant ? quantWords(c.quant) : null, c.promoted ? 'promoted' : c.selected ? 'kept' : null].filter(Boolean).join(' · ')}</span>
                      {c.vs && !isReferenceCard(c) && filter.vs === 'all' ? <span className="gym-round-state">{codeWords(c.vs)}</span> : null}
                    </th>
                  ))
                )}
              </tr>
            </thead>
            <tbody>
              {ids.map((id) => {
                const row = cards.map((c) => c.criteria.find((k) => k.id === id))
                const domain = deltaDomain(row)
                const measured = row.filter((k): k is GymCriterion => k !== undefined)
                const hasPass = measured.some((k) => k.status === 'pass')
                const allUnderpowered = measured.length > 0 && measured.every((k) => k.status === 'underpowered')
                return (
                  <tr key={id} className={hasPass ? 'is-has-pass' : allUnderpowered ? 'is-low-signal' : undefined}>
                    <th scope="row">
                      {codeWords(id)}
                      <span className="gym-round-state">{barWords(bars.get(id) as GymCriterion['bar'])}</span>
                    </th>
                    {cards.map((c, i) => (
                      <td key={colKey(c)}>{row[i] ? <GateCell c={row[i] as GymCriterion} domain={domain} /> : <span className="gym-none">not measured</span>}</td>
                    ))}
                  </tr>
                )
              })}
              {sets.map((set1) => (
                <tr key={`replay/${set1}`}>
                  <th scope="row">
                    Replay: {codeWords(set1)}
                    <span className="gym-round-state">final answers right; tool choices right</span>
                  </th>
                  {cards.map((c) => {
                    const r = c.replay.find((x) => x.set === set1)
                    return (
                      <td key={colKey(c)}>
                        {r ? (
                          <div className="gym-replay">
                            {r.faPass !== null && r.faN ? (
                              <span>
                                {r.faPass} of {r.faN} ({Math.round(share(r.faPass, r.faN))}%)
                              </span>
                            ) : (
                              <span className="gym-none">not measured</span>
                            )}
                            {r.tcPass !== null && r.tcN ? (
                              <span>
                                {r.tcPass} of {r.tcN} ({Math.round(share(r.tcPass, r.tcN))}%)
                              </span>
                            ) : null}
                          </div>
                        ) : (
                          <span className="gym-none">not measured</span>
                        )}
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </div>
  )
}

// ── Data ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
function GenCard({ title, w }: { title: string; w: GymGenWindow }) {
  return (
    <Card title={title}>
      <KV label="Examples kept">{n0(w.rows)}</KV>
      <KV label="An hour">{n0(w.rowsPerHour)}</KV>
      <KV label="Kept, of what was made">{n0(w.keepRate, fmtShare)}</KV>
      {w.byTeacherPerHour.length > 0 ? (
        <>
          <h4 className="gym-sub">By teacher, an hour</h4>
          <Ranked rows={w.byTeacherPerHour} fmt={(x) => (x >= 10 ? fmtCount(x) : x.toFixed(1))} />
        </>
      ) : null}
    </Card>
  )
}
function UsageRows({ label, u }: { label: string; u: GymUsage }) {
  return (
    <>
      <KV label={`Calls, ${label}`}>
        {n0(u.ok)} of {n0(u.attempts)} worked{u.errors > 0 ? `, ${fmtCount(u.errors)} errors` : ''}
      </KV>
      <KV label={`Tokens in, ${label}`}>
        {n0(u.inputTokens, fmtBig)}
        {u.cachedInputTokens !== null && u.inputTokens ? ` (${Math.round(share(u.cachedInputTokens, u.inputTokens))}% cached)` : ''}
      </KV>
      <KV label={`Tokens out, ${label}`}>{n0(u.outputTokens, fmtBig)}</KV>
    </>
  )
}

function DataSection({ s }: { s: GymStatus }) {
  const d = s.data
  const g = s.generation
  const tp = s.tokenPlan
  if (!d && !g && !tp) return <Empty>The gym hasn’t reported on its data.</Empty>
  const ds = d?.dataset
  const history: GymCount[] = (d?.history ?? []).filter((h) => h.trainRows !== null).map((h) => ({ id: h.round, n: h.trainRows as number }))
  const poolFirst = d && d.poolGrowth.length > 1 ? d.poolGrowth[0][1] : null
  const poolLast = d && d.poolGrowth.length > 1 ? d.poolGrowth[d.poolGrowth.length - 1][1] : null
  const poolAddedTotal = poolFirst !== null && poolLast !== null ? poolLast - poolFirst : null
  const showDataKpis = Boolean(d?.pool || ds)
  return (
    <>
      {showDataKpis ? (
        <div className="gym-kpis" data-testid="gym-data-kpis">
          <div className="gym-kpi">
            <div className="gym-kpi-k">Trace pool</div>
            <div className="gym-kpi-v is-tone-brass">
              {d?.pool?.rowsTotal !== null && d?.pool?.rowsTotal !== undefined ? fmtCount(d.pool.rowsTotal) : '—'}
              {poolAddedTotal !== null && poolAddedTotal > 0 ? <span className="gym-delta-pill is-tone-brass">{`+${fmtBig(poolAddedTotal)}`}</span> : null}
            </div>
            <div className="gym-kpi-s">
              {d && d.poolGrowth.length > 1 ? `${day(d.poolGrowth[0][0])} → ${day(d.poolGrowth[d.poolGrowth.length - 1][0])}` : 'Local Prometheus traces'}
            </div>
          </div>
          <div className="gym-kpi">
            <div className="gym-kpi-k">With tool calls</div>
            <div className="gym-kpi-v is-tone-online">{ds?.toolCallShare !== null && ds?.toolCallShare !== undefined ? fmtShare(ds.toolCallShare) : '—'}</div>
            <div className="gym-kpi-s">Real multi-step agent runs</div>
          </div>
          <div className="gym-kpi">
            <div className="gym-kpi-k">Typical trace</div>
            <div className="gym-kpi-v">{ds?.tokensP50 !== null && ds?.tokensP50 !== undefined ? fmtBig(ds.tokensP50) : '—'}</div>
            <div className="gym-kpi-s">{ds?.tokensP90 !== null && ds?.tokensP90 !== undefined ? `Long p90: ${fmtCount(ds.tokensP90)} tokens` : 'Tokens per trace'}</div>
          </div>
          <div className="gym-kpi">
            <div className="gym-kpi-k">Seed diversity</div>
            <div className={`gym-kpi-v${ds?.seedsOverCap === 0 ? ' is-tone-online' : ''}`}>
              {ds?.seedsOverCap === 0 ? '✓ Clean' : ds?.seedsOverCap !== null && ds?.seedsOverCap !== undefined ? fmtCount(ds.seedsOverCap) : '—'}
            </div>
            <div className="gym-kpi-s">{ds?.perSeedCap !== null && ds?.perSeedCap !== undefined ? `Cap ${fmtCount(ds.perSeedCap)}/seed · ${ds.seedsOverCap === 0 ? '0 over' : 'over cap'}` : 'Deduplicated seeds'}</div>
          </div>
        </div>
      ) : null}
      <div className="gym-grid">
        {d?.pool ? (
          <Card title="Pool" wide={d.poolGrowth.length > 1}>
            <div className="gym-hero">
              <span className="gym-hero-n">{n0(d.pool.rowsTotal)}</span>
              <span className="gym-hero-sub">examples in the pool{d.pool.updatedAt !== null ? `, as of ${dayClock(d.pool.updatedAt)}` : ''}</span>
            </div>
            {d.poolGrowth.length > 1 ? (
              <>
                <div className="gym-sub-row">
                  <h4 className="gym-sub">Examples in the pool, day by day</h4>
                  {poolFirst !== null && poolLast !== null ? (
                    <span className="gym-delta-pill is-tone-brass">
                      {fmtCount(poolFirst)} → {fmtCount(poolLast)}
                    </span>
                  ) : null}
                </div>
                <LineChart tone="brass" series={d.poolGrowth} label="Examples in the pool" fmtX={day} fmtY={fmtCount} />
              </>
            ) : null}
            <div className={d.poolGrowth.length > 1 ? 'gym-facts' : undefined}>
              {d.pool.bySource.length > 0 ? (
                <div>
                  <h4 className="gym-sub">All of it, by source</h4>
                  <Ranked rows={d.pool.bySource} tone="brass" />
                </div>
              ) : null}
              {d.poolAdded.length > 0 ? (
                <div>
                  <h4 className="gym-sub">Added over these days, by source</h4>
                  <Ranked rows={d.poolAdded} tone="online" />
                </div>
              ) : null}
            </div>
          </Card>
        ) : null}
        {history.length > 0 ? (
          <Card title="Training examples, round by round">
            <Ranked rows={history} tone="online" showShare={false} />
          </Card>
        ) : null}
        {ds ? (
          <Card title={`This round’s dataset${ds.name ? ` · ${ds.name}` : ''}`}>
            {ds.toolCallShare !== null ? (
              <div className="gym-comp-bar">
                <div className="gym-comp-head">
                  <span>Tool-call composition</span>
                  <span className="gym-comp-val">{fmtShare(ds.toolCallShare)} tool calls</span>
                </div>
                <Meter percent={Math.round((ds.toolCallShare <= 1 ? ds.toolCallShare * 100 : ds.toolCallShare))} label={`${fmtShare(ds.toolCallShare)} of dataset examples include a tool call`} />
              </div>
            ) : null}
            <KV label="Training examples">{n0(ds.trainRows)}</KV>
            <KV label="Held out for validation">{n0(ds.valRows)}</KV>
            <KV label="With a tool call">{n0(ds.toolCallShare, fmtShare)}</KV>
            <KV label="Length, typical and long">{ds.tokensP50 !== null && ds.tokensP90 !== null ? `${fmtCount(ds.tokensP50)} and ${fmtCount(ds.tokensP90)} tokens` : NOT}</KV>
            <KV label="Most examples from one seed">{n0(ds.perSeedCap)}</KV>
            <KV label="Seeds over that cap">{ds.seedsOverCap === null ? NOT : ds.seedsOverCap === 0 ? <State tone="ok">None</State> : <State tone="warn">{fmtCount(ds.seedsOverCap)}</State>}</KV>
            {ds.parts.map((p) => (
              <KV key={p.name} label={`Part ${p.name}`}>
                {n0(p.trainRows)}
              </KV>
            ))}
          </Card>
        ) : null}
      {ds && ds.bySource.length > 0 ? (
        <Card title="Dataset by source">
          <Ranked rows={ds.bySource} />
        </Card>
      ) : null}
      {ds && ds.byArea.length > 0 ? (
        <Card title="Dataset by area">
          <Ranked rows={ds.byArea} />
        </Card>
      ) : null}
      {ds && ds.byCategory.length > 0 ? (
        <Card title="Dataset by category">
          <Ranked rows={ds.byCategory} />
        </Card>
      ) : null}
      {d && d.tasksets.length > 0 ? (
        <Card title="Written task sets and their variety" wide>
          <table className="gym-table">
            <thead>
              <tr>
                <th scope="col">Set</th>
                <th scope="col">Tasks</th>
                <th scope="col">Sameness</th>
                <th scope="col">With earlier sets</th>
                <th scope="col">Repeats of earlier</th>
                <th scope="col">Seeds</th>
                <th scope="col">Most from one seed</th>
              </tr>
            </thead>
            <tbody>
              {d.tasksets.map((t) => (
                <tr key={t.name}>
                  <th scope="row">
                    {t.name}
                    {t.held ? <span className="gym-on"> · held out</span> : null}
                  </th>
                  <td>{n0(t.rows)}</td>
                  <td>{n0(t.selfBleu4, (x) => x.toFixed(3))}</td>
                  <td>{n0(t.selfBleu4WithEarlier, (x) => x.toFixed(3))}</td>
                  <td>{n0(t.dupOfEarlierShare, fmtShare)}</td>
                  <td>{n0(t.seedsUsed)}</td>
                  <td>{n0(t.perSeedMax)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="gym-note">Sameness is self-BLEU-4 over a sample of the set: lower means more varied.</p>
        </Card>
      ) : null}
      {g?.last24h ? <GenCard title="Teachers, last 24 hours" w={g.last24h} /> : null}
      {g?.sinceRoundStart ? <GenCard title="Teachers, since the round started" w={g.sinceRoundStart} /> : null}
      {g && (g.activeRuns.length > 0 || g.judge24h) ? (
        <Card title="Running now, and the judge">
          {g.activeRuns.map((r, i) => (
            <div key={i}>
              <KV label={`${codeWords(r.teacher)}${r.taskset ? ` on ${r.taskset}` : ''}`}>
                {n0(r.tasksDone)} of {n0(r.tasksTotal)} tasks{r.tasksPerHour !== null ? `, ${fmtCount(r.tasksPerHour)} an hour` : ''}
              </KV>
              {r.tasksDone !== null && r.tasksTotal ? <Meter percent={share(r.tasksDone, r.tasksTotal)} label={`${Math.round(share(r.tasksDone, r.tasksTotal))}% of tasks done`} /> : null}
            </div>
          ))}
          {g.activeRuns.length === 0 ? <KV label="Teacher runs">None running</KV> : null}
          {g.judge24h ? (
            <KV label="Judge, last 24 hours">
              {n0(g.judge24h.calls)} calls: {n0(g.judge24h.pass)} passed, {n0(g.judge24h.fail)} failed
            </KV>
          ) : null}
        </Card>
      ) : null}
      {tp ? (
        <Card title="Token plan">
          <KV label="State">
            <State tone={tp.state === 'ok' ? 'ok' : tp.state === 'stopped' ? 'err' : tp.state === 'paused' ? 'warn' : 'idle'}>
              {tp.state === 'ok' ? 'Accepting requests' : tp.state === 'paused' ? 'Paused: out of quota until it resets' : tp.state === 'stopped' ? 'Stopped: refused, needs you' : codeWords(tp.state)}
              {tp.since !== null ? ` since ${dayClock(tp.since)}` : ''}
            </State>
          </KV>
          {tp.usage24h ? <UsageRows label="24 hours" u={tp.usage24h} /> : null}
          {tp.usage7d ? <UsageRows label="7 days" u={tp.usage7d} /> : null}
          {tp.concurrency ? (
            <KV label="At once">
              up to {n0(tp.concurrency.limit)}
              {tp.concurrency.max !== null ? ` (maximum ${tp.concurrency.max})` : ''}
            </KV>
          ) : null}
        </Card>
      ) : null}
      </div>
    </>
  )
}

// ── Hosts ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────
function HostCard({ h, now }: { h: GymHost; now: number }) {
  const g = h.gpu
  const w = h.window
  const peakTempC = h.gpuTemp.length > 0 ? Math.max(...h.gpuTemp.map((p) => p[1])) : null
  const peakPowerW = h.gpuPower.length > 0 ? Math.max(...h.gpuPower.map((p) => p[1])) : null
  const vramPct = g && g.vramUsedMib !== null && g.vramTotalMib ? Math.round(share(g.vramUsedMib, g.vramTotalMib)) : null
  const powerPct = g && g.powerW !== null && g.powerLimitW ? Math.round(share(g.powerW, g.powerLimitW)) : null
  const firstDisk = h.disk.find((d) => d.freeGib !== null && d.totalGib) ?? null
  const hasGauges = Boolean(vramPct !== null || powerPct !== null || firstDisk)
  return (
    <Card title={codeWords(h.id)} wide>
      {hasGauges ? (
        <div className="gym-host-gauges">
          {vramPct !== null && g && g.vramUsedMib !== null && g.vramTotalMib ? (
            <div className="gym-gauge">
              <div className="gym-gauge-k">GPU VRAM</div>
              <div className="gym-gauge-v">
                {(g.vramUsedMib / 1024).toFixed(1)} <span>/ {(g.vramTotalMib / 1024).toFixed(1)} GiB</span>
              </div>
              <Meter percent={vramPct} label={`GPU memory ${vramPct}% used`} />
            </div>
          ) : null}
          {g && (g.powerW !== null || g.tempC !== null) ? (
            <div className="gym-gauge">
              <div className="gym-gauge-k">
                GPU power{peakPowerW !== null ? ` · peak ${peakPowerW.toFixed(0)} W` : ''}
              </div>
              <div className="gym-gauge-v">
                {g.powerW !== null ? `${g.powerW.toFixed(0)} W` : '—'}
                <span>
                  {g.powerLimitW !== null ? ` / ${g.powerLimitW.toFixed(0)} W` : ''}
                  {g.tempC !== null ? ` · ${g.tempC.toFixed(0)} °C` : ''}
                </span>
              </div>
              {powerPct !== null ? <Meter percent={powerPct} label={`GPU power ${powerPct}% of limit`} /> : null}
            </div>
          ) : null}
          {firstDisk && firstDisk.freeGib !== null && firstDisk.totalGib ? (
            <div className="gym-gauge">
              <div className="gym-gauge-k">Disk free · {mountWords(firstDisk.mount)}</div>
              <div className="gym-gauge-v">
                {fmtGib(firstDisk.freeGib)} <span>/ {fmtGib(firstDisk.totalGib)}</span>
              </div>
              <Meter percent={share(firstDisk.freeGib, firstDisk.totalGib)} label={`Disk ${mountWords(firstDisk.mount)} ${Math.round(share(firstDisk.freeGib, firstDisk.totalGib))}% free`} />
            </div>
          ) : null}
        </div>
      ) : null}
      <div className="gym-host">
        <div className="gym-host-facts">
          <KV label="Reachable">{h.reachable === true ? <State tone="ok">Yes</State> : h.reachable === false ? <State tone="err">No</State> : NOT}</KV>
          {h.services.map((sv) => {
            const line = serviceLine(sv, dayClock)
            return (
              <KV key={sv.id} label={codeWords(sv.id)}>
                <State tone={line.tone}>{line.text}</State>
              </KV>
            )
          })}
          {w ? (
            <KV label="Gym’s window">
              {w.open ? `Open${w.job && w.job !== 'none' ? `: ${codeWords(w.job).toLowerCase()}` : w.mode && w.mode !== 'none' ? `: ${codeWords(w.mode).toLowerCase()}` : ''}${w.endsAt !== null ? `, until ${dayClock(w.endsAt)}` : ''}` : 'Closed'}
            </KV>
          ) : null}
          {w?.noSwapsFlag ? (
            <KV label="No-swaps flag">
              <State tone="err">Set</State>
            </KV>
          ) : null}
          {h.lastRestoreAt !== null ? (
            <KV label="Last restore">
              {dayClock(h.lastRestoreAt)}
              {h.lastRestoreOk === true ? ', worked' : h.lastRestoreOk === false ? ', failed' : ''}
            </KV>
          ) : null}
          {h.bootAt !== null ? (
            <KV label="Running since">
              {h.bootExplained === false ? <State tone="warn">{`${dayClock(h.bootAt)}, restarted unexpectedly`}</State> : `${day(h.bootAt)} (${fmtAgo(h.bootAt, now)})`}
            </KV>
          ) : null}
          {h.gpuRole ? <KV label="GPU is serving">{codeWords(h.gpuRole)}</KV> : null}
          {h.disk.map((d) =>
            d.freeGib !== null && d.totalGib ? (
              <div key={d.mount}>
                <KV label={`Disk free, ${mountWords(d.mount)}`}>
                  {fmtGib(d.freeGib)} of {fmtGib(d.totalGib)}
                </KV>
                <Meter percent={share(d.freeGib, d.totalGib)} label={`Disk (${mountWords(d.mount)}) ${Math.round(share(d.freeGib, d.totalGib))}% free`} />
              </div>
            ) : null
          )}
          {g ? (
            <>
              <KV label="GPU now">
                {n0(g.tempC, (x) => `${x.toFixed(0)} °C`)}, {n0(g.utilPct, (x) => `${x.toFixed(0)}% busy`)}
              </KV>
              <KV label="GPU power">
                {n0(g.powerW, (x) => `${x.toFixed(0)} W`)}
                {g.powerLimitW !== null ? ` of ${g.powerLimitW.toFixed(0)} W` : ''}
              </KV>
              {g.vramUsedMib !== null && g.vramTotalMib ? (
                <KV label="GPU memory">
                  {(g.vramUsedMib / 1024).toFixed(1)} of {(g.vramTotalMib / 1024).toFixed(1)} GiB
                </KV>
              ) : null}
            </>
          ) : (
            <KV label="GPU">{NOT}</KV>
          )}
          {h.failedUnits !== null ? <KV label="Failed background jobs">{h.failedUnits === 0 ? <State tone="ok">None</State> : <State tone="warn">{h.failedUnits}</State>}</KV> : null}
          {h.watchdog ? (
            <KV label="Watchdog">
              {h.watchdog.lastOk === false ? (
                <State tone="err">{`Failing${h.watchdog.consecutiveFails ? ` (${h.watchdog.consecutiveFails} in a row)` : ''}`}</State>
              ) : h.watchdog.lastOk === true ? (
                `OK${h.watchdog.lastCheck !== null ? `, checked ${fmtAgo(h.watchdog.lastCheck, now)}` : ''}`
              ) : h.watchdog.lastCheck !== null ? (
                `No result, checked ${fmtAgo(h.watchdog.lastCheck, now)}`
              ) : (
                NOT
              )}
            </KV>
          ) : null}
        </div>
        {h.gpuTemp.length > 1 || h.gpuPower.length > 1 ? (
          <div className="gym-host-charts">
            <div className="gym-sub-row">
              <h4 className="gym-sub">GPU temperature, °C, last 24 hours</h4>
              {peakTempC !== null ? <span className="gym-delta-pill is-tone-sang">Peak {peakTempC.toFixed(0)} °C</span> : null}
            </div>
            <LineChart tone="sang" series={h.gpuTemp} label="GPU temperature" fmtX={dayClock} fmtY={(y) => `${y.toFixed(0)} °C`} />
            <div className="gym-sub-row">
              <h4 className="gym-sub">GPU power, W, last 24 hours</h4>
              {peakPowerW !== null ? <span className="gym-delta-pill is-tone-brass">Peak {peakPowerW.toFixed(0)} W</span> : null}
            </div>
            <LineChart tone="brass" series={h.gpuPower} label="GPU power" fmtX={dayClock} fmtY={(y) => `${y.toFixed(0)} W`} />
          </div>
        ) : null}
      </div>
    </Card>
  )
}

// ── where the gym is, and this computer's token for it ──────────────────────────────────────────────────────────────────────
function SettingsForm({ settings, notice, onSaved }: { settings: GymSettings; notice: string | null; onSaved: (notice?: string) => void }) {
  const [address, setAddress] = useState(settings.address)
  const [token, setToken] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => setAddress(settings.address), [settings.address])
  const save = async (): Promise<void> => {
    const b = window.beacon
    if (!b) return
    // A missing field is said by name, and nothing is saved: Save never clears the address (gymFormProblem).
    const missing = gymFormProblem({ address, savedAddress: settings.address })
    if (missing) return setError(missing)
    setBusy(true)
    try {
      const a = await b.gym.setAddress(address)
      if (!a.ok) return setError(a.reason)
      // An empty token field leaves the kept token alone; only something typed replaces it.
      if (token.trim() !== '') {
        const t = await b.gym.setToken(token)
        if (!t.ok) return setError(t.reason)
        setToken('')
        setError(null)
        return onSaved()
      }
      // A kept token belongs to the computer it was given for, so saving an address somewhere else forgets it (main does
      // that, on purpose). It must not vanish without a word: say that it went, and why.
      const now = await b.gym.settings()
      setError(null)
      onSaved(settings.hasToken && !now.hasToken ? GYM_FORM_COPY.tokenForgotten : undefined)
    } finally {
      setBusy(false)
    }
  }
  const forget = async (): Promise<void> => {
    const b = window.beacon
    if (!b) return
    await b.gym.setToken('')
    onSaved()
  }
  /** Stop using this gym: the address goes, and its token with it. The one way the address is cleared. */
  const forgetGym = async (): Promise<void> => {
    const b = window.beacon
    if (!b) return
    const r = await b.gym.setAddress('')
    if (!r.ok) return setError(r.reason)
    setError(null)
    onSaved()
  }
  return (
    <form
      className="gym-address"
      onSubmit={(e) => {
        e.preventDefault()
        void save()
      }}
    >
      {notice ? (
        <p className="gym-address-error" role="status" data-testid="gym-form-notice">
          {notice}
        </p>
      ) : null}
      <label htmlFor="gym-address">Where the gym’s status is</label>
      <input id="gym-address" data-testid="gym-address" value={address} onChange={(e) => setAddress(e.target.value)} placeholder="for example http://name-of-the-computer:18097" spellCheck={false} autoComplete="off" aria-invalid={error !== null && address.trim() === '' ? true : undefined} />
      <label htmlFor="gym-token">This computer’s token for the gym</label>
      <input
        id="gym-token"
        data-testid="gym-token"
        type="password"
        value={token}
        onChange={(e) => setToken(e.target.value)}
        placeholder={settings.hasToken ? 'A token is kept. Paste a new one to replace it.' : 'Paste the token the gym’s computer made for this one'}
        spellCheck={false}
        autoComplete="off"
      />
      <div className="gym-address-row">
        <button type="submit" className="pill" disabled={busy}>
          Save
        </button>
        {settings.hasToken ? (
          <button type="button" className="gym-link" onClick={() => void forget()}>
            Forget the token
          </button>
        ) : null}
        {settings.address !== '' ? (
          <button type="button" className="gym-link" data-testid="gym-forget" onClick={() => void forgetGym()}>
            Forget this gym
          </button>
        ) : null}
      </div>
      <p className="gym-address-note">
        Beacon only reads the gym, and only over Tailscale. The token is kept encrypted on this computer, with a key your keychain holds. It is sent to the gym and nowhere else, and Beacon never shows it
        again.
      </p>
      {error ? (
        <p className="gym-address-error" role="alert">
          {error}
        </p>
      ) : null}
    </form>
  )
}

function problemOf(read: GymRead): string | null {
  switch (read.kind) {
    case 'shown':
      return null
    case 'unset':
      return GYM_READ_COPY.unset
    case 'refused':
      return read.reason
    case 'unreachable':
      return GYM_READ_COPY.unreachable
    case 'no-token':
      return GYM_READ_COPY.noToken
    case 'denied':
      return read.why === 'token' ? GYM_READ_COPY.deniedToken : read.why === 'device' ? GYM_READ_COPY.deniedDevice : GYM_READ_COPY.deniedRate
    case 'unreadable':
      return read.detail
  }
}

export function GymPanel() {
  const [read, setRead] = useState<GymRead | null>(null)
  const [section, setSection] = useState<Section>('now')
  const [settings, setSettings] = useState<GymSettings>({ address: '', hasToken: false })
  const [editing, setEditing] = useState(false)
  const [tick, setTick] = useState(0)
  const [now, setNow] = useState(() => Date.now())
  // The last status that was read. A poll that fails for a passing reason (the gym not answering, asked too often) keeps it on
  // screen under the reason, marked as old by its own age, instead of blanking a dashboard that was right a moment ago.
  const [lastShown, setLastShown] = useState<GymStatus | null>(null)
  /** Something the form has to say after a save (a kept token was forgotten). It outlives the form's own remount. */
  const [formNotice, setFormNotice] = useState<string | null>(null)

  useEffect(() => {
    const b = window.beacon
    if (!b) return
    let alive = true
    const poll = (): void => {
      void b.gym.read().then(
        (r) => {
          if (!alive) return
          setRead(r)
          if (r.kind === 'shown') {
            setLastShown(r.status)
            setFormNotice(null)
          }
          setNow(Date.now())
        },
        () => {
          if (alive) setRead({ kind: 'unreachable' })
        }
      )
    }
    void b.gym.settings().then(
      (v) => alive && setSettings(v),
      () => undefined
    )
    poll()
    const id = setInterval(poll, GYM_POLL_MS)
    return () => {
      alive = false
      clearInterval(id)
    }
  }, [tick])

  const passing = read !== null && (read.kind === 'unreachable' || (read.kind === 'denied' && read.why === 'rate'))
  const status = read?.kind === 'shown' ? read.status : passing ? lastShown : null
  const problem = read ? problemOf(read) : null
  /** Read, and nothing to draw: the connection has to be set up (or fixed) before any section means anything. */
  const noStatus = read !== null && status === null
  const showForm = editing || (read !== null && read.kind !== 'shown' && !(passing && lastShown !== null) && !(read.kind === 'denied' && read.why === 'rate'))

  return (
    <div className="gym" data-testid="gym-panel">
      <div className="gym-head">
        <nav className="gym-tabs" aria-label="Gym sections">
          {SECTIONS.map((t) => (
            // With no status to show, the four sections would all draw the same form: they are switched off, and the line
            // beside them says what to do first, so they do not look like buttons that do nothing.
            <button key={t.id} className={`pill${section === t.id && !noStatus ? ' is-active' : ''}`} aria-current={section === t.id && !noStatus ? 'page' : undefined} disabled={noStatus} onClick={() => setSection(t.id)} data-testid={`gym-tab-${t.id}`}>
              {t.label}
            </button>
          ))}
        </nav>
        <div className="gym-fresh" data-testid="gym-fresh">
          {noStatus ? <span data-testid="gym-setup-hint">{GYM_FORM_COPY.setUpFirst}</span> : null}
          {status && read && (read.kind === 'shown' || passing) ? (
            <>
              {read.kind === 'shown' && read.sample ? <State tone="warn">{GYM_READ_COPY.sample}</State> : null}
              {isStale(status, now) ? <State tone="warn">Old: reported {fmtAgo(status.generatedAt, now)}</State> : <span>Reported {fmtAgo(status.generatedAt, now)}</span>}
              {!(read.kind === 'shown' && read.sample) ? (
                <button className="gym-link" onClick={() => setEditing((v) => !v)}>
                  {editing ? 'Done' : 'Connection…'}
                </button>
              ) : null}
            </>
          ) : null}
        </div>
      </div>
      <div className="gym-body">
        {problem ? (
          <p className="gym-problem" role="status" data-testid="gym-problem">
            {problem}
          </p>
        ) : null}
        {showForm ? (
          <SettingsForm
            settings={settings}
            notice={formNotice}
            onSaved={(notice) => {
              setFormNotice(notice ?? null)
              setEditing(false)
              setLastShown(null)
              setRead(null)
              setTick((n) => n + 1)
            }}
          />
        ) : null}
        {read === null ? <Empty>Reading the gym’s status…</Empty> : null}
        {status ? (
          section === 'now' ? (
            <NowSection s={status} now={now} />
          ) : section === 'rounds' ? (
            <RoundsSection s={status} />
          ) : section === 'data' ? (
            <DataSection s={status} />
          ) : status.hosts.length > 0 ? (
            <div className="gym-grid">
              {status.hosts.map((h) => (
                <HostCard key={h.id} h={h} now={now} />
              ))}
            </div>
          ) : (
            <Empty>The gym hasn’t reported on its computers.</Empty>
          )
        ) : null}
      </div>
    </div>
  )
}
