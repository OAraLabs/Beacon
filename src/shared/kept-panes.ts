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

/** The kept sessions to actually render: still known, not popped out, not on screen. */
export function keptToRender(
  kept: readonly string[],
  known: ReadonlySet<string>,
  popped: ReadonlySet<string>,
  shown: readonly (string | null)[]
): string[] {
  const on = new Set(shown)
  return kept.filter((id) => known.has(id) && !popped.has(id) && !on.has(id))
}
