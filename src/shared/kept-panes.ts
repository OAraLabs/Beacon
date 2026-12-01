import type { ContentPart } from './parts'
// Conversations kept alive off screen.
//
// WHY. Each conversation pane is a ChatShell keyed by its session. Switching sessions used to
// unmount the one you left and mount the one you picked, so coming back to a session meant a fresh
// mount: its transcript rebuilt from the history cache, a fresh history reconcile and ~15 REST
// reads (model, profile, workspace, toolsets, fork, artifacts...), and, worst, everything that
// session STREAMED while it was off screen was gone, because nothing was listening for it. The
// reply came back as a bubble holding only the text that arrived after you returned.
//
// The fix keeps the few conversations you left most recently mounted, hidden, in the same keyed
// list as the visible panes. React matches by key, so a session moving between "shown" and "kept"
// keeps its component: its stream subscription, its transcript, its scroll and its draft.
//
// Pure (no DOM) so kept-panes-smoke can pin the rules:
//   - a session that LEAVES the panes goes to the front of the kept list;
//   - a session on screen is never in the kept list (it renders as a pane, once);
//   - the list holds at most `max`, dropping the least recently left;
//   - what renders is filtered against the live session list (a forgotten session is dropped) and
//     the popped-out set (a conversation lives in one place at a time).

/** How many off-screen conversations stay mounted. Each one is a live ChatShell listening to its own
 *  frames; four covers flipping between a handful of running sessions without holding dozens. */
export const KEPT_PANES_MAX = 4

/** The kept list after the panes changed from `prevShown` to `shown`. */
export function nextKept(
  prev: readonly string[],
  prevShown: readonly (string | null)[],
  shown: readonly (string | null)[],
  max: number = KEPT_PANES_MAX
): string[] {
  const on = new Set(shown.filter((id): id is string => id !== null))
  const leaving = prevShown.filter((id): id is string => id !== null && !on.has(id))
  const out: string[] = []
  for (const id of [...leaving, ...prev]) {
    if (on.has(id) || out.includes(id)) continue
    out.push(id)
    if (out.length >= max) break
  }
  return out
}

/** The kept sessions to actually render: still known, not popped out or being popped out, not on
 *  screen. `popping` is the session on its way to its own window: its pane must unmount (that is
 *  what writes its draft) BEFORE the window opens and reads the draft. */
export function keptToRender(
  kept: readonly string[],
  known: ReadonlySet<string>,
  popped: ReadonlySet<string>,
  shown: readonly (string | null)[],
  popping: string | null = null
): string[] {
  const on = new Set(shown)
  return kept.filter((id) => known.has(id) && !popped.has(id) && id !== popping && !on.has(id))
}

// ── the hidden pane's frame queue ────────────────────────────────────────────────────────────────
// A kept pane does not re-render its transcript per frame; ChatShell queues the frames and applies
// them, in order, when it is shown. Two rules keep that queue small and the replay exact:
//   - only frames the transcript reducer acts on are queued (QUEUED_KINDS: ChatShell's applyFrame
//     returns the list unchanged for every other kind, so dropping them changes nothing);
//   - a delta right after a delta for the same message is merged into it. Applying the merged delta
//     gives the same row as applying both (the reducer appends a delta's text to its message), so a
//     long hidden reply is one queued frame, not thousands.
// Each entry keeps the time it ARRIVED: the reducer stamps tool rows with it (durations), and a
// replay must not stamp them all with the moment the pane came back.

/** A frame waiting in a hidden pane's queue, with when it arrived. */
export interface QueuedFrame<F> {
  f: F
  at: number
}

/** The frame kinds the transcript reducer (ChatShell applyFrame) acts on. kept-panes-smoke checks
 *  this against the reducer's own cases. */
export const QUEUED_KINDS: ReadonlySet<string> = new Set(['message', 'delta', 'done', 'tool_start', 'tool_end', 'error'])

type DeltaLike = { kind: 'delta'; sessionId: string; messageId: string; content: string }

/** Add one frame to a hidden pane's queue (in place), merging consecutive deltas of one message. */
export function enqueueHiddenFrame<F extends { kind: string }>(queue: QueuedFrame<F>[], f: F, at: number): void {
  if (!QUEUED_KINDS.has(f.kind)) return
  const last = queue[queue.length - 1]
  if (f.kind === 'delta' && last && last.f.kind === 'delta') {
    const a = last.f as unknown as DeltaLike
    const b = f as unknown as DeltaLike
    if (a.sessionId === b.sessionId && a.messageId === b.messageId) {
      last.f = { ...a, content: a.content + b.content } as unknown as F
      return
    }
  }
  queue.push({ f, at })
}

/** The rows a merge reads. Structural, so the smoke can build them literally. */
export interface MergeableRow {
  key: string
  rowId: number | null
  role: string
  pending?: boolean
  content: string | ContentPart[]
}

const textOf = (c: string | ContentPart[]): string =>
  typeof c === 'string' ? c.trim() : c.filter((p) => p.type === 'text').map((p) => p.text ?? '').join('\n\n').trim()

/** What a transcript holds after a wholesale load from history (the mount's read, a jump's backfill).
 *
 * History is the truth for everything it holds, but it can lag the live rows: HISTORY_FETCH answers
 * from the cache, and the cache only gets a finished reply from the reconcile that reply's `done`
 * starts. So a load can land without the turn that is running, or that just ended. Replacing wholesale
 * dropped those rows: streamed text, a reply that finished while history was in flight, the running
 * turn's tool cards (whose `tool_end` then found nothing). Kept on top of history, in order, each only
 * if history does not already have it:
 *   - an assistant row with no durable rowid (streaming, or finished without one), unless history holds
 *     an assistant reply with the same text (a `done` without a rowid cannot be matched by key);
 *   - an assistant row whose rowid is above everything history holds (finished and re-keyed, not yet
 *     in the cache);
 *   - a live tool card (`tool-<callId>`) whose call history does not carry in any row.
 * Everything else live (older rows, user echoes) is history's to say. */
export function mergeHistoryKeepingLive<M extends MergeableRow>(history: readonly M[], current: readonly M[]): M[] {
  const have = new Set(history.map((m) => m.key))
  let maxRow = -Infinity
  const replies = new Set<string>()
  const calls = new Set<string>()
  for (const m of history) {
    if (m.rowId !== null && m.rowId > maxRow) maxRow = m.rowId
    if (m.role === 'assistant') replies.add(textOf(m.content))
    if (Array.isArray(m.content)) for (const p of m.content) if (p.type === 'toolCall' && p.id) calls.add(p.id)
  }
  const live = current.filter((m) => {
    if (have.has(m.key)) return false
    if (m.role === 'assistant') {
      if (m.rowId === null) return m.pending === true || !replies.has(textOf(m.content))
      return m.rowId > maxRow
    }
    if (m.role === 'tool' && m.key.startsWith('tool-')) return !calls.has(m.key.slice('tool-'.length))
    return false
  })
  return live.length > 0 ? [...history, ...live] : [...history]
}
