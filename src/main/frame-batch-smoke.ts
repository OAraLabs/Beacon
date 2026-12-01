/**
 * frame-batch-smoke — the coalescer between the daemon's frames and the windows (@shared/frame-batch).
 *
 * WHY THIS EXISTS. main used to send one IPC message per daemon frame; several sessions streaming
 * was hundreds a second. Frames now go out in one message per 50 ms window and the preload fans them
 * back out. If the batcher drops a frame, reorders one (between chat and gateway frames too), holds
 * an approval in a buffer, or the wiring quietly bypasses it, a transcript corrupts or an approval
 * waits, so both halves are pinned here:
 *   1. the pure batcher and the renderer-side delivery, with a FAKE clock (no sleeping);
 *   2. the wiring (source half): main pushes every frame through ONE batcher, keeps its own
 *      per-frame work at push time, flushes before any other broadcast; the preload fans out with
 *      one listener.
 *
 *   npm run build && npm run smoke:frame-batch
 */
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { FrameBatcher, deliverBatch, isUrgent, type FrameBatchClock, type StreamItem } from '@shared/frame-batch'
import type { ChatStreamFrame } from '@shared/ipc'
import type { GatewayEvent } from '@shared/gateway-events'

const ROOT = process.cwd()
const read = (rel: string): string => readFileSync(join(ROOT, rel), 'utf8')

let failures = 0
let checks = 0
function check(cond: boolean, label: string, detail?: string): void {
  checks++
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${detail !== undefined && !cond ? ` — ${detail}` : ''}`)
  if (!cond) failures++
}
const MIN_CHECKS = 40
process.on('uncaughtException', (e) => {
  console.error(`frame-batch: CRASHED at check ${checks + 1}: ${e instanceof Error ? e.message : String(e)}`)
  process.exitCode = 1
})
process.on('exit', () => {
  if (checks < MIN_CHECKS) {
    console.error(`frame-batch: only ${checks} of ${MIN_CHECKS} checks ran — INCOMPLETE`)
    process.exitCode = 1
  } else if (failures > 0) {
    console.error(`frame-batch: ${failures} failure(s)`)
    process.exitCode = 1
  } else {
    console.log(`frame-batch: ${checks} checks passed`)
  }
})
const eq = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)

function fakeClock(): { clock: FrameBatchClock; advance: (ms: number) => void; pending: () => number } {
  let now = 0
  let next = 1
  const timers = new Map<number, { due: number; cb: () => void }>()
  return {
    clock: {
      setTimeout: (cb, ms) => {
        const h = next++
        timers.set(h, { due: now + ms, cb })
        return h
      },
      clearTimeout: (h) => void timers.delete(h as number)
    },
    advance(ms) {
      const target = now + ms
      for (;;) {
        let hit: [number, { due: number; cb: () => void }] | null = null
        for (const e of timers) if (e[1].due <= target && (hit === null || e[1].due < hit[1].due)) hit = e
        if (!hit) break
        timers.delete(hit[0])
        now = hit[1].due
        hit[1].cb()
      }
      now = target
    },
    pending: () => timers.size
  }
}

console.log('\n[smoke] === 1. FrameBatcher (fake clock) ===')
{
  const fc = fakeClock()
  const out: number[][] = []
  const b = new FrameBatcher<number>({ flush: (x) => out.push(x), clock: fc.clock })
  b.push(1); b.push(2); b.push(3)
  check(out.length === 0, 'nothing goes out inside the window')
  fc.advance(49)
  check(out.length === 0, 'still buffered at 49 ms of 50')
  fc.advance(1)
  check(out.length === 1 && eq(out[0], [1, 2, 3]), 'ONE flush at 50 ms with every item, in push order', JSON.stringify(out))
  check(fc.pending() === 0, 'no timer left after the flush')
}
{
  const fc = fakeClock()
  const out: string[][] = []
  const b = new FrameBatcher<string>({ flush: (x) => out.push(x), clock: fc.clock })
  b.push('a'); fc.advance(50); b.push('b'); b.push('c'); fc.advance(50)
  check(eq(out, [['a'], ['b', 'c']]), 'consecutive windows neither mix nor repeat items', JSON.stringify(out))
}
{
  const fc = fakeClock()
  const out: number[][] = []
  const b = new FrameBatcher<number>({ flush: (x) => out.push(x), clock: fc.clock })
  b.push(1); fc.advance(50); fc.advance(5000)
  check(out.length === 1 && out.every((x) => x.length > 0), 'an idle stretch emits nothing, never an empty array')
  check(fc.pending() === 0, 'an idle batcher holds no timer')
}
{
  const fc = fakeClock()
  const out: number[][] = []
  const b = new FrameBatcher<number>({ flush: (x) => out.push(x), maxBuffer: 5, clock: fc.clock })
  for (let i = 0; i < 4; i++) b.push(i)
  check(out.length === 0, 'below the cap a burst waits for the window')
  b.push(4)
  check(out.length === 1 && out[0].length === 5, 'reaching the cap flushes at once')
  check(fc.pending() === 0, 'the cap flush cancels the window timer')
  fc.advance(100)
  check(out.length === 1, 'and nothing is emitted twice')
}
{
  const fc = fakeClock()
  const out: number[][] = []
  const b = new FrameBatcher<number>({ flush: (x) => out.push(x), urgent: (n) => n < 0, clock: fc.clock })
  b.push(1); b.push(2); b.push(-1)
  check(out.length === 1 && eq(out[0], [1, 2, -1]), 'an urgent item flushes AT ONCE, after everything queued before it (order kept)', JSON.stringify(out))
  check(fc.pending() === 0, 'the urgent flush cancels the window timer')
  b.push(3); fc.advance(50)
  check(eq(out[1], [3]), 'later items start a fresh window')
}
{
  const fc = fakeClock()
  const out: number[][] = []
  const b = new FrameBatcher<number>({ flush: (x) => out.push(x), clock: fc.clock })
  b.push(1); b.flushNow()
  check(eq(out, [[1]]) && fc.pending() === 0, 'flushNow emits the buffer and clears the timer')
  b.flushNow()
  check(out.length === 1, 'flushNow on an empty buffer emits nothing')
}
{
  const fc = fakeClock()
  const out: number[][] = []
  const b = new FrameBatcher<number>({ flush: (x) => out.push(x), clock: fc.clock })
  b.push(7); b.dispose()
  check(eq(out, [[7]]), 'dispose flushes what was buffered (quitting drops nothing)')
  b.dispose(); b.push(8); fc.advance(1000)
  check(out.length === 1 && fc.pending() === 0, 'dispose is idempotent and later pushes are ignored')
}
{
  const fc = fakeClock()
  const seen: number[] = []
  const b = new FrameBatcher<number>({ flush: (x) => seen.push(...x), maxBuffer: 64, urgent: (n) => n % 97 === 0, clock: fc.clock })
  for (let i = 0; i < 5000; i++) {
    b.push(i)
    if (i % 37 === 0) fc.advance(20)
  }
  fc.advance(100)
  check(seen.length === 5000, 'every one of 5000 items comes out exactly once across windows, caps and urgent flushes', `${seen.length}`)
  check(seen.every((v, i) => v === i), 'strict push order across every kind of flush')
}

console.log('\n[smoke] === 2. isUrgent ===')
const gw = (type: string): StreamItem => ({ c: 'gw', ev: { type, payload: {} } as GatewayEvent })
const chat = (f: ChatStreamFrame): StreamItem => ({ c: 'chat', f })
check(isUrgent(gw('approval_pending')), 'an approval_pending frame is urgent')
check(isUrgent(gw('approval_resolved')), 'an approval_resolved frame is urgent')
check(!isUrgent(gw('agent_progress')) && !isUrgent(gw('tool_call_start')), 'ordinary gateway frames are coalesced')
check(!isUrgent(chat({ kind: 'delta', sessionId: 's', messageId: 'm', content: 'x' })), 'a chat delta is coalesced')

console.log('\n[smoke] === 3. deliverBatch (the preload half) ===')
{
  const log: string[] = []
  const chatSubs = new Set<(f: ChatStreamFrame) => void>([(f) => log.push(`A:${f.kind}`), (f) => log.push(`B:${f.kind}`)])
  const gwSubs = new Set<(ev: GatewayEvent) => void>([(ev) => log.push(`G:${ev.type}`)])
  const items: StreamItem[] = [
    chat({ kind: 'delta', sessionId: 's', messageId: 'm', content: '1' }),
    gw('tool_call_start'),
    chat({ kind: 'tool_start', sessionId: 's', callId: 'c', toolName: 't', inputs: {} }),
    chat({ kind: 'done', sessionId: 's', messageId: 'm' })
  ]
  deliverBatch(items, chatSubs, gwSubs, () => undefined)
  check(eq(log, ['A:delta', 'B:delta', 'G:tool_call_start', 'A:tool_start', 'B:tool_start', 'A:done', 'B:done']), 'frames reach subscribers item by item in arrival order, chat and gateway interleaved exactly', JSON.stringify(log))
}
{
  const got: string[] = []
  const errors: unknown[] = []
  const chatSubs = new Set<(f: ChatStreamFrame) => void>([
    (f) => {
      if (f.kind === 'delta' && f.content === 'boom') throw new Error('subscriber bug')
    },
    (f) => got.push(f.kind === 'delta' ? f.content : f.kind)
  ])
  deliverBatch(
    [chat({ kind: 'delta', sessionId: 's', messageId: 'm', content: 'boom' }), chat({ kind: 'delta', sessionId: 's', messageId: 'm', content: 'after' })],
    chatSubs,
    new Set(),
    (e) => errors.push(e)
  )
  check(eq(got, ['boom', 'after']), 'a subscriber that throws does not cost anyone else this frame or any later one', JSON.stringify(got))
  check(errors.length === 1, 'and its error is still surfaced (rethrown, not swallowed)')
}
{
  const got: string[] = []
  const chatSubs = new Set<(f: ChatStreamFrame) => void>()
  const late = (f: ChatStreamFrame): void => void got.push(`late:${f.kind}`)
  const first = (f: ChatStreamFrame): void => {
    got.push(`first:${f.kind}`)
    chatSubs.delete(first)
    chatSubs.add(late)
  }
  chatSubs.add(first)
  deliverBatch([chat({ kind: 'done', sessionId: 's', messageId: 'm' }), chat({ kind: 'error', sessionId: 's', message: 'x' })], chatSubs, new Set(), () => undefined)
  check(eq(got, ['first:done', 'late:error']), 'subscribing or unsubscribing mid-batch takes effect from the next frame, as with one message per frame', JSON.stringify(got))
}

console.log('\n[smoke] === 4. wiring (source half) ===')
const main = read('src/main/index.ts')
check(/const streamBatcher = new FrameBatcher<StreamItem>\(\{\s*flush: \(items\) => broadcast\(IPC\.STREAM_BATCH, items\),\s*urgent: isUrgent,/.test(main), 'main has ONE batcher for both kinds, flushing to STREAM_BATCH, with approvals urgent')
check(/function onStreamFrame\(f: ChatStreamFrame\): void \{[\s\S]{0,400}?streamBatcher\.push\(\{ c: 'chat', f \}\)/.test(main), 'chat frames go through the batcher')
check(/streamBatcher\.push\(\{ c: 'gw', ev \}\)\s*\n\s*maybeNotifyTask\([^\n]*\n\s*handleApprovalFrame\(/.test(main), "main's notification and approval handling still run per gateway frame, at push time")
check(!/broadcast\(IPC\.(CHAT_STREAM|GATEWAY_EVENT)/.test(main) && !/IPC\.(CHAT_STREAM|GATEWAY_EVENT)\b/.test(read('src/shared/ipc.ts')), 'no per-frame broadcast remains (the old channels are gone)')
check(/if \(channel !== IPC\.STREAM_BATCH\) streamBatcher\.flushNow\(\)/.test(main), 'any other broadcast flushes the frames queued before it (main-to-window order kept)')
check(/streamBatcher\.dispose\(\)/.test(main), 'quitting flushes what is buffered')
const notifyIdx = main.indexOf('notify(`Prometheus')
check(notifyIdx > main.indexOf("streamBatcher.push({ c: 'chat', f })") && notifyIdx < main.indexOf("streamBatcher.push({ c: 'chat', f })") + 1500, 'the reply notification is raised in onStreamFrame itself, per frame')
// Direct sends skip broadcast(), so each flushes the queued frames itself (nothing overtakes them).
check(/streamBatcher\.flushNow\(\)\s*\n[^\n]*webContents\.send\(IPC\.CONNECTION_STATUS_CHANGED/.test(main), 'the status sent on page load flushes queued frames first')
check(/streamBatcher\.flushNow\(\)[^\n]*\n[^\n]*webContents\.send\(IPC\.SESSION_SWITCH/.test(main), 'the switch sent when a session window closes flushes queued frames first')
check(/beforeSend: \(\) => streamBatcher\.flushNow\(\)/.test(main) && /deps\.beforeSend\?\.\(\)\s*\n[^\n]*webContents\.send\(IPC\.SESSION_WINDOW_CLOSING\)/.test(read('src/main/session-windows.ts')), "a session window's close request flushes queued frames first")
// Probes that inject frames must use the shipped channel, or their checks pass on frames nobody hears.
{
  const stale = readdirSync(join(ROOT, 'scripts')).filter((f) => /\.(mjs|js|cjs)$/.test(f)).filter((f) => /webContents\.send\(\s*['"`](chat:stream|gateway:event)['"`]/.test(read(`scripts/${f}`)))
  check(stale.length === 0, 'no probe sends frames on the removed chat:stream / gateway:event channels', stale.join(', '))
}
const preload = read('src/preload/index.ts')
check((preload.match(/ipcRenderer\.on\(IPC\.STREAM_BATCH/g) ?? []).length === 1, 'the preload walks each batch with ONE listener (two would put every chat frame ahead of every gateway frame)')
check(/deliverBatch\(items, chatSubs, gwSubs,/.test(preload), 'and delivers it with the smoke-pinned deliverBatch')
check(/onStream: \(cb: \(f: ChatStreamFrame\) => void\) => \{\s*chatSubs\.add\(cb\)/.test(preload) && /onGateway: \(cb: \(ev: GatewayEvent\) => void\) => \{\s*gwSubs\.add\(cb\)/.test(preload), 'the renderer-facing subscriptions are still one frame per call')
