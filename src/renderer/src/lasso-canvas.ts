import {
  annotationColorCssVar,
  arrowHeadPolygon,
  arrowShaftEnd,
  normalizeBoxEndpoints,
  type LassoAnnotation,
  type LassoAnnotationColorId
} from '@shared/lasso-annotations'
import { logicalToPhysicalCrop, type LassoRect } from '@shared/lasso'

function resolveTokenColor(varName: string): string {
  if (typeof window === 'undefined' || typeof document === 'undefined') return 'currentColor'
  const val = getComputedStyle(document.documentElement).getPropertyValue(varName).trim()
  return val || 'currentColor'
}

function colorFor(id: LassoAnnotationColorId): string {
  return resolveTokenColor(annotationColorCssVar(id))
}

function drawMosaicRegion(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  pixelScale: number
): void {
  const rx = Math.max(0, Math.round(x))
  const ry = Math.max(0, Math.round(y))
  const rw = Math.min(ctx.canvas.width - rx, Math.round(width))
  const rh = Math.min(ctx.canvas.height - ry, Math.round(height))
  if (rw < 2 || rh < 2) return

  const block = Math.max(6, Math.round(10 * pixelScale))
  const smallW = Math.max(1, Math.round(rw / block))
  const smallH = Math.max(1, Math.round(rh / block))
  const tmp = document.createElement('canvas')
  tmp.width = smallW
  tmp.height = smallH
  const tctx = tmp.getContext('2d')
  if (!tctx) return

  tctx.imageSmoothingEnabled = true
  tctx.drawImage(ctx.canvas, rx, ry, rw, rh, 0, 0, smallW, smallH)

  ctx.save()
  ctx.imageSmoothingEnabled = false
  ctx.drawImage(tmp, 0, 0, smallW, smallH, rx, ry, rw, rh)
  ctx.restore()
}

/**
 * Composite the cropped backdrop image + user annotations onto an offscreen Retina canvas
 * and return raw base64 PNG data (without the `data:image/png;base64,` prefix).
 */
export function renderAnnotatedSelectionPng(
  img: HTMLImageElement,
  rect: LassoRect,
  viewportW: number,
  viewportH: number,
  annotations: readonly LassoAnnotation[]
): string | null {
  if (!img.naturalWidth || !img.naturalHeight || viewportW <= 0 || viewportH <= 0) return null
  const crop = logicalToPhysicalCrop(rect, viewportW, viewportH, img.naturalWidth, img.naturalHeight)
  if (crop.width < 2 || crop.height < 2) return null

  const canvas = document.createElement('canvas')
  canvas.width = crop.width
  canvas.height = crop.height
  const ctx = canvas.getContext('2d')
  if (!ctx) return null

  ctx.drawImage(img, crop.x, crop.y, crop.width, crop.height, 0, 0, crop.width, crop.height)

  const sx = crop.width / Math.max(1, rect.width)
  const sy = crop.height / Math.max(1, rect.height)
  const scale = (sx + sy) / 2
  const textOutline = resolveTokenColor('--c-base')

  for (const a of annotations) {
    if (a.kind === 'blur') {
      const box = normalizeBoxEndpoints(a.x1 * sx, a.y1 * sy, a.x2 * sx, a.y2 * sy)
      drawMosaicRegion(ctx, box.x, box.y, box.width, box.height, scale)
      continue
    }

    const stroke = colorFor(a.color)
    ctx.save()
    ctx.strokeStyle = stroke
    ctx.fillStyle = stroke
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'

    if (a.kind === 'rect') {
      const box = normalizeBoxEndpoints(a.x1 * sx, a.y1 * sy, a.x2 * sx, a.y2 * sy)
      ctx.lineWidth = a.strokeWidth * scale
      ctx.strokeRect(box.x, box.y, box.width, box.height)
    } else if (a.kind === 'ellipse') {
      const box = normalizeBoxEndpoints(a.x1 * sx, a.y1 * sy, a.x2 * sx, a.y2 * sy)
      ctx.lineWidth = a.strokeWidth * scale
      ctx.beginPath()
      ctx.ellipse(box.x + box.width / 2, box.y + box.height / 2, box.width / 2, box.height / 2, 0, 0, Math.PI * 2)
      ctx.stroke()
    } else if (a.kind === 'line') {
      ctx.lineWidth = a.strokeWidth * scale
      ctx.beginPath()
      ctx.moveTo(a.x1 * sx, a.y1 * sy)
      ctx.lineTo(a.x2 * sx, a.y2 * sy)
      ctx.stroke()
    } else if (a.kind === 'arrow') {
      const x1 = a.x1 * sx
      const y1 = a.y1 * sy
      const x2 = a.x2 * sx
      const y2 = a.y2 * sy
      const lw = a.strokeWidth * scale
      const shaftEnd = arrowShaftEnd(x1, y1, x2, y2, lw)
      ctx.lineWidth = lw
      ctx.beginPath()
      ctx.moveTo(x1, y1)
      ctx.lineTo(shaftEnd.x, shaftEnd.y)
      ctx.stroke()
      const [p0, p1, p2] = arrowHeadPolygon(x1, y1, x2, y2, lw)
      ctx.beginPath()
      ctx.moveTo(p0.x, p0.y)
      ctx.lineTo(p1.x, p1.y)
      ctx.lineTo(p2.x, p2.y)
      ctx.closePath()
      ctx.fill()
    } else if (a.kind === 'pen') {
      if (a.points.length >= 2) {
        ctx.lineWidth = a.strokeWidth * scale
        ctx.beginPath()
        ctx.moveTo(a.points[0].x * sx, a.points[0].y * sy)
        for (let i = 1; i < a.points.length; i++) {
          ctx.lineTo(a.points[i].x * sx, a.points[i].y * sy)
        }
        ctx.stroke()
      }
    } else if (a.kind === 'text') {
      const fs = Math.round(a.fontSize * scale)
      ctx.font = `700 ${fs}px -apple-system, BlinkMacSystemFont, "Inter", sans-serif`
      ctx.textBaseline = 'top'
      ctx.lineWidth = Math.max(3, fs * 0.2)
      ctx.strokeStyle = textOutline
      ctx.strokeText(a.text, a.x * sx, a.y * sy)
      ctx.fillStyle = stroke
      ctx.fillText(a.text, a.x * sx, a.y * sy)
    }

    ctx.restore()
  }

  const dataUrl = canvas.toDataURL('image/png')
  const prefix = 'data:image/png;base64,'
  if (!dataUrl.startsWith(prefix)) return null
  return dataUrl.slice(prefix.length)
}
