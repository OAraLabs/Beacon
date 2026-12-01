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
import { KEPT_PANES_MAX, QUEUED_KINDS, enqueueHiddenFrame, keptToRender, mergeHistoryKeepingLive, nextKept, type QueuedFrame } from '@shared/kept-panes'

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
const MIN_CHECKS = 62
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
check(eq(keptToRender(['a', 'b'], known, new Set(), ['c'], 'b'), ['a']), 'a session being popped out is not kept (its pane unmounts and writes its draft before the window opens)')

console.log('\n[smoke] === 1b. the hidden frame queue ===')
type F = { kind: string; sessionId?: string; messageId?: string; content?: string; callId?: string }
{
  const q: QueuedFrame<F>[] = []
  for (let i = 0; i < 1000; i++) enqueueHiddenFrame(q, { kind: 'delta', sessionId: 's', messageId: 'm1', content: `${i},` }, i)
  check(q.length === 1, 'a thousand deltas of one message queue as ONE frame (bounded)', `${q.length}`)
  check(q[0].f.content === Array.from({ length: 1000 }, (_, i) => `${i},`).join(''), 'with their text concatenated in arrival order, exactly')
  check(q[0].at === 0, 'the merged frame keeps the time the first one arrived')
  enqueueHiddenFrame(q, { kind: 'progress', sessionId: 's' }, 1001)
  enqueueHiddenFrame(q, { kind: 'compaction', sessionId: 's' }, 1002)
  enqueueHiddenFrame(q, { kind: 'command_done', sessionId: 's' }, 1003)
  check(q.length === 1, 'frames the transcript ignores (progress, compaction, command_done) are not queued')
  enqueueHiddenFrame(q, { kind: 'tool_start', sessionId: 's', callId: 'c' }, 2000)
  enqueueHiddenFrame(q, { kind: 'delta', sessionId: 's', messageId: 'm1', content: 'after-tool' }, 2001)
  enqueueHiddenFrame(q, { kind: 'delta', sessionId: 's', messageId: 'm2', content: 'other' }, 2002)
  enqueueHiddenFrame(q, { kind: 'done', sessionId: 's', messageId: 'm2' }, 2003)
  check(eq(q.map((x) => x.f.kind), ['delta', 'tool_start', 'delta', 'delta', 'done']), 'a delta after another frame, or for another message, is NOT merged across it (order kept)', JSON.stringify(q.map((x) => x.f.kind)))
  check(q[1].at === 2000, 'each queued frame carries when it arrived (tool durations stay true on replay)')
}
{
  type M = { key: string; rowId: number | null; role: string; pending?: boolean; content: string | { type: 'text' | 'toolCall'; text?: string; id?: string }[] }
  const hist: M[] = [
    { key: '1', rowId: 1, role: 'user', content: 'hi' },
    { key: '2', rowId: 2, role: 'assistant', content: [{ type: 'text', text: 'an old reply' }, { type: 'toolCall', id: 'done-call' }] }
  ]
  const merge = (h: M[], c: M[]): string[] => (mergeHistoryKeepingLive(h as never, c as never) as M[]).map((m) => m.key)
  const live: M[] = [
    { key: 'u-echo', rowId: null, role: 'user', content: 'typed', pending: true },
    { key: 'asst-9', rowId: null, role: 'assistant', pending: true, content: 'streaming so far' }
  ]
  const merged = mergeHistoryKeepingLive(hist as never, live as never) as M[]
  check(eq(merged.map((m) => m.key), ['1', '2', 'asst-9']), 'history load: history, then the reply still streaming', JSON.stringify(merged.map((m) => m.key)))
  check(merged[2].content === 'streaming so far', 'the streaming reply keeps the text that arrived before history did')
  check(eq(merge(hist, [{ key: '2', rowId: null, role: 'assistant', pending: true, content: 'x' }]), ['1', '2']), 'a live row whose key history already has is not added twice')
  check(eq(merge(hist, []), ['1', '2']), 'nothing live: exactly history')
  // A reply that FINISHED while history was in flight: the cache gets it only from the reconcile its
  // done starts, so history can lack it. It must survive, re-keyed (rowid above history's) or not.
  check(eq(merge(hist, [{ key: '3', rowId: 3, role: 'assistant', content: 'finished meanwhile' }]), ['1', '2', '3']), 'a finished reply re-keyed to a rowid history does not hold yet is kept')
  check(eq(merge(hist, [{ key: 'asst-10', rowId: null, role: 'assistant', pending: false, content: 'finished, no rowid' }]), ['1', '2', 'asst-10']), 'a finished reply with no rowid that history lacks is kept')
  check(eq(merge(hist, [{ key: 'asst-11', rowId: null, role: 'assistant', pending: false, content: [{ type: 'text', text: 'an old reply' }] }]), ['1', '2']), 'a rowid-less reply whose text history already holds is not added twice')
  check(eq(merge(hist, [{ key: '1x', rowId: 1, role: 'assistant', content: 'older' }]), ['1', '2']), 'a live row with a rowid history has passed is history\'s to say')
  // The running turn's tool cards: keyed tool-<callId>, dropped before, so their tool_end found nothing.
  check(eq(merge(hist, [{ key: 'tool-c7', rowId: null, role: 'tool', content: [{ type: 'toolCall', id: 'c7' }] }]), ['1', '2', 'tool-c7']), "a live tool card from the running turn is kept")
  check(eq(merge(hist, [{ key: 'tool-done-call', rowId: null, role: 'tool', content: [{ type: 'toolCall', id: 'done-call' }] }]), ['1', '2']), 'a tool card whose call history already carries is not added twice')
}
{
  // QUEUED_KINDS must be exactly the kinds ChatShell's reducer acts on: one more and nothing breaks,
  // one fewer and a hidden pane silently loses that kind of frame.
  const cs0 = read('src/renderer/src/components/ChatShell.tsx')
  const body = cs0.slice(cs0.indexOf('function applyFrame('), cs0.indexOf('export function ChatShell('))
  const cases = [...body.matchAll(/^    case '([a-z_]+)'/gm)].map((m) => m[1]).sort()
  check(eq(cases, [...QUEUED_KINDS].sort()), "QUEUED_KINDS matches the transcript reducer's own cases", `${JSON.stringify(cases)} vs ${JSON.stringify([...QUEUED_KINDS].sort())}`)
}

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
check(/if \(shownRef\.current\) setMessages\(\(prev\) => applyFrame\(prev, f\)\)\s*\n\s*else enqueueHiddenFrame\(hiddenFrames\.current, f, Date\.now\(\)\)/.test(cs), 'a hidden pane QUEUES its transcript frames (merged) instead of dropping them')
check(/const queued = hiddenFrames\.current\s*\n\s*hiddenFrames\.current = \[\]\s*\n\s*setMessages\(\(prev\) => update\(queued\.length > 0 \? queued\.reduce\(\(m, q\) => applyFrame\(m, q\.f, q\.at\), prev\) : prev\)\)/.test(cs), 'writeMessages applies the queue first, in arrival order, with each frame\'s arrival time')
check(/if \(hiddenFrames\.current\.length > 0\) writeMessages\(\(prev\) => prev\)/.test(cs), 'shown again, the queue is drained')
check((cs.match(/setMessages\(/g) ?? []).length === 3, 'setMessages is called in exactly three places: writeMessages, replaceMessages and the live frame (every other write drains the queue first)', `${(cs.match(/setMessages\(/g) ?? []).length}`)
check(/setMessages\(\(prev\) => mergeHistoryKeepingLive\(rows, queued\.reduce\(\(m, q\) => applyFrame\(m, q\.f, q\.at\), prev\)\)\)/.test(cs) && /replaceMessages\(coalesceToolResults\(rows\.map\(fromHistory\)\)\)\s*\n\s*setHistoryLoaded\(true\)/.test(cs), 'a history load treats a hidden pane exactly like a visible one: queue applied, then history plus the reply still streaming (no lost text, no second copy)')
check(/const dup = fin\.key !== next\[idx\]\.key \? next\.findIndex\(\(m, i\) => i !== idx && m\.key === fin\.key\) : -1/.test(cs) && /next\.splice\(idx, 1\)/.test(cs), "a done whose reply history already holds drops the streamed copy (never two rows with one key)")
check(/if \(!el \|\| !shownRef\.current\) return\s*\n\s*lastScrollTop\.current = el\.scrollTop/.test(cs), 'the scroll position is recorded only while shown (a moved hidden node resets to 0)')
check(/el\.scrollTop = lastScrollTop\.current/.test(cs) && /if \(a && row\) el\.scrollTop \+= row\.getBoundingClientRect\(\)\.top - el\.getBoundingClientRect\(\)\.top - a\.offset/.test(cs), 'shown again and not following the bottom, the view returns to the same message at the same offset')
check(/if \(!shown && readAloud && speechOk\) window\.speechSynthesis\.cancel\(\)/.test(cs), 'read-aloud stops when the pane is kept off screen')
{
  const speak = cs.slice(cs.indexOf('// Speak the newest FINISHED assistant reply'), cs.indexOf('// Publish the newest FINISHED reply'))
  check(/if \(!shown\) return\s*\n\s*const last = /.test(speak) && speak.indexOf('if (!shown) return') < speak.indexOf('spokenKeyRef.current = last.key') && /\}, \[readAloud, rendered, speechOk, shown\]\)/.test(speak), 'a hidden pane never starts reading aloud and marks nothing spoken (the reply is read once shown)')
}
check(/startTs: now/.test(cs) && /endTs: now/.test(cs) && !/startTs: Date\.now\(\)/.test(cs.slice(0, cs.indexOf('export function ChatShell('))), 'the reducer stamps tool rows with the frame\'s arrival time')
check(/onJumpHandled\?\.\(\) \/\/ consumed/.test(cs) && /jumpTo=\{jump && jump\.sessionId === target \? jump : null\}/.test(mv) && /const onJumpHandled = useCallback\(\(\) => setJump\(null\), \[\]\)/.test(mv), 'a search jump is passed as the same object and cleared once taken (a kept pane cannot re-land it every render)')
check(/keptToRender\(keep\.kept, knownIds, popped, layout\.panes, popping\)/.test(mv) && /else setPopping\(id\)/.test(mv), 'popping out never races a kept pane: it is excluded while popping, and the window opens after its unmount')
for (const f of ['ToolsetsChip', 'WorkFolderChip', 'GitMark']) {
  const src = read(`src/renderer/src/components/${f}.tsx`)
  check(/if \(e\.key !== 'Escape'\) return[\s\S]{0,260}?if \(button\.current\?\.closest\('\[inert\]'\)\) return void [^\n]+\n\s*e\.stopPropagation\(\)/.test(src), `${f}: a menu left open in a kept (inert) pane does not swallow Esc`)
}
check(/useLayoutEffect\(\(\) => \{\s*\n\s*shownRef\.current = shown/.test(cs), 'the queue drains in a layout effect (before paint, so the first frame shown is current)')
check(/if \(stickRef\.current && shownRef\.current\) stickToBottom\(\)/.test(cs), 'a hidden pane does not force a layout per frame to stick to the bottom')
check(/if \(shownRef\.current\) refreshArtifacts\(1_500\)\s*\n\s*else artifactsStale\.current = true/.test(cs), 'a hidden pane marks the artifact chips stale rather than refetching per tool')
const divider = read('src/renderer/src/components/PaneDivider.tsx')
check((divider.match(/:scope > \.pane:not\(\.is-kept\)/g) ?? []).length === 2, 'the pane-width maths ignores kept panes')
const css = read('src/renderer/src/styles.css')
check(/\.pane\.is-kept \{[^}]*position: absolute;[^}]*visibility: hidden;[^}]*pointer-events: none;/.test(css), 'the kept pane is out of flow, unseen and unclickable')
