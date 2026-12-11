// View navigation history (⌘[ / ⌘]) — pure back/forward stack for MainView.
// No React, no Electron.

import type { ViewId } from './views'

export interface ViewHistory {
  stack: ViewId[]
  index: number
}

const MAX_HISTORY = 32

export function initialViewHistory(start: ViewId): ViewHistory {
  return { stack: [start], index: 0 }
}

/** Push a new view onto the history stack (truncating any forward tail). Same view is a no-op. */
export function pushViewHistory(h: ViewHistory, next: ViewId): ViewHistory {
  if (h.stack[h.index] === next) return h
  const head = h.stack.slice(0, h.index + 1)
  head.push(next)
  const trimmed = head.length > MAX_HISTORY ? head.slice(head.length - MAX_HISTORY) : head
  return { stack: trimmed, index: trimmed.length - 1 }
}

/** Step backward to the nearest visible view, or null when already at the start. */
export function stepViewBack(h: ViewHistory, isVisible: (v: ViewId) => boolean = () => true): { history: ViewHistory; view: ViewId } | null {
  for (let i = h.index - 1; i >= 0; i--) {
    const v = h.stack[i]
    if (isVisible(v)) return { history: { stack: h.stack, index: i }, view: v }
  }
  return null
}

/** Step forward to the nearest visible view, or null when already at the latest entry. */
export function stepViewForward(h: ViewHistory, isVisible: (v: ViewId) => boolean = () => true): { history: ViewHistory; view: ViewId } | null {
  for (let i = h.index + 1; i < h.stack.length; i++) {
    const v = h.stack[i]
    if (isVisible(v)) return { history: { stack: h.stack, index: i }, view: v }
  }
  return null
}
