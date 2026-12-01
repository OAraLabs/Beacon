/**
 * title-refresh-smoke — the refresh ~12 s after a finished turn that picks up its title
 * (@shared/title-refresh).
 *
 * WHY THIS EXISTS. The daemon writes a title after `done`. A single shared timer missed the second
 * session's: armed by the first done, it ignored the next one, so a title that landed after the first
 * pass was never read. One timer per session fixes that; this pins it with a fake clock.
 *
 *   npm run build && npm run smoke:title-refresh
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { TITLE_REFRESH_MS, TitleRefreshTimers, type TitleRefreshClock } from '@shared/title-refresh'

let failures = 0
let checks = 0
function check(cond: boolean, label: string, detail?: string): void {
  checks++
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${detail !== undefined && !cond ? ` — ${detail}` : ''}`)
  if (!cond) failures++
}
const MIN_CHECKS = 9
process.on('exit', () => {
  if (checks < MIN_CHECKS) {
    console.error(`title-refresh: only ${checks} of ${MIN_CHECKS} checks ran — INCOMPLETE`)
    process.exitCode = 1
  } else if (failures > 0) {
    console.error(`title-refresh: ${failures} failure(s)`)
    process.exitCode = 1
  } else console.log(`title-refresh: ${checks} checks passed`)
})

function fakeClock(): { clock: TitleRefreshClock; advance: (ms: number) => void; now: () => number } {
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
    now: () => now
  }
}

console.log('\n[smoke] === TitleRefreshTimers (fake clock) ===')
check(TITLE_REFRESH_MS === 12_000, 'the pass comes 12 s after done')
{
  const fc = fakeClock()
  const fired: [string, number][] = []
  const t = new TitleRefreshTimers(fc.clock, (sid) => fired.push([sid, fc.now()]))
  t.arm('A')
  fc.advance(5000)
  t.arm('B') // a second session finishes while A's pass is still waiting
  fc.advance(30_000)
  check(fired.length === 2, 'two sessions finishing 5 s apart get TWO passes (one shared timer gave one)', JSON.stringify(fired))
  check(fired[0]?.[0] === 'A' && fired[0]?.[1] === 12_000, "A's pass at 12 s", JSON.stringify(fired))
  check(fired[1]?.[0] === 'B' && fired[1]?.[1] === 17_000, "B's pass at 17 s, 12 s after B's own done", JSON.stringify(fired))
  check(t.pending === 0, 'nothing left waiting')
}
{
  const fc = fakeClock()
  const fired: number[] = []
  const t = new TitleRefreshTimers(fc.clock, () => fired.push(fc.now()))
  t.arm('A')
  fc.advance(3000)
  t.arm('A') // another turn in A finishes
  fc.advance(30_000)
  check(fired.length === 1 && fired[0] === 15_000, "a second done in the SAME session re-arms its pass to 12 s after the later done, once", JSON.stringify(fired))
}
{
  const fc = fakeClock()
  let n = 0
  const t = new TitleRefreshTimers(fc.clock, () => n++)
  t.arm('A'); t.arm('B'); t.dispose()
  fc.advance(60_000)
  check(n === 0 && t.pending === 0, 'dispose cancels every waiting pass (unmount leaves no timer)')
}
const mv = readFileSync(join(process.cwd(), 'src/renderer/src/components/MainView.tsx'), 'utf8')
check(/if \(f\.kind === 'done'\) titleRefresh\.arm\(f\.sessionId\)/.test(mv), "MainView arms the finished session's own timer on each done")
check(/titleRefresh\.dispose\(\)/.test(mv), 'and disposes them on unmount')
