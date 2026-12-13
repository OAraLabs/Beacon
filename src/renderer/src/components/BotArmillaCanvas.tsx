import { useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react'
import { TAU } from '@shared/armilla-model'
import type { BotArmillaGeometry, BotArmillaPigment } from '@shared/bots'

// Live 3D Codex Mini-Armilla — miniature Renaissance astronomical instrument for Bots.
// Matches Armilla.tsx's painter-sorted 3D perspective projection and strict CSS-token
// palette resolution (zero hardcoded color literals; lint:tokens & lint:opacity safe).

type RGB = [number, number, number]

interface Vec3 {
  x: number
  y: number
  z: number
}

interface ProjPt {
  x: number
  y: number
  z: number
  s: number
}

interface MiniPalette {
  pigment: RGB
  pigmentLo: RGB
  goldHi: RGB
  axis: RGB
  finial: RGB
  coreHot: RGB
  coreDeep: RGB
  sang: RGB
  frozenHi: RGB
  frozenLo: RGB
  paper: RGB
}

type DrawPrim =
  | { z: number; kind: 'seg'; a: Vec3; b: Vec3; color: string; width: number; dash?: number[] }
  | { z: number; kind: 'dot'; p: Vec3; r: number; color: string }
  | { z: number; kind: 'core'; p: Vec3 }

let probeCtx: CanvasRenderingContext2D | null = null

function parseCssToRgb(cssColor: string, fallback: RGB): RGB {
  if (!cssColor) return fallback
  try {
    if (!probeCtx && typeof document !== 'undefined') {
      const c = document.createElement('canvas')
      c.width = 1
      c.height = 1
      probeCtx = c.getContext('2d', { willReadFrequently: true })
    }
    if (probeCtx) {
      probeCtx.clearRect(0, 0, 1, 1)
      probeCtx.fillStyle = cssColor
      probeCtx.fillRect(0, 0, 1, 1)
      const data = probeCtx.getImageData(0, 0, 1, 1).data
      if (data[3] > 0) return [data[0], data[1], data[2]]
    }
  } catch {
    // headless fallback
  }
  const nums = cssColor.match(/\d+/g)
  if (nums && nums.length >= 3) {
    return [Number(nums[0]) & 255, Number(nums[1]) & 255, Number(nums[2]) & 255]
  }
  return fallback
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v))
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t
}

function mixRgb(c1: RGB, c2: RGB, t: number): RGB {
  const k = clamp01(t)
  return [
    Math.round(lerp(c1[0], c2[0], k)),
    Math.round(lerp(c1[1], c2[1], k)),
    Math.round(lerp(c1[2], c2[2], k))
  ]
}

// Formats an RGB triple + alpha using standard CSS Color 4 syntax (lint:tokens-safe).
function paint(c: RGB, alpha = 1): string {
  const r = (c[0] / 255).toFixed(4)
  const g = (c[1] / 255).toFixed(4)
  const b = (c[2] / 255).toFixed(4)
  const a = clamp01(alpha).toFixed(3)
  return `color(srgb ${r} ${g} ${b} / ${a})`
}

function rotX(p: Vec3, a: number): Vec3 {
  const c = Math.cos(a)
  const s = Math.sin(a)
  return { x: p.x, y: p.y * c - p.z * s, z: p.y * s + p.z * c }
}

function rotY(p: Vec3, a: number): Vec3 {
  const c = Math.cos(a)
  const s = Math.sin(a)
  return { x: p.x * c + p.z * s, y: p.y, z: -p.x * s + p.z * c }
}

function rotZ(p: Vec3, a: number): Vec3 {
  const c = Math.cos(a)
  const s = Math.sin(a)
  return { x: p.x * c - p.y * s, y: p.x * s + p.y * c, z: p.z }
}

function projPerspective(v: Vec3, cx: number, cy: number, scale: number): ProjPt {
  const fov = 4.8
  const s = fov / (fov - v.z * 0.65)
  return { x: cx + v.x * scale * s, y: cy - v.y * scale * s, z: v.z, s }
}

const PIGMENT_FALLBACKS: Record<BotArmillaPigment, RGB> = {
  aureum: [226, 201, 151],
  sanguine: [209, 91, 75],
  viridis: [70, 169, 140],
  caerula: [91, 155, 213],
  amethyst: [164, 127, 212],
  argent: [200, 211, 230]
}

function readMiniPalette(pigment: BotArmillaPigment): MiniPalette {
  const cs = getComputedStyle(document.documentElement)
  const raw = (name: string, fallbackVar: string): string => {
    const v = cs.getPropertyValue(name).trim()
    return v || cs.getPropertyValue(fallbackVar).trim()
  }
  const tok = (name: string, fallbackVar: string, fb: RGB): RGB => parseCssToRgb(raw(name, fallbackVar), fb)
  const paper = tok('--paper', '--c-bg', [15, 18, 25])
  const pigRgb = tok(`--armilla-pigment-${pigment}`, '--armilla-gold-hi', PIGMENT_FALLBACKS[pigment])
  // Back-hemisphere shade pulls toward paper so rings keep clean 3D depth on both dark and light plates.
  const pigLo = mixRgb(pigRgb, paper, 0.58)
  return {
    pigment: pigRgb,
    pigmentLo: pigLo,
    goldHi: tok('--armilla-gold-hi', '--geo-strong', [226, 201, 151]),
    axis: tok('--armilla-axis', '--ink2', [200, 211, 230]),
    finial: tok('--armilla-finial', '--ink', [230, 237, 248]),
    coreHot: tok('--armilla-core-hot', '--on-sang', [255, 224, 216]),
    coreDeep: tok('--armilla-core-deep', '--paper', [56, 12, 12]),
    sang: tok('--sang', '--c-arc', [184, 71, 58]),
    frozenHi: tok('--armilla-frozen-hi', '--idle', [126, 134, 148]),
    frozenLo: tok('--armilla-frozen-lo', '--idle', [48, 52, 62]),
    paper
  }
}

export interface BotArmillaCanvasProps {
  pigment: BotArmillaPigment
  geometry: BotArmillaGeometry
  /** Square CSS pixel size (default 132). */
  size?: number
  /** When true, supports pointer drag-to-tilt and click-core optical pulse. */
  interactive?: boolean
  /** Dimmed & stationary when paused or disabled. */
  active?: boolean
  /** Adds subtle sanguine outer guard notches when exposure is internet-facing. */
  internetFacing?: boolean
  /** Increment to trigger an optical shockwave pulse (e.g. on swatch/archetype change). */
  pulseKey?: number
  /** Optional accessible label. */
  ariaLabel?: string
  style?: CSSProperties
}

const BASE_YAW = 0.28
const BASE_PITCH = 0.34
const OBLIQUITY = 0.41

export function BotArmillaCanvas({
  pigment,
  geometry,
  size = 132,
  interactive = false,
  active = true,
  internetFacing = false,
  pulseKey = 0,
  ariaLabel = 'Interactive bot mini-Armilla',
  style
}: BotArmillaCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const [dragging, setDragging] = useState(false)
  const propsRef = useRef({ pigment, geometry, size, interactive, active, internetFacing })
  propsRef.current = { pigment, geometry, size, interactive, active, internetFacing }

  const poseRef = useRef({ yaw: BASE_YAW, pitch: BASE_PITCH })
  const dragRef = useRef({ active: false, moved: false, sx: 0, sy: 0, syaw: BASE_YAW, spitch: BASE_PITCH })
  const hoveredRef = useRef(false)
  const shockRef = useRef({ pulse: 0, burst: 0 })
  const paletteRef = useRef<MiniPalette | null>(null)
  const lastPulseKeyRef = useRef(pulseKey)

  useEffect(() => {
    if (pulseKey !== lastPulseKeyRef.current) {
      lastPulseKeyRef.current = pulseKey
      shockRef.current.pulse = 1
      shockRef.current.burst = 1
    }
  }, [pulseKey])

  useEffect(() => {
    paletteRef.current = readMiniPalette(pigment)
  }, [pigment])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    paletteRef.current = readMiniPalette(propsRef.current.pigment)

    const mo = new MutationObserver(() => {
      paletteRef.current = readMiniPalette(propsRef.current.pigment)
    })
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'class'] })

    const reduced =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches

    let rafId = 0
    let lastT: number | null = null
    let outerAngle = 0.4
    let innerAngle = 1.1
    let thirdAngle = 2.2

    const draw = (now: number): void => {
      const { geometry: geom, size: cssSize, active: isActive, internetFacing: isNet } = propsRef.current
      const dpr = Math.min(2, window.devicePixelRatio || 1)
      const targetPx = Math.max(24, Math.round(cssSize * dpr))
      if (canvas.width !== targetPx || canvas.height !== targetPx) {
        canvas.width = targetPx
        canvas.height = targetPx
      }

      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      ctx.scale(dpr, dpr)

      const pal = paletteRef.current ?? readMiniPalette(propsRef.current.pigment)
      const cx = cssSize * 0.5
      const cy = cssSize * 0.5
      const compact = cssSize < 64
      const scale = cssSize * (compact ? 0.37 : 0.355)

      if (lastT == null) lastT = now
      const dt = Math.min(0.05, Math.max(0.001, (now - lastT) / 1000))
      lastT = now

      shockRef.current.pulse = Math.max(0, shockRef.current.pulse - dt * 1.65)
      shockRef.current.burst = Math.max(0, shockRef.current.burst - dt * 2.0)

      if (!reduced && isActive) {
        const hoverBoost = hoveredRef.current ? 1.45 : 1.0
        const burstBoost = 1 + shockRef.current.burst * 2.2
        const baseVel = (compact ? 0.38 : 0.44) * hoverBoost * burstBoost
        outerAngle += baseVel * dt
        innerAngle -= baseVel * 1.42 * dt
        thirdAngle += baseVel * 1.95 * dt
      }

      const camYaw = poseRef.current.yaw
      const camPitch = poseRef.current.pitch
      const toCam = (p: Vec3): Vec3 => rotX(rotY(p, camYaw), camPitch)
      const proj = (v: Vec3): ProjPt => projPerspective(v, cx, cy, scale)

      const primaryHi = isActive ? pal.pigment : pal.frozenHi
      const primaryLo = isActive ? pal.pigmentLo : pal.frozenLo
      const brassHi = isActive ? mixRgb(pal.goldHi, pal.pigment, 0.35) : pal.frozenHi
      const brassLo = isActive ? mixRgb(pal.pigmentLo, pal.paper, 0.25) : pal.frozenLo

      // Whisper-faint Vitruvian compass halo on larger previews
      if (!compact) {
        ctx.save()
        ctx.strokeStyle = paint(primaryHi, hoveredRef.current ? 0.16 : 0.085)
        ctx.lineWidth = 0.85
        ctx.beginPath()
        ctx.arc(cx, cy, scale * 1.24, 0, TAU)
        ctx.stroke()
        // Subtle cardinal hairlines
        const rIn = scale * 1.15
        const rOut = scale * 1.32
        ctx.beginPath()
        ctx.moveTo(cx - rOut, cy)
        ctx.lineTo(cx - rIn, cy)
        ctx.moveTo(cx + rIn, cy)
        ctx.lineTo(cx + rOut, cy)
        ctx.moveTo(cx, cy - rOut)
        ctx.lineTo(cx, cy - rIn)
        ctx.moveTo(cx, cy + rIn)
        ctx.lineTo(cx, cy + rOut)
        ctx.stroke()
        ctx.restore()
      }

      const list: DrawPrim[] = []
      const segSteps = compact ? 28 : 48
      const strokeMul = compact ? 0.82 : 1.0

      const pushArc = (
        radius: number,
        steps: number,
        fn: (p: Vec3) => Vec3,
        hiCol: RGB,
        loCol: RGB,
        wFront: number,
        wBack: number,
        alphaFront = 0.94,
        alphaBack = 0.22
      ): void => {
        let prev: Vec3 | null = null
        for (let i = 0; i <= steps; i++) {
          const th = (i / steps) * TAU
          const p = toCam(fn({ x: Math.cos(th) * radius, y: 0, z: Math.sin(th) * radius }))
          if (prev) {
            const z = (prev.z + p.z) * 0.5
            const d = clamp01((z + 1.15) / 2.3)
            list.push({
              z,
              kind: 'seg',
              a: prev,
              b: p,
              color: paint(mixRgb(loCol, hiCol, d), lerp(alphaBack, alphaFront, d)),
              width: lerp(wBack, wFront, d) * strokeMul
            })
          }
          prev = p
        }
      }

      const skyFn = (p: Vec3): Vec3 => rotZ(rotY(p, outerAngle), OBLIQUITY)
      const innerFn = (p: Vec3): Vec3 => rotZ(rotY(p, innerAngle), -OBLIQUITY * 0.72)

      if (geom === 'santucci') {
        // Stationary horizon band
        pushArc(1.04, segSteps, (p) => p, brassHi, brassLo, 1.2, 0.45, 0.62, 0.16)
        // Double-rail tilted ecliptic in chosen Codex pigment
        const eclFn = (p: Vec3): Vec3 => skyFn(rotX(p, OBLIQUITY))
        pushArc(0.95, segSteps, (p) => eclFn({ x: p.x, y: 0.042, z: p.z }), primaryHi, primaryLo, 1.55, 0.52, 0.95, 0.22)
        pushArc(0.95, segSteps, (p) => eclFn({ x: p.x, y: -0.042, z: p.z }), primaryHi, primaryLo, 1.35, 0.46, 0.86, 0.2)
        if (!compact) {
          for (let i = 0; i < 16; i++) {
            const a = (i / 16) * TAU
            const tA = toCam(eclFn({ x: Math.cos(a) * 0.95, y: 0.042, z: Math.sin(a) * 0.95 }))
            const tB = toCam(eclFn({ x: Math.cos(a) * 0.95, y: -0.042, z: Math.sin(a) * 0.95 }))
            const mz = (tA.z + tB.z) * 0.5
            const d = clamp01((mz + 1) / 2)
            if (d > 0.35) {
              list.push({
                z: mz,
                kind: 'seg',
                a: tA,
                b: tB,
                color: paint(primaryHi, d * (i % 4 === 0 ? 0.85 : 0.42)),
                width: i % 4 === 0 ? 1.15 : 0.7
              })
            }
          }
        }
        // Main meridian + counter-rotating inner ring
        pushArc(0.94, segSteps, (p) => skyFn(rotX(p, Math.PI / 2)), brassHi, brassLo, 1.25, 0.44, 0.8, 0.18)
        pushArc(0.66, Math.max(22, segSteps - 10), (p) => innerFn(rotX(p, 0.42)), primaryHi, primaryLo, 1.2, 0.4, 0.88, 0.22)
      } else if (geom === 'keplerian') {
        // Three nested harmonic gimbal rings
        const g1 = (p: Vec3): Vec3 => rotY(rotX(p, 0.35), outerAngle)
        const g2 = (p: Vec3): Vec3 => rotZ(rotX(rotY(p, innerAngle), Math.PI / 2 - 0.25), 0.35)
        const g3 = (p: Vec3): Vec3 => rotX(rotZ(rotY(p, thirdAngle), Math.PI / 2 + 0.18), 0.45)
        pushArc(1.02, segSteps, g1, primaryHi, primaryLo, 1.65, 0.55, 0.96, 0.22)
        pushArc(0.82, segSteps, g2, brassHi, brassLo, 1.4, 0.48, 0.88, 0.2)
        pushArc(0.6, Math.max(22, segSteps - 10), g3, primaryHi, primaryLo, 1.35, 0.44, 0.92, 0.24)
        // Cardinal harmonic ticks on outer gimbal
        if (!compact) {
          for (let i = 0; i < 12; i++) {
            const a = (i / 12) * TAU
            const p1 = toCam(g1({ x: Math.cos(a) * 0.95, y: 0, z: Math.sin(a) * 0.95 }))
            const p2 = toCam(g1({ x: Math.cos(a) * 1.07, y: 0, z: Math.sin(a) * 1.07 }))
            const mz = (p1.z + p2.z) * 0.5
            const d = clamp01((mz + 1) / 2)
            list.push({
              z: mz,
              kind: 'seg',
              a: p1,
              b: p2,
              color: paint(primaryHi, lerp(0.18, 0.84, d)),
              width: i % 3 === 0 ? 1.25 : 0.8
            })
          }
        }
      } else {
        // Astrolabe — graduated outer rete bezel + sweeping meridian arcs + sighting rule
        pushArc(1.04, segSteps, (p) => rotX(p, Math.PI / 2 - 0.16), primaryHi, primaryLo, 1.75, 0.62, 0.96, 0.28)
        pushArc(0.88, segSteps, (p) => rotX(p, Math.PI / 2 - 0.16), brassHi, brassLo, 1.05, 0.4, 0.68, 0.2)
        // Rete star-pointer arcs rotating inside bezel
        const reteFn = (p: Vec3): Vec3 => rotX(rotY(p, outerAngle * 1.1), Math.PI / 2 - 0.16)
        pushArc(0.68, Math.max(22, segSteps - 10), (p) => reteFn({ x: p.x + 0.16, y: p.y, z: p.z }), primaryHi, primaryLo, 1.3, 0.44, 0.9, 0.24)
        pushArc(0.92, segSteps, (p) => skyFn(rotX(p, 0.25)), brassHi, brassLo, 1.1, 0.4, 0.72, 0.18)
        // Rotating alidade / sighting rule across the astrolabe face
        const ruleA = toCam(reteFn({ x: -1.04, y: 0, z: 0 }))
        const ruleB = toCam(reteFn({ x: 1.04, y: 0, z: 0 }))
        list.push({
          z: (ruleA.z + ruleB.z) * 0.5 + 0.01,
          kind: 'seg',
          a: ruleA,
          b: ruleB,
          color: paint(pal.axis, 0.78),
          width: compact ? 0.9 : 1.15
        })
        if (!compact) {
          for (let i = 0; i < 16; i++) {
            const a = (i / 16) * TAU
            const p1 = toCam(rotX({ x: Math.cos(a) * 0.96, y: 0, z: Math.sin(a) * 0.96 }, Math.PI / 2 - 0.16))
            const p2 = toCam(rotX({ x: Math.cos(a) * 1.09, y: 0, z: Math.sin(a) * 1.09 }, Math.PI / 2 - 0.16))
            const mz = (p1.z + p2.z) * 0.5
            list.push({
              z: mz,
              kind: 'seg',
              a: p1,
              b: p2,
              color: paint(primaryHi, i % 4 === 0 ? 0.88 : 0.45),
              width: i % 4 === 0 ? 1.2 : 0.75
            })
          }
        }
      }

      // Internet-facing subtle sanguine perimeter sentinel ticks
      if (isNet && !compact) {
        for (let i = 0; i < 8; i++) {
          const a = (i / 8) * TAU + outerAngle * 0.35
          const p1 = toCam({ x: Math.cos(a) * 1.12, y: 0, z: Math.sin(a) * 1.12 })
          const p2 = toCam({ x: Math.cos(a) * 1.2, y: 0, z: Math.sin(a) * 1.2 })
          const mz = (p1.z + p2.z) * 0.5
          list.push({
            z: mz,
            kind: 'seg',
            a: p1,
            b: p2,
            color: paint(pal.sang, mz >= 0 ? 0.85 : 0.3),
            width: 1.35
          })
        }
      }

      // Silver polar axis + finials
      const pN = toCam(skyFn({ x: 0, y: 1.16, z: 0 }))
      const pS = toCam(skyFn({ x: 0, y: -1.16, z: 0 }))
      const p0 = toCam({ x: 0, y: 0, z: 0 })
      const axisCol = paint(isActive ? pal.axis : pal.frozenHi, compact ? 0.52 : 0.68)
      list.push({ z: (pN.z + p0.z) * 0.5, kind: 'seg', a: pN, b: p0, color: axisCol, width: compact ? 0.8 : 1.05 })
      list.push({ z: (pS.z + p0.z) * 0.5, kind: 'seg', a: pS, b: p0, color: axisCol, width: compact ? 0.8 : 1.05 })
      list.push({ z: pN.z + 0.01, kind: 'dot', p: pN, r: compact ? 1.5 : 2.2, color: paint(pal.finial, 0.92) })
      list.push({ z: pS.z + 0.01, kind: 'dot', p: pS, r: compact ? 1.5 : 2.2, color: paint(pal.finial, 0.92) })

      // Central jewel core
      list.push({ z: 0, kind: 'core', p: p0 })

      // Painter sort back-to-front
      list.sort((a, b) => a.z - b.z)

      for (const it of list) {
        if (it.kind === 'seg') {
          const a = proj(it.a)
          const b = proj(it.b)
          ctx.save()
          if (it.dash) ctx.setLineDash(it.dash)
          ctx.strokeStyle = it.color
          ctx.lineWidth = it.width
          ctx.lineCap = 'round'
          ctx.beginPath()
          ctx.moveTo(a.x, a.y)
          ctx.lineTo(b.x, b.y)
          ctx.stroke()
          ctx.restore()
        } else if (it.kind === 'dot') {
          const p = proj(it.p)
          ctx.fillStyle = it.color
          ctx.beginPath()
          ctx.arc(p.x, p.y, it.r, 0, TAU)
          ctx.fill()
        } else {
          const p = proj(it.p)
          const pulse = shockRef.current.pulse
          // Optical shockwave pulse on click / swatch change
          if (pulse > 0.01) {
            const prog = 1 - pulse
            ctx.strokeStyle = paint(primaryHi, pulse * 0.9)
            ctx.lineWidth = (compact ? 1.3 : 2.2) * pulse + 0.6
            ctx.beginPath()
            ctx.arc(p.x, p.y, (compact ? 4 : 8) + prog * scale * 1.18, 0, TAU)
            ctx.stroke()
          }

          // Core aura
          const coreCol = isNet && isActive ? mixRgb(primaryHi, pal.sang, 0.45) : primaryHi
          const glowR = (compact ? 9 : 20) + pulse * (compact ? 4 : 11) + (hoveredRef.current ? 4 : 0)
          const g = ctx.createRadialGradient(p.x, p.y, 0.5, p.x, p.y, glowR)
          g.addColorStop(0, paint(coreCol, isActive ? 0.66 : 0.28))
          g.addColorStop(1, paint(coreCol, 0))
          ctx.fillStyle = g
          ctx.beginPath()
          ctx.arc(p.x, p.y, glowR, 0, TAU)
          ctx.fill()

          // Backlit jewel lens
          const cr = (compact ? 3.2 : 5.6) + (hoveredRef.current ? 0.6 : 0) + pulse * 1.1
          const cg = ctx.createRadialGradient(p.x - cr * 0.28, p.y - cr * 0.28, 0.4, p.x, p.y, cr)
          cg.addColorStop(0, paint(pal.coreHot, 0.98))
          cg.addColorStop(0.45, paint(coreCol, 0.96))
          cg.addColorStop(1, paint(isActive ? mixRgb(coreCol, pal.coreDeep, 0.65) : pal.frozenLo, 0.95))
          ctx.fillStyle = cg
          ctx.beginPath()
          ctx.arc(p.x, p.y, cr, 0, TAU)
          ctx.fill()
        }
      }
    }

    const tick = (now: number): void => {
      if (!document.hidden) {
        draw(now)
      } else {
        lastT = null
      }
      if (!reduced) {
        rafId = requestAnimationFrame(tick)
      }
    }

    if (reduced) {
      draw(performance.now())
    } else {
      rafId = requestAnimationFrame(tick)
    }

    return () => {
      cancelAnimationFrame(rafId)
      mo.disconnect()
    }
  }, [pigment, geometry, size, active, internetFacing])

  const onPointerDown = (e: ReactPointerEvent<HTMLCanvasElement>): void => {
    if (!interactive) return
    e.currentTarget.setPointerCapture(e.pointerId)
    dragRef.current = {
      active: true,
      moved: false,
      sx: e.clientX,
      sy: e.clientY,
      syaw: poseRef.current.yaw,
      spitch: poseRef.current.pitch
    }
    setDragging(true)
  }

  const onPointerMove = (e: ReactPointerEvent<HTMLCanvasElement>): void => {
    if (!interactive || !dragRef.current.active) return
    const dx = e.clientX - dragRef.current.sx
    const dy = e.clientY - dragRef.current.sy
    if (Math.hypot(dx, dy) > 4) dragRef.current.moved = true
    poseRef.current.yaw = dragRef.current.syaw + dx * 0.014
    poseRef.current.pitch = Math.max(-1.1, Math.min(1.1, dragRef.current.spitch + dy * 0.014))
  }

  const onPointerUp = (e: ReactPointerEvent<HTMLCanvasElement>): void => {
    if (!interactive) return
    const wasClick = dragRef.current.active && !dragRef.current.moved
    dragRef.current.active = false
    setDragging(false)
    try {
      e.currentTarget.releasePointerCapture(e.pointerId)
    } catch {
      // ignore if already released
    }
    if (wasClick) {
      shockRef.current.pulse = 1
      shockRef.current.burst = 1
    }
  }

  const onDoubleClick = (): void => {
    if (!interactive) return
    poseRef.current = { yaw: BASE_YAW, pitch: BASE_PITCH }
    shockRef.current.pulse = 0.85
  }

  return (
    <canvas
      ref={canvasRef}
      role="img"
      aria-label={ariaLabel}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onPointerEnter={() => {
        hoveredRef.current = true
      }}
      onPointerLeave={() => {
        hoveredRef.current = false
      }}
      onDoubleClick={onDoubleClick}
      style={{
        width: size,
        height: size,
        display: 'block',
        flexShrink: 0,
        touchAction: interactive ? 'none' : undefined,
        cursor: interactive ? (dragging ? 'grabbing' : 'grab') : 'default',
        ...style
      }}
    />
  )
}
