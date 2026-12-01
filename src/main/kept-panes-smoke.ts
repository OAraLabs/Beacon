/**
 * kept-panes-smoke — conversations kept mounted off screen (@shared/kept-panes).
 *
 * WHY THIS EXISTS. Every session switch used to unmount the conversation you left. Coming back
 * rebuilt it from the history cache, re-ran ~15 REST reads, and lost everything that session had
 * streamed while it was off screen. MainView now keeps the few most recently left conversations
 * mounted, hidden, in the same keyed list as the visible panes. This smoke pins:
 *   1. the pure rules (who is kept, in what order, how many, and what is filtered out);
 *   2. the wiring that makes keeping work at all: ONE flat keyed list (a nested array per pane keys by
 *      position and remounts anyway), the kept pane hidden and inert, and ChatShell queueing a hidden
 *      pane's transcript frames and applying them IN ORDER when shown (none dropped).
 *
 *   npm run build && npm run smoke:kept-panes
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { KEPT_PANES_MAX, keptToRender, nextKept } from '@shared/kept-panes'

const ROOT = process.cwd()
const read = (rel: string): string => readFileSync(join(ROOT, rel), 'utf8')

let failures = 0
let checks = 0
function check(cond: boolean, label: string, detail?: string): void {
  checks++
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${detail !== undefined && !cond ? ` — ${detail}` : ''}`)
  if (!cond) failures++
}
// A crash partway through must read as INCOMPLETE, never as a pass.
const MIN_CHECKS = 24
process.on('uncaughtException', (e) => {
  console.error(`kept-panes: CRASHED at check ${checks + 1}: ${e instanceof Error ? e.message : String(e)}`)
  process.exitCode = 1
})
process.on('exit', () => {
  if (checks < MIN_CHECKS) {
    console.error(`kept-panes: only ${checks} of ${MIN_CHECKS} checks ran — INCOMPLETE`)
    process.exitCode = 1
  } else if (failures > 0) {
    console.error(`kept-panes: ${failures} failure(s)`)
    process.exitCode = 1
  } else {
    console.log(`kept-panes: ${checks} checks passed`)
  }
})
const eq = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)

console.log('\n[smoke] === 1. nextKept / keptToRender ===')
check(eq(nextKept([], ['a'], ['b']), ['a']), 'the session you leave is kept')
check(eq(nextKept(['a'], ['b'], ['c']), ['b', 'a']), 'the most recently left comes first')
check(eq(nextKept(['b', 'a'], ['c'], ['a']), ['c', 'b']), 'a kept session you return to leaves the kept list (it renders as a pane, once)')
check(eq(nextKept(['a'], [null], ['b']), ['a']), 'leaving Home keeps nothing new (Home is not a conversation)')
check(eq(nextKept([], ['a'], ['a']), []), 'no change of panes, nothing kept')
check(eq(nextKept(['x'], ['a', 'b'], ['a']), ['b', 'x']), 'closing a split pane keeps the conversation it closed')
check(eq(nextKept(['a'], ['b'], ['b', 'c']), ['a']), 'opening a second pane beside keeps what was kept')
check(eq(nextKept(['b', 'a'], ['a'], ['b']), ['a']), 'a switch to a kept session swaps it with the one you left')
check(eq(nextKept(['a', 'a', 'b'], ['c'], ['d']), ['c', 'a', 'b']), 'duplicates collapse')
{
  let kept: string[] = []
  let shown: (string | null)[] = ['s0']
  for (const next of ['s1', 's2', 's3', 's4', 's5', 's6']) {
    kept = nextKept(kept, shown, [next])
    shown = [next]
  }
  check(kept.length === KEPT_PANES_MAX, `the list is capped at ${KEPT_PANES_MAX}`, JSON.stringify(kept))
  check(eq(kept, ['s5', 's4', 's3', 's2']), 'the least recently left are dropped first', JSON.stringify(kept))
}
check(eq(nextKept(['a', 'b'], ['c'], ['d'], 2), ['c', 'a']), 'a custom cap is honoured')
const known = new Set(['a', 'b', 'c'])
check(eq(keptToRender(['a', 'b'], known, new Set(), ['c']), ['a', 'b']), 'known, not popped, not shown: rendered in kept order')
check(eq(keptToRender(['a', 'gone'], known, new Set(), ['c']), ['a']), 'a forgotten session (not in the list) is not rendered')
check(eq(keptToRender(['a', 'b'], known, new Set(['b']), ['c']), ['a']), 'a popped-out session is not kept here (one place at a time)')
check(eq(keptToRender(['a', 'c'], known, new Set(), ['c']), ['a']), 'a session on screen is never rendered twice')

console.log('\n[smoke] === 2. wiring ===')
const mv = read('src/renderer/src/components/MainView.tsx')
check(/if \(keep\.panes !== layout\.panes\) setKeep\(\{ panes: layout\.panes, kept: nextKept\(keep\.kept, keep\.panes, layout\.panes\) \}\)/.test(mv), 'MainView updates the kept list DURING render (an effect would commit one frame without it and unmount it)')
check(/\]\.flatMap\(\(\{ target, i, kept \}\) =>/.test(mv) && /\.\.\.keptPanes\.map\(/.test(mv), 'visible and kept panes render as ONE flat keyed list (a nested array per pane keys by position)')
check(!/layout\.panes\.map\(\(target, i\) => \{\s*\n\s*const focused/.test(mv), 'the old per-pane nested array is gone')
check(/className=\{kept \? 'pane is-kept'/.test(mv) && /inert=\{kept\}/.test(mv) && /aria-hidden=\{kept \|\| undefined\}/.test(mv), 'a kept pane is marked, inert and aria-hidden')
check(/const focused = !kept && i === layout\.focus/.test(mv), 'a kept pane is never the focused one (no voice, dock or Send to chat)')
check(/shown=\{!kept\}/.test(mv), 'ChatShell is told whether it is shown')
check(/sessionDrag && !kept \?/.test(mv), 'a kept pane is never a drop target')
const cs = read('src/renderer/src/components/ChatShell.tsx')
check(/if \(shownRef\.current\) setMessages\(\(prev\) => applyFrame\(prev, f\)\)\s*\n\s*else hiddenFrames\.current\.push\(f\)/.test(cs), 'a hidden pane QUEUES its transcript frames instead of dropping them')
check(/const queued = hiddenFrames\.current\s*\n\s*hiddenFrames\.current = \[\]\s*\n\s*setMessages\(\(prev\) => queued\.reduce\(applyFrame, prev\)\)/.test(cs), 'shown again, the queue is applied in arrival order, once')
check(/useLayoutEffect\(\(\) => \{\s*\n\s*shownRef\.current = shown/.test(cs), 'the queue drains in a layout effect (before paint, so the first frame shown is current)')
check(/if \(stickRef\.current && shownRef\.current\) stickToBottom\(\)/.test(cs), 'a hidden pane does not force a layout per frame to stick to the bottom')
check(/if \(shownRef\.current\) refreshArtifacts\(1_500\)\s*\n\s*else artifactsStale\.current = true/.test(cs), 'a hidden pane marks the artifact chips stale rather than refetching per tool')
const divider = read('src/renderer/src/components/PaneDivider.tsx')
check((divider.match(/:scope > \.pane:not\(\.is-kept\)/g) ?? []).length === 2, 'the pane-width maths ignores kept panes')
const css = read('src/renderer/src/styles.css')
check(/\.pane\.is-kept \{[^}]*position: absolute;[^}]*visibility: hidden;[^}]*pointer-events: none;/.test(css), 'the kept pane is out of flow, unseen and unclickable')
