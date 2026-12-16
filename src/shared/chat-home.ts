// Chat home / landing logic (pure — no React, no DOM) so the renderer and the headless chat-home
// smoke share one source of truth. The Chat surface's "active target" is either a session id (a
// conversation is open) or null (the Home/landing — no real conversation). Launch restores the last
// session if it still exists, else shows Home; typing the first message on Home mints a session
// (the existing newChat → POST /api/sessions) and sends that message into it.

/** What the Chat surface is showing: a session id, or null = the Home/landing. */
export type ChatTarget = string | null

/** The Home/landing target (no active conversation). */
export const HOME: ChatTarget = null

/** Settings-store key holding the last real session id, for launch-restore (renderer-only, no IPC).
 *  Versioned so the persisted shape can evolve. */
export const LAST_SESSION_KEY = 'session:last:v1'

/** Settings-store key remembering that the user dismissed the "3 things to try first" strip on ChatHome. */
export const FIRST_RUN_STRIP_DISMISSED_KEY = 'chathome:first-run-dismissed:v1'

export type FirstRunTryItem =
  | { id: string; title: string; detail: string; cta: string; kind: 'prompt'; prompt: string }
  | { id: string; title: string; detail: string; cta: string; kind: 'config'; tab: 'connectors' | 'cron' }

/** Three concrete first-run actions shown on ChatHome for new users until dismissed or past 2 chats. */
export const FIRST_RUN_TRY_ITEMS: readonly FirstRunTryItem[] = [
  {
    id: 'try-task',
    title: 'Ask it to inspect your workspace',
    detail: 'See Prometheus use real tools on your machine — pre-fills the box for you to edit or send.',
    cta: 'Fill prompt',
    kind: 'prompt',
    prompt: "Look at what's in my workspace and suggest three useful things we can tackle today."
  },
  {
    id: 'connect-app',
    title: 'Connect an app',
    detail: 'Add Notion, Linear, GitHub, or Gmail from the Connector Gallery.',
    cta: 'Open Connectors',
    kind: 'config',
    tab: 'connectors'
  },
  {
    id: 'add-routine',
    title: 'Schedule a routine',
    detail: 'Turn on nightly database snapshots, weekly health checks, or a daily briefing.',
    cta: 'Open Routines',
    kind: 'config',
    tab: 'cron'
  }
] as const

/** Whether ChatHome should show the dismissible "3 things to try first" strip.
 *  Never flashes before settings load, never returns after dismissal, never nags returning users
 *  (> 2 existing chats), and stays hidden on limited/approved devices that cannot open Config. Pure. */
export function showFirstRunStrip(input: {
  dismissedRaw: string | null | undefined
  loaded: boolean
  sessionCount: number
  limited: boolean
}): boolean {
  if (!input.loaded) return false
  if (input.dismissedRaw === '1') return false
  if (input.limited) return false
  return input.sessionCount <= 2
}

/** Launch resolution: restore the persisted last session IFF it still exists in the live list;
 *  otherwise Home. Covers first-run (no persisted id), no-session, and a stale/forgotten id. Pure. */
export function resolveLaunchTarget(
  persistedId: string | null | undefined,
  sessionIds: readonly string[]
): ChatTarget {
  return persistedId && sessionIds.includes(persistedId) ? persistedId : HOME
}

/** True when the surface is on the Home/landing (no conversation open). */
export function isHome(target: ChatTarget): boolean {
  return target === null
}

/** Orchestrates "type a first message on Home → start a conversation": trim-guard, mint a session
 *  (the existing newChat path), focus it, and hand the first message off to be sent INTO that new
 *  session. Deps are injected so this is unit-testable headlessly and free of React/DOM. Returns the
 *  minted session id, or null if the text was empty or creation failed (caller stays on Home).
 *
 *  The send itself is delegated to the conversation view (which owns the optimistic echo + idempotent
 *  client id and, crucially, has its stream subscription live before sending) — so `stageInitial`
 *  records "this session's first message" rather than firing a send that could race the subscription. */
export async function beginFromHome(
  rawText: string,
  deps: {
    createSession: () => Promise<string | null>
    open: (id: string) => void
    stageInitial: (id: string, text: string) => void
  }
): Promise<string | null> {
  const text = rawText.trim()
  if (!text) return null
  const id = await deps.createSession()
  if (!id) return null
  deps.open(id)
  deps.stageInitial(id, text)
  return id
}
