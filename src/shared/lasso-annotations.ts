import type { LassoRect } from './lasso'

export type LassoAnnotationTool = 'select' | 'arrow' | 'rect' | 'ellipse' | 'line' | 'pen' | 'blur' | 'text'

export type LassoAnnotationColorId = 'sang' | 'warn' | 'ok' | 'ink'

export interface LassoAnnotationColorOption {
  id: LassoAnnotationColorId
  label: string
  cssVar: string
}

export const LASSO_ANNOTATION_COLORS: readonly LassoAnnotationColorOption[] = [
  { id: 'sang', label: 'Sanguine Red', cssVar: '--sang' },
  { id: 'warn', label: 'Amber Gold', cssVar: '--c-warn' },
  { id: 'ok', label: 'Emerald', cssVar: '--c-ok' },
  { id: 'ink', label: 'Ink / Ivory', cssVar: '--c-text' }
] as const

export interface LassoPoint {
  x: number
  y: number
}

/** Coordinates are local to the selection box (0..rect.width, 0..rect.height). */
export type LassoAnnotation =
  | {
      id: string
      kind: 'arrow' | 'rect' | 'ellipse' | 'line' | 'blur'
      color: LassoAnnotationColorId
      strokeWidth: number
      x1: number
      y1: number
      x2: number
      y2: number
    }
  | {
      id: string
      kind: 'pen'
      color: LassoAnnotationColorId
      strokeWidth: number
      points: LassoPoint[]
    }
  | {
      id: string
      kind: 'text'
      color: LassoAnnotationColorId
      fontSize: number
      x: number
      y: number
      text: string
    }

export const LASSO_DEFAULT_STROKE_WIDTH = 3
export const LASSO_DEFAULT_FONT_SIZE = 16
export const LASSO_MAX_ANNOTATIONS = 120

export function annotationColorCssVar(id: LassoAnnotationColorId): string {
  const found = LASSO_ANNOTATION_COLORS.find((c) => c.id === id)
  return found ? found.cssVar : '--sang'
}

export function clampPointToRect(x: number, y: number, rect: LassoRect): LassoPoint {
  return {
    x: Math.max(0, Math.min(rect.width, x - rect.x)),
    y: Math.max(0, Math.min(rect.height, y - rect.y))
  }
}

export function normalizeBoxEndpoints(
  x1: number,
  y1: number,
  x2: number,
  y2: number
): { x: number; y: number; width: number; height: number } {
  const left = Math.min(x1, x2)
  const top = Math.min(y1, y2)
  return {
    x: left,
    y: top,
    width: Math.abs(x2 - x1),
    height: Math.abs(y2 - y1)
  }
}

/** Minimum drag distance so accidental clicks don't leave invisible specks. */
export function isUsableAnnotation(a: LassoAnnotation): boolean {
  if (a.kind === 'text') return a.text.trim().length > 0
  if (a.kind === 'pen') {
    if (a.points.length < 2) return false
    let total = 0
    for (let i = 1; i < a.points.length; i++) {
      total += Math.hypot(a.points[i].x - a.points[i - 1].x, a.points[i].y - a.points[i - 1].y)
    }
    return total >= 3
  }
  if (a.kind === 'rect' || a.kind === 'ellipse' || a.kind === 'blur') {
    return Math.abs(a.x2 - a.x1) >= 4 && Math.abs(a.y2 - a.y1) >= 4
  }
  return Math.hypot(a.x2 - a.x1, a.y2 - a.y1) >= 6
}

/** Compute the 3 triangle vertices for an arrowhead pointing from (x1,y1) -> (x2,y2). */
export function arrowHeadPolygon(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  strokeWidth: number
): [LassoPoint, LassoPoint, LassoPoint] {
  const angle = Math.atan2(y2 - y1, x2 - x1)
  const headLen = Math.max(12, strokeWidth * 4.5)
  const spread = Math.PI / 6.5
  return [
    { x: x2, y: y2 },
    { x: x2 - headLen * Math.cos(angle - spread), y: y2 - headLen * Math.sin(angle - spread) },
    { x: x2 - headLen * Math.cos(angle + spread), y: y2 - headLen * Math.sin(angle + spread) }
  ]
}

/** Shorten an arrow shaft slightly so a rounded line cap never pokes past the arrowhead tip. */
export function arrowShaftEnd(x1: number, y1: number, x2: number, y2: number, strokeWidth: number): LassoPoint {
  const len = Math.hypot(x2 - x1, y2 - y1)
  const trim = Math.min(len * 0.45, Math.max(8, strokeWidth * 3))
  if (len <= 0.001) return { x: x2, y: y2 }
  const ux = (x2 - x1) / len
  const uy = (y2 - y1) / len
  return { x: x2 - ux * trim, y: y2 - uy * trim }
}
