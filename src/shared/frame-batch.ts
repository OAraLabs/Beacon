// Frame coalescing for the main -> renderer stream.
//
// WHY. main sent one webContents.send per daemon frame: a chat frame on chat:stream, a gateway frame
// on gateway:event. Several sessions streaming is ~30 deltas a second each, so hundreds of IPC
// messages a second, each its own renderer task and its own React render. Batching the frames of a
// short window into ONE message lets the renderer fold them in one task, which React renders once.
//
// THE CONTRACT:
//   - ONE QUEUE for both kinds, so the order between a chat frame and a gateway frame is kept exactly
//     as it arrived (a tool_call_start rides both, and nothing may overtake anything);
//   - every pushed item is emitted exactly once, in push order; nothing is dropped;
//   - a flush happens when the window (default 50 ms) ends, when the buffer reaches its cap
//     (default 500), or AT ONCE when an urgent item is pushed: an approval frame must not wait in a
//     buffer, so it flushes immediately, together with everything queued before it;
//   - an empty flush is never emitted; an idle batcher holds no timer.
//
// Pure (no Electron): the caller injects the timer, so frame-batch-smoke drives it with a fake clock.

import type { ChatStreamFrame } from './ipc'
import type { GatewayEvent } from './gateway-events'

/** One item of the stream, tagged with the subscription it goes to. */
export type StreamItem = { c: 'chat'; f: ChatStreamFrame } | { c: 'gw'; ev: GatewayEvent }

/** Items that go out the moment they arrive. Approvals: the renderer's approval card and its push
 *  discovery must not sit in a 50 ms window. (main's own notification and approval handling never
 *  waits: it runs per frame, at push time, before the batcher is involved.) */
export function isUrgent(item: StreamItem): boolean {
  return item.c === 'gw' && (item.ev.type === 'approval_pending' || item.ev.type === 'approval_resolved')
}

export interface FrameBatchClock {
  setTimeout: (cb: () => void, ms: number) => unknown
  clearTimeout: (handle: unknown) => void
}

export interface FrameBatchOptions<T> {
  /** Called with the buffered items, in push order. Never called with an empty array. */
  flush: (items: T[]) => void
  clock: FrameBatchClock
  /** Latency ceiling for a buffered item. Default 50 ms. */
  intervalMs?: number
  /** Flush at once when the buffer reaches this many items. Default 500. */
  maxBuffer?: number
  /** Items that flush the buffer at once (themselves included). Default: none. */
  urgent?: (item: T) => boolean
}

export class FrameBatcher<T> {
  private buf: T[] = []
  private timer: unknown = null
  private disposed = false
  private readonly intervalMs: number
  private readonly maxBuffer: number

  constructor(private readonly opts: FrameBatchOptions<T>) {
    this.intervalMs = opts.intervalMs ?? 50
    this.maxBuffer = opts.maxBuffer ?? 500
  }

  push(item: T): void {
    if (this.disposed) return
    this.buf.push(item)
    if (this.buf.length >= this.maxBuffer || this.opts.urgent?.(item)) {
      this.flushNow()
      return
    }
    if (this.timer === null) {
      this.timer = this.opts.clock.setTimeout(() => {
        this.timer = null
        this.emit()
      }, this.intervalMs)
    }
  }

  /** Emit everything buffered now and cancel the pending window. */
  flushNow(): void {
    if (this.timer !== null) {
      this.opts.clock.clearTimeout(this.timer)
      this.timer = null
    }
    this.emit()
  }

  /** Flush what is buffered and stop accepting items. Safe to call twice. */
  dispose(): void {
    if (this.disposed) return
    this.flushNow()
    this.disposed = true
  }

  private emit(): void {
    if (this.buf.length === 0) return
    const items = this.buf
    this.buf = []
    this.opts.flush(items)
  }
}

/** The renderer half: deliver one batch to the chat and gateway subscribers, item by item in order,
 *  exactly as one message per frame used to. The subscriber list is read per item (one that
 *  unsubscribes mid-batch gets nothing after), and a subscriber that throws costs only its own call:
 *  the error is rethrown asynchronously so it still surfaces, and no later frame is dropped. */
export function deliverBatch(
  items: readonly StreamItem[],
  chat: ReadonlySet<(f: ChatStreamFrame) => void>,
  gw: ReadonlySet<(ev: GatewayEvent) => void>,
  rethrow: (e: unknown) => void
): void {
  for (const item of items) {
    if (item.c === 'chat') {
      for (const cb of [...chat]) {
        try {
          cb(item.f)
        } catch (e) {
          rethrow(e)
        }
      }
    } else {
      for (const cb of [...gw]) {
        try {
          cb(item.ev)
        } catch (e) {
          rethrow(e)
        }
      }
    }
  }
}
