import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react'
import type { ConnectionStatus } from '@shared/ipc'
import type { ViewId } from '@shared/views'
import { categorize, eventRowTs } from '@shared/gateway-events'
import { nextFrameDelay } from '@shared/armilla-pace'
import { botSessionId, parseBotsRoster, type BotSummaryDTO } from '@shared/bots'
import {
  ARMILLA_FRAME_KEY,
  TAU,
  botOrbitalDNA,
  buildComplications,
  buildHourlyActivity,
  buildZeroPiiColophon,
  cameraScaleForFleet,
  cronIntervalSeconds,
  cronOrbitSpec,
  djb2,
  emptyArmillaSnapshot,
  longitudeOf,
  parseInstrumentFrame,
  type ArmillaBotSatellite,
  type ArmillaCronOrbit,
  type ArmillaPillarSigil,
  type ArmillaSessionNode,
  type ArmillaSnapshot,
  type ArmillaVoicePhase,
  type BotMetalToken,
  type BotOrbitalDNA,
  type InstrumentFrame
} from '@shared/armilla-model'
import { useUiMode } from '../ui-mode-store'

// Armilla v2 — "Living Orrery", after Antonio Santucci's armillary sphere (Florence, 1593).
//
// MOTION IS TELEMETRY — nothing moves unless something is true:
//   Zone 0 (Core)          Orchestrator heat, tool ripples, click-to-talk live Voice ignition
//                          (driven by real mic RMS), NEEDS YOU approval beacon.
//   Zone 1 (Inner Sphere)  Santucci rings (3 watchmaker frames), active Chat sessions,
//                          Memory/Dream equatorial starfield patina, OAra Gym inner tourbillon.
//   Zone 2 (Stand & Dial)  Static Beacon meridian + 24h horizon dial, circadian work-hour arc,
//                          continuous-cadence Cron orbits, comet laps, Pause Everything caliper.
//   Zone 3 (Outer Orbit)   True-3D orbiting Bot mini-Armillas (empty sky when 0 bots; LOD
//                          moonlets bloom on hover/wake; click -> bot:<id>:main), Blackboard sigil.
//   Zone 4 (Outer Bezel)   MCP compass ticks & active Outside-Agent Handoff tether.
//
// Colours come strictly from live Skin Codex CSS tokens via getComputedStyle (lint:tokens-safe).
// Frame cadence is governed by @shared/armilla-pace; prefers-reduced-motion renders a static plate.

const EPSI = (23.5 * Math.PI) / 180
const BASE_YAW = 0.34
const BASE_PITCH = -0.3
const LEAN = 0.42
const VB_W = 900
const VB_H = 860
const CXs = 450
const CYs = 418
const BASE_SCALE = 252
const RH = 1.3
const HOT_MS = 30 * 60 * 1000
const RATE_IDLE = TAU / 180
const RATE_WORK = TAU / 24
const RATE_LINKING = TAU / 300

type P3 = [number, number, number]

interface ThemeColors {
  paper: string
  geo: string
  geoStrong: string
  sang: string
  lapis: string
  online: string
  ink: string
  ink2: string
  ink3: string
  ink4: string
  arc: string
  idle: string
}

function readThemeColors(): ThemeColors {
  const cs = getComputedStyle(document.documentElement)
  const pick = (name: string, fallbackVar: string): string => {
    const v = cs.getPropertyValue(name).trim()
    return v || cs.getPropertyValue(fallbackVar).trim() || 'currentColor'
  }
  return {
    paper: pick('--paper', '--c-bg'),
    geo: pick('--geo', '--ink3'),
    geoStrong: pick('--geo-strong', '--geo'),
    sang: pick('--sang', '--c-arc'),
    lapis: pick('--lapis', '--c-arc'),
    online: pick('--online', '--c-ok'),
    ink: pick('--ink', '--c-text'),
    ink2: pick('--ink2', '--ink'),
    ink3: pick('--ink3', '--ink2'),
    ink4: pick('--ink4', '--ink3'),
    arc: pick('--c-arc', '--sang'),
    idle: pick('--c-idle', '--ink4')
  }
}

function metalColor(token: BotMetalToken, colors: ThemeColors): string {
  switch (token) {
    case 'lapis':
      return colors.lapis
    case 'online':
      return colors.online
    case 'sang':
      return colors.sang
    case 'ink3':
      return colors.ink3
    default:
      return colors.geoStrong
  }
}

const N_RING = 96
const circle = (fn: (u: number) => P3, n = N_RING): P3[] =>
  Array.from({ length: n }, (_, i) => fn((i / n) * TAU))
const rotEps = ([x, y, z]: P3): P3 => [
  x * Math.cos(EPSI) - y * Math.sin(EPSI),
  x * Math.sin(EPSI) + y * Math.cos(EPSI),
  z
]

const EQ_A = circle((u) => [Math.cos(u), 0.03, Math.sin(u)])
const EQ_B = circle((u) => [Math.cos(u), -0.03, Math.sin(u)])
const ECL_A = circle((u) => rotEps([Math.cos(u), 0.03, Math.sin(u)]))
const ECL_B = circle((u) => rotEps([Math.cos(u), -0.03, Math.sin(u)]))
const TROP_N = circle((u) => [Math.cos(EPSI) * Math.cos(u), Math.sin(EPSI), Math.cos(EPSI) * Math.sin(u)], 72)
const TROP_S = circle((u) => [Math.cos(EPSI) * Math.cos(u), -Math.sin(EPSI), Math.cos(EPSI) * Math.sin(u)], 72)
const COL_1 = circle((u) => [Math.cos(u), Math.sin(u), 0], 72)
const COL_2 = circle((u) => [0, Math.sin(u), Math.cos(u)], 72)
const HORIZON = circle((u) => [RH * Math.cos(u), 0, RH * Math.sin(u)], 96)
const MERIDIAN = circle((u) => [0, RH * Math.cos(u), RH * Math.sin(u)], 96)
const GYM_RING = circle((u) => [0.58 * Math.cos(u), 0.12 * Math.sin(u * 2), 0.58 * Math.sin(u)], 64)
const MINI_EQ = circle((u) => [Math.cos(u), 0, Math.sin(u)], 36)
const MINI_COL = circle((u) => [Math.cos(u), Math.sin(u), 0], 36)
const MINI_ECL = circle((u) => rotEps([Math.cos(u), 0, Math.sin(u)]), 36)
const MINI_TILT = circle((u) => [0, Math.sin(u), Math.cos(u)], 36)

const EQ_RUNGS: [P3, P3][] = Array.from({ length: 36 }, (_, i) => {
  const u = (i / 36) * TAU
  return [
    [Math.cos(u), 0.03, Math.sin(u)],
    [Math.cos(u), -0.03, Math.sin(u)]
  ]
})
const ECL_TICKS: [P3, P3][] = Array.from({ length: 12 }, (_, i) => {
  const u = (i / 12) * TAU
  return [
    rotEps([0.94 * Math.cos(u), 0, 0.94 * Math.sin(u)]),
    rotEps([1.06 * Math.cos(u), 0, 1.06 * Math.sin(u)])
  ]
})

const ct_ = Math.cos(LEAN)
const st_ = Math.sin(LEAN)

function skyP(p: P3, A: number): P3 {
  const [x, y, z] = p
  const ca = Math.cos(A)
  const sa = Math.sin(A)
  const xs = x * ca + z * sa
  const zs = -x * sa + z * ca
  return [xs * ct_ - y * st_, xs * st_ + y * ct_, zs]
}

function hourU(h: number): number {
  return (h / 24) * TAU
}

function cronTs(raw: unknown): number {
  if (typeof raw === 'number') return raw > 1e12 ? raw : raw * 1000
  if (typeof raw === 'string') {
    const t = Date.parse(raw)
    return Number.isFinite(t) ? t : 0
  }
  return 0
}

function botSummaryToSatellite(b: BotSummaryDTO): ArmillaBotSatellite {
  return {
    id: b.id,
    name: b.name || b.id,
    group: b.group,
    exposure: b.exposure,
    enabled: b.enabled,
    paused: b.paused,
    spendUsed: b.spent_today_usd,
    spendCap: b.limits.spend_daily_usd,
    tenureDays: 30
  }
}

interface HitTarget {
  kind: 'core' | 'bot' | 'cron' | 'session' | 'pillar' | 'handoff'
  id: string
  label: string
  sublabel: string
  x: number
  y: number
  r: number
}

export interface ArmillaProps {
  /** Number of pending approvals waiting on the owner. */
  pendingApprovals?: number
  /** Live hands-free voice phase from MainView. */
  voicePhase?: ArmillaVoicePhase
  /** Live microphone RMS (0..1) from MainView hands-free audio capture. */
  micLevel?: number
  /** Click the center core to toggle live Voice (or jump to Voice settings when unconfigured). */
  onVoiceToggle?: () => void
  /** Jump to approvals when NEEDS YOU beacon is clicked. */
  onOpenApprovals?: () => void
  /** Open a specific conversation or bot chat (`bot:<id>:main`). */
  onOpenSession?: (sessionId: string) => void
  /** Navigate to a specific Beacon view (`bots`, `routines`, `blackboard`, `handoffs`, etc.). */
  onOpenView?: (v: ViewId) => void
}

const barRowStyle: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: 8,
  flexWrap: 'wrap',
  width: '100%',
  marginTop: 2
}

const whisperStyle: CSSProperties = {
  minHeight: 18,
  fontFamily: 'var(--font-mono)',
  fontSize: 'var(--fs-0)',
  color: 'var(--ink3)',
  textAlign: 'center',
  letterSpacing: '0.04em'
}

export function Armilla({
  pendingApprovals = 0,
  voicePhase = 'off',
  micLevel = 0,
  onVoiceToggle,
  onOpenApprovals,
  onOpenSession,
  onOpenView
}: ArmillaProps = {}) {
  const uiMode = useUiMode()
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const snapshotRef = useRef<ArmillaSnapshot>(emptyArmillaSnapshot())
  const colorsRef = useRef<ThemeColors | null>(null)
  const hitTargetsRef = useRef<HitTarget[]>([])
  const hoveredRef = useRef<HitTarget | null>(null)
  const dragRef = useRef<{ active: boolean; sx: number; sy: number; syaw: number; spitch: number; dist: number }>({
    active: false,
    sx: 0,
    sy: 0,
    syaw: BASE_YAW,
    spitch: BASE_PITCH,
    dist: 0
  })
  const poseRef = useRef<{ yaw: number; pitch: number }>({ yaw: BASE_YAW, pitch: BASE_PITCH })
  const replayRef = useRef<{ active: boolean; t0: number; progress: number }>({
    active: false,
    t0: 0,
    progress: 1
  })
  const frameRef = useRef<InstrumentFrame>('santucci')
  const propsRef = useRef({
    pendingApprovals,
    voicePhase,
    micLevel,
    everydayMode: uiMode === 'everyday',
    onVoiceToggle,
    onOpenApprovals,
    onOpenSession,
    onOpenView
  })
  propsRef.current = {
    pendingApprovals,
    voicePhase,
    micLevel,
    everydayMode: uiMode === 'everyday',
    onVoiceToggle,
    onOpenApprovals,
    onOpenSession,
    onOpenView
  }

  const [frame, setFrame] = useState<InstrumentFrame>(() => {
    try {
      return parseInstrumentFrame(localStorage.getItem(ARMILLA_FRAME_KEY))
    } catch {
      return 'santucci'
    }
  })
  const [whisper, setWhisper] = useState('')
  const [complicationsOpen, setComplicationsOpen] = useState(false)
  const [replaying, setReplaying] = useState(false)
  const [exportNotice, setExportNotice] = useState('')
  const [snapshotUi, setSnapshotUi] = useState<ArmillaSnapshot>(emptyArmillaSnapshot)

  frameRef.current = frame
  snapshotRef.current.everydayMode = uiMode === 'everyday'
  snapshotRef.current.core.pendingApprovals = pendingApprovals
  snapshotRef.current.core.voicePhase = voicePhase
  snapshotRef.current.core.micRms = micLevel

  const cycleFrame = useCallback(() => {
    const order: InstrumentFrame[] = ['santucci', 'keplerian', 'astrolabe']
    const next = order[(order.indexOf(frameRef.current) + 1) % order.length]
    frameRef.current = next
    setFrame(next)
    try {
      localStorage.setItem(ARMILLA_FRAME_KEY, next)
    } catch {
      // storage unavailable
    }
  }, [])

  const startReplay = useCallback(() => {
    replayRef.current = { active: true, t0: performance.now(), progress: 0 }
    setReplaying(true)
  }, [])

  const exportZeroPiiPlate = useCallback(() => {
    const srcCanvas = canvasRef.current
    if (!srcCanvas) return
    const W = 1200
    const H = 1260
    const out = document.createElement('canvas')
    out.width = W
    out.height = H
    const ctx = out.getContext('2d')
    if (!ctx) return
    const colors = colorsRef.current ?? readThemeColors()
    ctx.fillStyle = colors.paper
    ctx.fillRect(0, 0, W, H)

    // Subtle engraved border
    ctx.strokeStyle = colors.geo
    ctx.globalAlpha = 0.25
    ctx.lineWidth = 1.5
    ctx.strokeRect(28, 28, W - 56, H - 56)
    ctx.globalAlpha = 1

    // Header
    ctx.fillStyle = colors.ink3
    ctx.font = '600 18px "IBM Plex Mono", ui-monospace, monospace'
    ctx.textAlign = 'center'
    ctx.fillText('OARA BEACON · LIVING ORRERY', W / 2, 74)

    // Draw live Armilla canvas centered (contains geometry only — no names/paths)
    const padX = 90
    const drawW = W - padX * 2
    const drawH = drawW * (VB_H / VB_W)
    ctx.drawImage(srcCanvas, padX, 112, drawW, drawH)

    // Zero-PII colophon footer — strictly aggregate counts only
    const colophon = buildZeroPiiColophon(snapshotRef.current)
    ctx.fillStyle = colors.ink3
    ctx.font = '500 15px "IBM Plex Mono", ui-monospace, monospace'
    ctx.fillText(colophon, W / 2, H - 56)

    const dataUrl = out.toDataURL('image/png')
    const link = document.createElement('a')
    link.download = 'armilla-observatory-plate.png'
    link.href = dataUrl
    link.click()
    setExportNotice('Zero-PII plate saved')
    setTimeout(() => setExportNotice(''), 2500)
  }, [])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    colorsRef.current = readThemeColors()
    const themeObs = new MutationObserver(() => {
      colorsRef.current = readThemeColors()
      if (reduced) draw(performance.now())
    })
    themeObs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-font'] })

    // ── sim state (refs only — zero React re-renders per frame) ──
    let A = 0.6
    let omega = RATE_IDLE
    let heat = 0
    let link: ConnectionStatus['state'] = 'idle'
    let limited = false
    let ripples: { t0: number; kind: 'tool' | 'voice' }[] = []
    let comet: { t0: number; u0: number } | null = null
    let dialHours: number[] = []
    let lastT: number | null = null
    let raf = 0
    let pace: ReturnType<typeof setTimeout> | undefined
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches

    const bump = (x: number): void => {
      heat = Math.min(1, heat + x)
    }
    const ripple = (kind: 'tool' | 'voice' = 'tool'): void => {
      if (reduced || ripples.length > 6) return
      ripples.push({ t0: performance.now(), kind })
    }
    const hourOf = (ts: number): number => {
      const d = new Date(ts)
      return d.getHours() + d.getMinutes() / 60
    }

    const syncSnapshotUi = (): void => {
      setSnapshotUi({
        ...snapshotRef.current,
        core: { ...snapshotRef.current.core },
        handoffs: { ...snapshotRef.current.handoffs },
        growth: { ...snapshotRef.current.growth }
      })
      if (reduced) draw(performance.now())
    }

    const loadOwnerTelemetry = (): void => {
      const bb = window.beacon
      // Owner-only security boundary: scoped/limited devices NEVER request owner routes.
      if (!bb || limited) {
        snapshotRef.current.bots = []
        snapshotRef.current.crons = []
        snapshotRef.current.pillars = []
        snapshotRef.current.integrations = []
        snapshotRef.current.handoffs = { active: false, count: 0 }
        snapshotRef.current.growth.dreamCount = 0
        syncSnapshotUi()
        return
      }

      // 1. Crons (/api/cron)
      void bb.daemon
        .get('/api/cron')
        .then((d) => {
          const raw = Array.isArray(d) ? d : ((d as { jobs?: unknown[] } | null)?.jobs ?? [])
          const crons: ArmillaCronOrbit[] = (raw as { name?: string; id?: string; schedule?: string; next_run?: unknown; enabled?: boolean }[])
            .filter((j) => j.enabled !== false)
            .map((j, idx) => {
              const schedule = typeof j.schedule === 'string' ? j.schedule : ''
              const name = String(j.name ?? j.id ?? `loop-${idx + 1}`)
              return {
                id: String(j.id ?? name),
                name,
                schedule,
                intervalSec: cronIntervalSeconds(schedule),
                nextRunMs: cronTs(j.next_run)
              }
            })
          snapshotRef.current.crons = crons
          syncSnapshotUi()
        })
        .catch(() => {
          snapshotRef.current.crons = []
        })

      // 2. Declarative Bots (/api/bots — 404-safe on pre-0.10.0 daemons)
      void bb.daemon
        .get('/api/bots')
        .then((d) => {
          const roster = parseBotsRoster(d)
          snapshotRef.current.bots = roster.bots.map(botSummaryToSatellite)
          snapshotRef.current.paused = Boolean(roster.paused)
          syncSnapshotUi()
        })
        .catch(() => {
          snapshotRef.current.bots = []
        })

      // 3. OAra Blackboard Pillars (/api/blackboard/pillars — 403/404-safe)
      void bb.daemon
        .get('/api/blackboard/pillars')
        .then((d) => {
          const obj = (d && typeof d === 'object' ? d : {}) as {
            managed?: { running?: boolean; pillar_name?: string; paused?: boolean }
            pillars?: { id?: string; name?: string }[]
          }
          const pillars: ArmillaPillarSigil[] = []
          if (obj.managed?.running) {
            pillars.push({
              id: 'blackboard-managed',
              name: obj.managed.pillar_name || 'OAra Blackboard',
              healthy: !obj.managed.paused,
              running: true
            })
          } else if (Array.isArray(obj.pillars) && obj.pillars.length > 0) {
            obj.pillars.forEach((p, i) => {
              pillars.push({
                id: String(p.id ?? `pillar-${i}`),
                name: String(p.name ?? 'OAra Blackboard'),
                healthy: true,
                running: false
              })
            })
          }
          snapshotRef.current.pillars = pillars
          syncSnapshotUi()
        })
        .catch(() => {
          snapshotRef.current.pillars = []
        })

      // 4. Active Outside-Agent Handoffs (/api/handoffs — 404-safe)
      void bb.daemon
        .get('/api/handoffs')
        .then((d) => {
          const obj = (d && typeof d === 'object' ? d : {}) as { handoffs?: { status?: string }[] }
          const active = (obj.handoffs ?? []).filter((h) => h.status === 'running' || h.status === 'preview')
          snapshotRef.current.handoffs = { active: active.length > 0, count: active.length }
          syncSnapshotUi()
        })
        .catch(() => {
          snapshotRef.current.handoffs = { active: false, count: 0 }
        })

      // 5. MCP integrations (/api/mcp/servers) + Sentinel/Status patina
      void bb.daemon
        .get('/api/mcp/servers')
        .then((d) => {
          const raw = Array.isArray(d) ? d : ((d as { servers?: unknown[] } | null)?.servers ?? [])
          snapshotRef.current.integrations = (raw as { name?: string; id?: string }[]).map((s, idx) => ({
            id: String(s.id ?? s.name ?? `mcp-${idx}`),
            name: String(s.name ?? s.id ?? `MCP ${idx + 1}`),
            kind: 'mcp'
          }))
          syncSnapshotUi()
        })
        .catch(() => undefined)

      void bb.daemon
        .get('/api/sentinel')
        .then((d) => {
          const obj = (d && typeof d === 'object' ? d : {}) as { dreams?: number; dream_count?: number }
          const dreams = Number(obj.dream_count ?? obj.dreams ?? 0)
          if (Number.isFinite(dreams) && dreams >= 0) {
            snapshotRef.current.growth.dreamCount = dreams
            syncSnapshotUi()
          }
        })
        .catch(() => undefined)
    }

    const draw = (now: number): void => {
      const dpr = Math.min(2, window.devicePixelRatio || 1)
      const rect = canvas.getBoundingClientRect()
      const cssW = Math.max(260, rect.width || 420)
      const cssH = cssW * (VB_H / VB_W)
      const targetW = Math.round(cssW * dpr)
      const targetH = Math.round(cssH * dpr)
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW
        canvas.height = targetH
      }

      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      ctx.scale((canvas.width / VB_W), (canvas.height / VB_H))

      const colors = colorsRef.current ?? readThemeColors()
      const snap = snapshotRef.current
      const liveProps = propsRef.current
      const down = link === 'failed' || link === 'idle'
      const skyDim = down ? 0.36 : 1.0

      // Growth replay progress (1.0 at rest; 0 -> 1 over 5s when user clicks Replay)
      let growthT = 1
      if (replayRef.current.active) {
        growthT = Math.min(1, (now - replayRef.current.t0) / 5000)
        replayRef.current.progress = growthT
        if (growthT >= 1) {
          replayRef.current.active = false
          setReplaying(false)
        }
      }

      // Dynamic camera scale + watchmaker frame adjustments
      const fMode = frameRef.current
      const frameScaleMul = fMode === 'keplerian' ? 0.94 : fMode === 'astrolabe' ? 1.02 : 1.0
      const fleetScale = cameraScaleForFleet(
        Math.round(snap.bots.length * growthT),
        Math.round(snap.crons.length * growthT)
      )
      const S = BASE_SCALE * fleetScale * frameScaleMul
      const yaw = poseRef.current.yaw
      const pitch = fMode === 'astrolabe' ? poseRef.current.pitch * 0.55 - 0.14 : poseRef.current.pitch
      const cy_ = Math.cos(yaw)
      const sy_ = Math.sin(yaw)
      const cp_ = Math.cos(pitch)
      const sp_ = Math.sin(pitch)

      const proj = (x: number, y: number, z: number): P3 => {
        const x1 = x * cy_ + z * sy_
        const z1 = -x * sy_ + z * cy_
        const y2 = y * cp_ - z1 * sp_
        const z2 = y * sp_ + z1 * cp_
        return [CXs + S * x1, CYs - S * y2, z2]
      }

      const strokeRing = (pts: P3[], color: string, width: number, frontAlpha: number, backAlpha: number): void => {
        if (pts.length === 0) return
        ctx.lineCap = 'round'
        ctx.lineJoin = 'round'
        ctx.strokeStyle = color
        ctx.lineWidth = width
        for (const frontPass of [false, true]) {
          ctx.globalAlpha = frontPass ? frontAlpha : backAlpha
          ctx.beginPath()
          let drawing = false
          for (let i = 0; i <= pts.length; i++) {
            const p = pts[i % pts.length]
            const isFront = p[2] >= 0
            if (isFront === frontPass) {
              if (!drawing) {
                ctx.moveTo(p[0], p[1])
                drawing = true
              } else {
                ctx.lineTo(p[0], p[1])
              }
            } else {
              drawing = false
            }
          }
          ctx.stroke()
        }
        ctx.globalAlpha = 1
      }

      const hits: HitTarget[] = []

      // ── ZONE 4 (Back): MCP Compass Bezel (hidden in Everyday mode & limited devices) ──
      if (!snap.limited && !liveProps.everydayMode && snap.integrations.length > 0 && growthT > 0.72) {
        const bezelR = RH + 0.12
        const bezelPts = circle((u) => [bezelR * Math.cos(u), 0, bezelR * Math.sin(u)], 72).map((p) => proj(...p))
        strokeRing(bezelPts, colors.geo, 0.75, 0.28, 0.1)
        const count = Math.min(24, snap.integrations.length)
        ctx.strokeStyle = colors.geoStrong
        ctx.lineWidth = 1.4
        for (let i = 0; i < count; i++) {
          const u = (i / count) * TAU
          const a = proj((bezelR - 0.025) * Math.cos(u), 0, (bezelR - 0.025) * Math.sin(u))
          const b = proj((bezelR + 0.03) * Math.cos(u), 0, (bezelR + 0.03) * Math.sin(u))
          ctx.globalAlpha = a[2] >= 0 ? 0.65 : 0.22
          ctx.beginPath()
          ctx.moveTo(a[0], a[1])
          ctx.lineTo(b[0], b[1])
          ctx.stroke()
        }
        ctx.globalAlpha = 1
      }

      // ── ZONE 2 (Back half): Stand Meridian & 24h Horizon Dial ──
      const horPts = HORIZON.map((p) => proj(...p))
      const merPts = MERIDIAN.map((p) => proj(...p))
      strokeRing(horPts, colors.geo, 1.35, 0.0, 0.28)
      strokeRing(merPts, colors.geo, 1.15, 0.0, 0.24)

      // Circadian 24h patina arc (real local working hours etched onto the horizon dial)
      if (growthT > 0.2) {
        const activity = snap.growth.hourlyActivity
        ctx.strokeStyle = colors.geoStrong
        for (let h = 0; h < 24; h++) {
          const weight = activity[h] ?? 0
          if (weight <= 0.05) continue
          const u1 = hourU(h)
          const u2 = hourU(h + 0.85)
          const p1 = proj((RH + 0.04) * Math.cos(u1), 0, (RH + 0.04) * Math.sin(u1))
          const p2 = proj((RH + 0.04) * Math.cos(u2), 0, (RH + 0.04) * Math.sin(u2))
          ctx.globalAlpha = (p1[2] >= 0 ? 0.55 : 0.18) * weight * Math.min(1, (growthT - 0.2) * 2.5)
          ctx.lineWidth = 1.6 + weight * 2.2
          ctx.beginPath()
          ctx.moveTo(p1[0], p1[1])
          ctx.lineTo(p2[0], p2[1])
          ctx.stroke()
        }
        ctx.globalAlpha = 1
      }

      // ── ZONE 1: Spinning Santucci Celestial Sphere ──
      strokeRing(EQ_A.map((p) => proj(...skyP(p, A))), colors.geo, 1.1, 0.72 * skyDim, 0.2 * skyDim)
      strokeRing(EQ_B.map((p) => proj(...skyP(p, A))), colors.geo, 1.1, 0.72 * skyDim, 0.2 * skyDim)
      strokeRing(ECL_A.map((p) => proj(...skyP(p, A))), colors.geoStrong, 1.35, 0.85 * skyDim, 0.26 * skyDim)
      strokeRing(ECL_B.map((p) => proj(...skyP(p, A))), colors.geoStrong, 1.35, 0.85 * skyDim, 0.26 * skyDim)
      strokeRing(TROP_N.map((p) => proj(...skyP(p, A))), colors.geo, 0.75, 0.38 * skyDim, 0.12 * skyDim)
      strokeRing(TROP_S.map((p) => proj(...skyP(p, A))), colors.geo, 0.75, 0.38 * skyDim, 0.12 * skyDim)
      if (fMode !== 'astrolabe') {
        strokeRing(COL_1.map((p) => proj(...skyP(p, A))), colors.geo, 0.95, 0.56 * skyDim, 0.16 * skyDim)
        strokeRing(COL_2.map((p) => proj(...skyP(p, A))), colors.geo, 0.95, 0.56 * skyDim, 0.16 * skyDim)
      }

      // Equator rungs & Ecliptic zodiacal ticks
      ctx.strokeStyle = colors.geo
      ctx.lineWidth = 0.7
      for (const [a, c] of EQ_RUNGS) {
        const P = proj(...skyP(a, A))
        const Q = proj(...skyP(c, A))
        ctx.globalAlpha = ((P[2] + Q[2]) / 2 >= 0 ? 0.38 : 0.12) * skyDim
        ctx.beginPath()
        ctx.moveTo(P[0], P[1])
        ctx.lineTo(Q[0], Q[1])
        ctx.stroke()
      }
      ctx.strokeStyle = colors.geoStrong
      ctx.lineWidth = 1.0
      for (const [a, c] of ECL_TICKS) {
        const P = proj(...skyP(a, A))
        const Q = proj(...skyP(c, A))
        ctx.globalAlpha = ((P[2] + Q[2]) / 2 >= 0 ? 0.78 : 0.22) * skyDim
        ctx.beginPath()
        ctx.moveTo(P[0], P[1])
        ctx.lineTo(Q[0], Q[1])
        ctx.stroke()
      }

      // Celestial axis + finials
      const axTop = proj(...skyP([0, 1.24, 0], A))
      const axBot = proj(...skyP([0, -1.24, 0], A))
      ctx.strokeStyle = colors.geoStrong
      ctx.lineWidth = 1.15
      ctx.globalAlpha = 0.72 * skyDim
      ctx.beginPath()
      ctx.moveTo(axTop[0], axTop[1])
      ctx.lineTo(axBot[0], axBot[1])
      ctx.stroke()
      for (const fin of [axTop, axBot]) {
        ctx.beginPath()
        ctx.arc(fin[0], fin[1], 4.5, 0, TAU)
        ctx.stroke()
      }
      ctx.globalAlpha = 1

      // Memory / Sentinel Dreams equatorial starfield patina
      const starTotal = Math.min(28, Math.floor((snap.growth.dreamCount / 4 + snap.growth.memoryCount) * growthT))
      if (starTotal > 0 && growthT > 0.35) {
        ctx.fillStyle = colors.geoStrong
        for (let i = 0; i < starTotal; i++) {
          const u = ((djb2(`star-${i}`) % 3600) / 3600) * TAU
          const lat = (((djb2(`lat-${i}`) % 1000) / 1000) - 0.5) * 0.34
          const r = 0.72 + ((i % 5) * 0.05)
          const P = proj(...skyP([r * Math.cos(u), lat, r * Math.sin(u)], A * 0.65))
          ctx.globalAlpha = (P[2] >= 0 ? 0.55 : 0.16) * skyDim
          ctx.beginPath()
          ctx.arc(P[0], P[1], i % 4 === 0 ? 1.8 : 1.15, 0, TAU)
          ctx.fill()
        }
        ctx.globalAlpha = 1
      }

      // OAra Gym inner tourbillon ring when trained
      if (snap.growth.gymTrained && growthT > 0.6) {
        const gymPts = GYM_RING.map((p) => proj(...skyP(p, -A * 1.4)))
        strokeRing(gymPts, colors.lapis, 1.0, 0.62 * skyDim, 0.2 * skyDim)
      }

      // Active Chat Session nodes on ecliptic
      for (const s of snap.sessions.slice(0, 8)) {
        const L = longitudeOf(s.id)
        const P = proj(...skyP(rotEps([Math.cos(L), 0, Math.sin(L)]), A))
        const nodeColor = s.hot ? colors.arc : colors.lapis
        const front = P[2] >= 0
        ctx.fillStyle = nodeColor
        ctx.strokeStyle = nodeColor
        ctx.globalAlpha = (front ? 0.26 : 0.1) * skyDim
        ctx.beginPath()
        ctx.arc(P[0], P[1], s.hot ? 9.5 : 7, 0, TAU)
        ctx.fill()
        ctx.globalAlpha = (front ? 0.92 : 0.38) * skyDim
        ctx.beginPath()
        ctx.arc(P[0], P[1], s.hot ? 4.2 : 3.2, 0, TAU)
        ctx.fill()
        if (front) {
          hits.push({
            kind: 'session',
            id: s.id,
            label: s.title || s.id,
            sublabel: s.hot ? 'active session · click to open' : 'recent session · click to open',
            x: P[0],
            y: P[1],
            r: 14
          })
        }
      }
      ctx.globalAlpha = 1

      // ── ZONE 0: Center Core (Orchestrator + Live Voice Ignition + NEEDS YOU Beacon) ──
      const voiceActive = liveProps.voicePhase !== 'off'
      const rms = voiceActive ? Math.max(0.08, Math.min(1, liveProps.micLevel)) : 0
      const coreColor = down ? colors.idle : voiceActive ? colors.sang : colors.arc
      const breath = Math.sin(now / (voiceActive ? 260 : 1200 - heat * 700))

      // Ripples (tool calls & voice harmonic waves)
      ripples = ripples.filter((rp) => {
        const k = (now - rp.t0) / (rp.kind === 'voice' ? 1100 : 1600)
        if (k >= 1) return false
        const rr = 14 + k * (rp.kind === 'voice' ? 190 : 220)
        ctx.strokeStyle = rp.kind === 'voice' ? colors.sang : colors.arc
        ctx.lineWidth = rp.kind === 'voice' ? 1.8 : 1.15
        ctx.globalAlpha = (1 - k) * (rp.kind === 'voice' ? 0.55 : 0.42)
        ctx.beginPath()
        ctx.arc(CXs, CYs, rr, 0, TAU)
        ctx.stroke()
        return true
      })

      // Live voice acoustic harmonic rings when listening/speaking
      if (voiceActive) {
        ctx.strokeStyle = colors.sang
        for (let i = 0; i < 3; i++) {
          const wave = ((now / 900 + i / 3) % 1)
          const rr = 22 + wave * (58 + rms * 90)
          ctx.lineWidth = 1.6 - i * 0.35
          ctx.globalAlpha = (1 - wave) * (0.28 + rms * 0.45)
          ctx.beginPath()
          ctx.arc(CXs, CYs, rr, 0, TAU)
          ctx.stroke()
        }
      }

      // Core halos
      ctx.strokeStyle = coreColor
      ctx.lineWidth = voiceActive ? 1.7 : 1.2
      ctx.globalAlpha = voiceActive ? 0.48 + rms * 0.3 : 0.2 + heat * 0.14
      ctx.beginPath()
      ctx.arc(CXs, CYs, 28 + heat * 12 + rms * 18 + breath * 2.5, 0, TAU)
      ctx.stroke()

      ctx.globalAlpha = voiceActive ? 0.78 : 0.5 + heat * 0.25
      ctx.beginPath()
      ctx.arc(CXs, CYs, 17 + heat * 6 + rms * 10 + breath * 1.4, 0, TAU)
      ctx.stroke()

      // Sanguine core jewel
      ctx.fillStyle = coreColor
      ctx.globalAlpha = 1
      ctx.beginPath()
      ctx.arc(CXs, CYs, 9.5 + heat * 3 + rms * 4.5 + breath * 0.7, 0, TAU)
      ctx.fill()

      // Approval beacon ring when NEEDS YOU > 0
      if (liveProps.pendingApprovals > 0) {
        ctx.strokeStyle = colors.lapis
        ctx.lineWidth = 2.0
        ctx.globalAlpha = 0.72 + 0.25 * Math.sin(now / 360)
        ctx.setLineDash([5, 4])
        ctx.beginPath()
        ctx.arc(CXs, CYs, 36, 0, TAU)
        ctx.stroke()
        ctx.setLineDash([])
        ctx.globalAlpha = 1
      }

      hits.push({
        kind: 'core',
        id: 'core',
        label:
          liveProps.pendingApprovals > 0
            ? `${liveProps.pendingApprovals} approval${liveProps.pendingApprovals === 1 ? '' : 's'} waiting`
            : voiceActive
              ? `Voice ${liveProps.voicePhase} · click to stop`
              : 'Orchestrator Core',
        sublabel:
          liveProps.pendingApprovals > 0
            ? 'click to review NEEDS YOU'
            : voiceActive
              ? 'listening live'
              : 'click to toggle Voice',
        x: CXs,
        y: CYs,
        r: 36
      })

      // Orchestrator inscription
      ctx.fillStyle = colors.ink3
      ctx.globalAlpha = 0.72
      ctx.font = '500 13px "IBM Plex Mono", ui-monospace, monospace'
      ctx.textAlign = 'center'
      ctx.fillText(
        snap.paused
          ? 'PAUSED'
          : voiceActive
            ? `VOICE · ${liveProps.voicePhase.toUpperCase()}`
            : 'ORCHESTRATOR',
        CXs,
        CYs + 76
      )
      ctx.globalAlpha = 1

      // ── ZONE 2 (Front half): Stand Horizon & Meridian + Ticks + Continuous-Cadence Crons ──
      strokeRing(horPts, colors.geo, 1.5, 0.82, 0.0)
      strokeRing(merPts, colors.geo, 1.3, 0.74, 0.0)

      // 48 engraved degree ticks around stand horizon
      ctx.strokeStyle = colors.geo
      for (let i = 0; i < 48; i++) {
        const u = (i / 48) * TAU
        const len = i % 4 === 0 ? 0.055 : 0.028
        const a = proj(RH * Math.cos(u), 0, RH * Math.sin(u))
        const b = proj((RH + len) * Math.cos(u), 0, (RH + len) * Math.sin(u))
        ctx.globalAlpha = (a[2] + b[2]) / 2 >= 0 ? 0.72 : 0.25
        ctx.lineWidth = i % 4 === 0 ? 1.3 : 0.8
        ctx.beginPath()
        ctx.moveTo(a[0], a[1])
        ctx.lineTo(b[0], b[1])
        ctx.stroke()
      }

      // 24h signal marks
      ctx.strokeStyle = colors.arc
      ctx.lineWidth = 1.6
      for (const h of dialHours) {
        const u = hourU(h)
        const a = proj(RH * 0.98 * Math.cos(u), 0, RH * 0.98 * Math.sin(u))
        const b = proj(RH * 1.025 * Math.cos(u), 0, RH * 1.025 * Math.sin(u))
        ctx.globalAlpha = (a[2] + b[2]) / 2 >= 0 ? 0.82 : 0.3
        ctx.beginPath()
        ctx.moveTo(a[0], a[1])
        ctx.lineTo(b[0], b[1])
        ctx.stroke()
      }

      // Current-hour hairline pointer
      const curU = hourU(hourOf(Date.now()))
      const curA = proj((RH - 0.06) * Math.cos(curU), 0, (RH - 0.06) * Math.sin(curU))
      const curB = proj((RH + 0.065) * Math.cos(curU), 0, (RH + 0.065) * Math.sin(curU))
      ctx.strokeStyle = colors.ink
      ctx.lineWidth = 1.8
      ctx.globalAlpha = curA[2] >= 0 ? 0.85 : 0.35
      ctx.beginPath()
      ctx.moveTo(curA[0], curA[1])
      ctx.lineTo(curB[0], curB[1])
      ctx.stroke()
      ctx.globalAlpha = 1

      // Continuous-cadence Cron diamonds (speed & radius mapped logarithmically from intervalSec)
      const visibleCrons = !snap.limited && growthT > 0.25 ? snap.crons : []
      const tSec = now / 1000
      for (const cron of visibleCrons) {
        const spec = cronOrbitSpec(cron.intervalSec)
        const phase = (longitudeOf(cron.id) + (down || snap.paused ? 0 : tSec * spec.angularSpeed)) % TAU
        const P = proj(spec.radius * Math.cos(phase), 0, spec.radius * Math.sin(phase))
        const front = P[2] >= 0
        ctx.save()
        ctx.translate(P[0], P[1])
        ctx.rotate(Math.PI / 4)
        ctx.fillStyle = colors.geoStrong
        ctx.strokeStyle = colors.ink
        ctx.globalAlpha = (front ? 0.92 : 0.36) * skyDim
        ctx.lineWidth = 1
        ctx.fillRect(-4.5, -4.5, 9, 9)
        ctx.strokeRect(-4.5, -4.5, 9, 9)
        ctx.restore()
        if (front) {
          hits.push({
            kind: 'cron',
            id: cron.id,
            label: cron.name,
            sublabel: `${spec.cadenceLabel} · click for Routines`,
            x: P[0],
            y: P[1],
            r: 13
          })
        }
      }
      ctx.globalAlpha = 1

      // Signal comet lap on the horizon dial
      if (comet) {
        const k = (now - comet.t0) / 2400
        if (k >= 1) {
          comet = null
        } else {
          const u = comet.u0 + k * TAU
          ctx.fillStyle = colors.arc
          for (let j = 0; j < 14; j++) {
            const uu = u - j * 0.035
            const P = proj(RH * Math.cos(uu), 0, RH * Math.sin(uu))
            const r = Math.max(0.7, 4.5 - j * 0.3)
            ctx.globalAlpha = (P[2] >= 0 ? 1 : 0.42) * (1 - j / 15)
            ctx.beginPath()
            ctx.arc(P[0], P[1], r, 0, TAU)
            ctx.fill()
          }
          ctx.globalAlpha = 1
        }
      }

      // Pause Everything mechanical brass caliper lock
      if (snap.paused) {
        ctx.strokeStyle = colors.sang
        ctx.lineWidth = 2.2
        ctx.globalAlpha = 0.85
        for (const side of [-1, 1]) {
          const pA = proj(side * (RH - 0.08), 0.14, 0)
          const pB = proj(side * (RH + 0.09), 0, 0)
          const pC = proj(side * (RH - 0.08), -0.14, 0)
          ctx.beginPath()
          ctx.moveTo(pA[0], pA[1])
          ctx.lineTo(pB[0], pB[1])
          ctx.lineTo(pC[0], pC[1])
          ctx.stroke()
        }
        ctx.globalAlpha = 1
      }

      // ── ZONE 3: True-3D Orbiting Bot Mini-Armillas (empty sky when 0 bots!) ──
      const visibleBots = !snap.limited && growthT > 0.45 ? snap.bots : []
      const botRenderList: { bot: ArmillaBotSatellite; dna: BotOrbitalDNA; center: P3; hovered: boolean }[] = []
      visibleBots.forEach((bot, idx) => {
        const dna = botOrbitalDNA(bot, idx, visibleBots.length)
        const theta = dna.phase0 + (down || snap.paused ? 0 : tSec * dna.angularSpeed)
        const lx = dna.orbitRadius * Math.cos(theta)
        const lz = dna.orbitRadius * Math.sin(theta)
        // Inclined orbital plane
        const iy = lz * Math.sin(dna.inclination)
        const iz = lz * Math.cos(dna.inclination)
        const ca = Math.cos(dna.ascendingNode)
        const sa = Math.sin(dna.ascendingNode)
        const wx = lx * ca - iz * sa
        const wz = lx * sa + iz * ca
        const center = proj(wx, iy, wz)
        const hovered = hoveredRef.current?.kind === 'bot' && hoveredRef.current.id === bot.id
        botRenderList.push({ bot, dna, center, hovered })
      })

      // Draw bots back-to-front by projected depth
      botRenderList.sort((a, b) => a.center[2] - b.center[2])
      for (const item of botRenderList) {
        const { bot, dna, center, hovered } = item
        const [bx, by, bz] = center
        const front = bz >= -0.2
        const color = metalColor(dna.metalToken, colors)
        const bloom = dna.lod === 'full' || hovered || bot.running
        const rad = S * (bloom ? (hovered ? dna.miniScale * 1.18 : dna.miniScale) : dna.miniScale * 0.72)

        // Sighting chord back to Mother Core on hover
        if (hovered) {
          ctx.strokeStyle = color
          ctx.lineWidth = 1.1
          ctx.globalAlpha = 0.52
          ctx.setLineDash([4, 4])
          ctx.beginPath()
          ctx.moveTo(CXs, CYs)
          ctx.lineTo(bx, by)
          ctx.stroke()
          ctx.setLineDash([])
        }

        const miniSpin = A * 2.1 + dna.phase0
        const miniProj = (p: P3): P3 => {
          const sp = skyP(p, miniSpin)
          const x1 = sp[0] * cy_ + sp[2] * sy_
          const z1 = -sp[0] * sy_ + sp[2] * cy_
          const y2 = sp[1] * cp_ - z1 * sp_
          const z2 = sp[1] * sp_ + z1 * cp_
          return [bx + rad * x1, by - rad * y2, z2]
        }

        if (bloom) {
          const alphaFront = (front ? 0.92 : 0.45) * skyDim
          const alphaBack = (front ? 0.3 : 0.14) * skyDim
          strokeRing(MINI_EQ.map(miniProj), color, hovered ? 1.5 : 1.15, alphaFront, alphaBack)
          strokeRing(MINI_ECL.map(miniProj), color, hovered ? 1.3 : 1.0, alphaFront * 0.9, alphaBack)
          if (dna.engravingRings >= 3) {
            strokeRing(MINI_COL.map(miniProj), colors.geo, 0.85, alphaFront * 0.7, alphaBack * 0.7)
          }
          if (dna.engravingRings >= 4) {
            strokeRing(MINI_TILT.map(miniProj), colors.geo, 0.75, alphaFront * 0.55, alphaBack * 0.6)
          }
          // Daily USD spend progress arc around mini-Armilla rim
          if (dna.spendRatio > 0.01) {
            ctx.strokeStyle = dna.spendRatio >= 0.9 ? colors.sang : colors.online
            ctx.lineWidth = 2.0
            ctx.globalAlpha = front ? 0.9 : 0.4
            ctx.beginPath()
            ctx.arc(bx, by, rad * 1.14, -Math.PI / 2, -Math.PI / 2 + dna.spendRatio * TAU)
            ctx.stroke()
          }
        } else {
          // Quiet outer moonlet ring
          ctx.strokeStyle = color
          ctx.lineWidth = 1.0
          ctx.globalAlpha = (front ? 0.62 : 0.25) * skyDim
          ctx.beginPath()
          ctx.arc(bx, by, Math.max(7, rad * 0.65), 0, TAU)
          ctx.stroke()
        }

        // Bot mini-core jewel
        ctx.fillStyle = bot.enabled && !bot.paused ? (bot.exposure === 'internet-facing' ? colors.sang : colors.online) : colors.idle
        ctx.globalAlpha = (front ? 0.95 : 0.45) * skyDim
        ctx.beginPath()
        ctx.arc(bx, by, bloom ? 4.2 : 2.8, 0, TAU)
        ctx.fill()
        ctx.globalAlpha = 1

        const spendText = bot.spendCap > 0 ? `$${bot.spendUsed.toFixed(2)}/$${bot.spendCap.toFixed(2)}` : `$${bot.spendUsed.toFixed(2)}`
        hits.push({
          kind: 'bot',
          id: bot.id,
          label: bot.name,
          sublabel: `${bot.enabled ? (bot.paused ? 'paused' : 'active') : 'disabled'} · ${spendText} · click to chat`,
          x: bx,
          y: by,
          r: Math.max(18, rad * 1.15)
        })
      }

      // ── ZONE 3 (Meridian): OAra Blackboard Pillar Sigil (hidden in Everyday mode & limited) ──
      if (!snap.limited && !liveProps.everydayMode && snap.pillars.length > 0 && growthT > 0.65) {
        snap.pillars.slice(0, 3).forEach((pillar, idx) => {
          const angle = -0.52 + idx * 0.32
          const P = proj(0, RH * Math.cos(angle), RH * Math.sin(angle))
          ctx.save()
          ctx.translate(P[0], P[1])
          ctx.strokeStyle = pillar.running ? colors.online : colors.lapis
          ctx.fillStyle = pillar.running ? colors.online : colors.lapis
          ctx.lineWidth = 1.4
          ctx.globalAlpha = 0.88
          // Architectural astrolabe pillar diamond + inner dot
          ctx.beginPath()
          ctx.moveTo(0, -11)
          ctx.lineTo(9, 0)
          ctx.lineTo(0, 11)
          ctx.lineTo(-9, 0)
          ctx.closePath()
          ctx.stroke()
          ctx.beginPath()
          ctx.arc(0, 0, 3, 0, TAU)
          ctx.fill()
          ctx.restore()
          hits.push({
            kind: 'pillar',
            id: pillar.id,
            label: pillar.name,
            sublabel: pillar.running ? 'OAra Blackboard running · click to inspect' : 'OAra Blackboard connected',
            x: P[0],
            y: P[1],
            r: 15
          })
        })
        ctx.globalAlpha = 1
      }

      // ── ZONE 4 (Rim): Active Outside-Agent Handoff Tether (hidden in Everyday mode & limited) ──
      if (!snap.limited && !liveProps.everydayMode && snap.handoffs.active && growthT > 0.8) {
        const anchor = proj(RH * Math.cos(0.45), 0.08, RH * Math.sin(0.45))
        const tip = proj((RH + 0.34) * Math.cos(0.45), 0.22, (RH + 0.34) * Math.sin(0.45))
        ctx.strokeStyle = colors.lapis
        ctx.lineWidth = 1.5
        ctx.globalAlpha = 0.82
        ctx.setLineDash([4, 3])
        ctx.beginPath()
        ctx.moveTo(anchor[0], anchor[1])
        ctx.lineTo(tip[0], tip[1])
        ctx.stroke()
        ctx.setLineDash([])
        ctx.fillStyle = colors.lapis
        ctx.beginPath()
        ctx.arc(tip[0], tip[1], 4.5, 0, TAU)
        ctx.fill()
        ctx.globalAlpha = 1
        hits.push({
          kind: 'handoff',
          id: 'handoff',
          label: `${snap.handoffs.count} active handoff${snap.handoffs.count === 1 ? '' : 's'}`,
          sublabel: 'click to view Handoffs',
          x: tip[0],
          y: tip[1],
          r: 15
        })
      }

      hitTargetsRef.current = hits
    }

    const tick = (now: number): void => {
      if (lastT == null) lastT = now
      const dt = Math.min(0.25, (now - lastT) / 1000)
      lastT = now
      heat = Math.max(0, heat - dt / 6)
      const down = link === 'failed' || link === 'idle'
      const target = down || snapshotRef.current.paused
        ? 0
        : link === 'connected'
          ? RATE_IDLE + (RATE_WORK - RATE_IDLE) * heat
          : RATE_LINKING
      omega += (target - omega) * Math.min(1, dt * 1.6)
      A += omega * dt
      snapshotRef.current.core.heat = heat
      snapshotRef.current.link = link === 'connected' ? 'connected' : link === 'connecting' || link === 'reconnecting' ? 'linking' : link === 'failed' ? 'failed' : 'idle'

      draw(now)

      const interactionActive =
        dragRef.current.active ||
        hoveredRef.current !== null ||
        replayRef.current.active ||
        propsRef.current.voicePhase !== 'off'
      const delay = nextFrameDelay({
        heat,
        transients: ripples.length > 0 || comet !== null || interactionActive,
        focused: document.hasFocus()
      })
      if (delay === 0) raf = requestAnimationFrame(tick)
      else pace = setTimeout(() => (raf = requestAnimationFrame(tick)), delay)
    }

    // ── telemetry bindings ──
    const b = window.beacon
    const unsubs: (() => void)[] = []
    if (b) {
      void b.connection
        .status()
        .then((s) => {
          link = s.state
          limited = s.role === 'limited'
          snapshotRef.current.limited = limited
          loadOwnerTelemetry()
        })
        .catch(() => undefined)
      unsubs.push(
        b.connection.onStatus((s) => {
          link = s.state
          const was = limited
          limited = s.role === 'limited'
          snapshotRef.current.limited = limited
          if (was !== limited) loadOwnerTelemetry()
        })
      )
      unsubs.push(
        b.chat.onStream((f) => {
          if (f.kind === 'delta') bump(0.25)
          else if (f.kind === 'tool_start') {
            bump(0.5)
            ripple('tool')
          } else if (f.kind === 'done') bump(0.1)
        })
      )
      unsubs.push(
        b.events.onGateway((ev) => {
          bump(0.35)
          const cat = categorize(ev.type)
          if (cat === 'tool') ripple('tool')
          if (cat === 'signal') comet = { t0: performance.now(), u0: hourU(hourOf(ev.ts)) }
          dialHours.push(hourOf(ev.ts))
          if (dialHours.length > 64) dialHours = dialHours.slice(-64)
          snapshotRef.current.growth.hourlyActivity = buildHourlyActivity(dialHours)
        })
      )
      void b.events
        .recent(64)
        .then((rows) => {
          const dayAgo = Date.now() - 24 * 3600 * 1000
          dialHours = rows
            .map((r) => eventRowTs(r.timestamp))
            .filter((t) => t >= dayAgo)
            .map(hourOf)
          snapshotRef.current.growth.hourlyActivity = buildHourlyActivity(dialHours)
          syncSnapshotUi()
        })
        .catch(() => undefined)

      const loadSessions = (): void => {
        void b.sessions
          .list()
          .then((rows) => {
            const cutoff = Date.now() - HOT_MS
            const mapped: ArmillaSessionNode[] = rows
              .slice()
              .sort((a, b2) => (b2.lastActive ?? 0) - (a.lastActive ?? 0))
              .slice(0, 8)
              .map((s) => ({
                id: s.id,
                title: s.title || s.id,
                hot: (s.lastActive ?? 0) >= cutoff,
                kind: 'chat'
              }))
            snapshotRef.current.sessions = mapped
            syncSnapshotUi()
            if (reduced) draw(performance.now())
          })
          .catch(() => undefined)
      }
      loadSessions()
      const iv = setInterval(loadSessions, 60_000)
      unsubs.push(() => clearInterval(iv))
      const ownerIv = setInterval(loadOwnerTelemetry, 120_000)
      unsubs.push(() => clearInterval(ownerIv))
    }

    if (reduced) draw(performance.now())
    else raf = requestAnimationFrame(tick)

    return () => {
      cancelAnimationFrame(raf)
      clearTimeout(pace)
      themeObs.disconnect()
      unsubs.forEach((u) => u())
    }
  }, [])

  const toViewBox = (clientX: number, clientY: number): [number, number] | null => {
    const canvas = canvasRef.current
    if (!canvas) return null
    const rect = canvas.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return null
    return [((clientX - rect.left) / rect.width) * VB_W, ((clientY - rect.top) / rect.height) * VB_H]
  }

  const pickHit = (vx: number, vy: number): HitTarget | null => {
    // Check front-most / most specific targets first (bots/crons/sessions/pillars before core)
    const list = hitTargetsRef.current
    for (let i = list.length - 1; i >= 0; i--) {
      const t = list[i]
      if (t.kind === 'core') continue
      const dx = vx - t.x
      const dy = vy - t.y
      if (dx * dx + dy * dy <= t.r * t.r) return t
    }
    const core = list.find((t) => t.kind === 'core')
    if (core) {
      const dx = vx - core.x
      const dy = vy - core.y
      if (dx * dx + dy * dy <= core.r * core.r) return core
    }
    return null
  }

  const activateTarget = (hit: HitTarget, shiftKey: boolean): void => {
    const p = propsRef.current
    if (hit.kind === 'core') {
      if (p.pendingApprovals > 0 && p.onOpenApprovals) {
        p.onOpenApprovals()
      } else if (p.onVoiceToggle) {
        p.onVoiceToggle()
      } else {
        p.onOpenView?.('config')
      }
      return
    }
    if (hit.kind === 'bot') {
      if (shiftKey || !p.onOpenSession) {
        p.onOpenView?.('bots')
      } else {
        p.onOpenSession(botSessionId(hit.id))
      }
      return
    }
    if (hit.kind === 'session') {
      p.onOpenSession?.(hit.id)
      return
    }
    if (hit.kind === 'cron') {
      p.onOpenView?.('loop-manager')
      return
    }
    if (hit.kind === 'pillar') {
      p.onOpenView?.('blackboard')
      return
    }
    if (hit.kind === 'handoff') {
      p.onOpenView?.('handoffs')
    }
  }

  const complications = buildComplications(snapshotUi)
  const earnedCount = complications.filter((c) => c.earned).length

  return (
    <div style={{ padding: '16px 18px 8px', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 5 }}>
      <div className="armilla-head">ARMILLA — LIVING ORRERY</div>
      <div className="armilla-cap">
        After Santucci, 1593. Click the core for Voice, click an orbiting bot to open its chat, or drag to tilt.
        Nothing moves unless something is true.
      </div>
      <canvas
        ref={canvasRef}
        className="armilla-canvas"
        role="img"
        aria-label="Armilla — telemetry-driven living orrery"
        onPointerDown={(e) => {
          dragRef.current = {
            active: true,
            sx: e.clientX,
            sy: e.clientY,
            syaw: poseRef.current.yaw,
            spitch: poseRef.current.pitch,
            dist: 0
          }
          e.currentTarget.setPointerCapture(e.pointerId)
        }}
        onPointerMove={(e) => {
          if (dragRef.current.active) {
            const dx = e.clientX - dragRef.current.sx
            const dy = e.clientY - dragRef.current.sy
            dragRef.current.dist = Math.max(dragRef.current.dist, Math.hypot(dx, dy))
            if (dragRef.current.dist >= 6) {
              poseRef.current.yaw = dragRef.current.syaw + dx * 0.0065
              poseRef.current.pitch = Math.max(-1.1, Math.min(0.45, dragRef.current.spitch + dy * 0.0055))
            }
            return
          }
          const pt = toViewBox(e.clientX, e.clientY)
          if (!pt) return
          const hit = pickHit(pt[0], pt[1])
          hoveredRef.current = hit
          setWhisper(hit ? `${hit.label} · ${hit.sublabel}` : '')
          e.currentTarget.style.cursor = hit ? 'pointer' : 'grab'
        }}
        onPointerUp={(e) => {
          const wasDrag = dragRef.current.dist >= 6
          dragRef.current.active = false
          if (e.currentTarget.hasPointerCapture(e.pointerId)) {
            e.currentTarget.releasePointerCapture(e.pointerId)
          }
          if (!wasDrag) {
            const pt = toViewBox(e.clientX, e.clientY)
            if (pt) {
              const hit = pickHit(pt[0], pt[1])
              if (hit) activateTarget(hit, e.shiftKey)
            }
          }
        }}
        onPointerCancel={(e) => {
          dragRef.current.active = false
          if (e.currentTarget.hasPointerCapture(e.pointerId)) {
            e.currentTarget.releasePointerCapture(e.pointerId)
          }
        }}
        onPointerLeave={() => {
          hoveredRef.current = null
          setWhisper('')
        }}
        onDoubleClick={() => {
          poseRef.current = { yaw: BASE_YAW, pitch: BASE_PITCH }
        }}
      />

      <div style={whisperStyle} aria-live="polite">
        {exportNotice || whisper || '\u00A0'}
      </div>

      {/* Quiet Watchmaker bar — frame, complications ledger, Day-1 replay, zero-PII export */}
      <div style={barRowStyle}>
        <button type="button" className="armilla-tool-btn" onClick={cycleFrame} title="Switch watchmaker instrument frame">
          {frame === 'santucci' ? 'Santucci' : frame === 'keplerian' ? 'Keplerian' : 'Astrolabe'}
        </button>
        <button
          type="button"
          className="armilla-tool-btn"
          onClick={() => setComplicationsOpen((v) => !v)}
          aria-expanded={complicationsOpen}
        >
          Complications ({earnedCount}/{complications.length})
        </button>
        <button type="button" className="armilla-tool-btn" onClick={startReplay} disabled={replaying}>
          {replaying ? 'Replaying…' : 'Day 1 → Today'}
        </button>
        <button type="button" className="armilla-tool-btn" onClick={exportZeroPiiPlate} title="Save a zero-PII observatory PNG plate">
          Export Plate
        </button>
      </div>

      {/* Keyboard-accessible mirror for core + active bots */}
      <div className="sr-only" role="region" aria-label="Armilla interactive targets">
        <button
          type="button"
          onClick={() =>
            pendingApprovals > 0 && onOpenApprovals ? onOpenApprovals() : onVoiceToggle?.()
          }
        >
          {pendingApprovals > 0 ? `Review ${pendingApprovals} pending approvals` : 'Toggle Beacon Voice'}
        </button>
        {snapshotUi.bots.map((bot) => (
          <button key={bot.id} type="button" onClick={() => onOpenSession?.(botSessionId(bot.id))}>
            Open bot chat for {bot.name}
          </button>
        ))}
      </div>

      {complicationsOpen && (
        <div className="armilla-complications" role="region" aria-label="Armilla complications">
          {complications.map((c) => (
            <div key={c.id} className={`armilla-comp-row${c.earned ? ' earned' : ''}`}>
              <div className="armilla-comp-head">
                <span>{c.earned ? '◆' : '◇'} {c.title}</span>
                <span className="armilla-comp-zone">{c.zone}</span>
              </div>
              <div className="armilla-comp-sub">{c.earned ? c.detail : c.blueprint}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
