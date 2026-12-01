// The session-list refresh's settings reads, batched.
//
// WHY. refreshSessions reads three settings rows per session (`viewed:`, `title:`, `pinned:`): as
// separate IPC round trips that is ~660 invokes at 220 sessions, every time the list refreshes.
// `settings:get-many` makes it one IPC and one `WHERE key IN (...)` query; this module is the pure
// half: which keys to ask for, and how to read the sparse answer back per session.
//
// THE SPARSE CONTRACT. getMany OMITS keys with no stored row. Absence reads as what the per-key get
// gave for it: null, and 0 for the watermark. A present-but-empty value ('') is not absence: the
// migrations clear a row by writing '', the per-key get returned '' for it, so it passes through.

/** The three settings keys one session's row needs, in a stable order. */
export function sessionSettingKeys(sessionId: string): [string, string, string] {
  return [`viewed:${sessionId}`, `title:${sessionId}`, `pinned:${sessionId}`]
}

/** The flat key list for a whole session list: one getMany argument. */
export function sessionSettingsBatch(sessionIds: readonly string[]): string[] {
  const out: string[] = []
  for (const id of sessionIds) out.push(...sessionSettingKeys(id))
  return out
}

/** One session's reads from the batch, exactly as the per-key reads gave them. */
export interface SessionSettingsView {
  /** Number(value ?? 0): 0 for no row, NaN for a corrupt one (as before). */
  viewed: number
  title: string | null
  /** The raw stored value; needsPinMigration decides, unchanged. */
  pinnedLocal: string | null
}

export function readSessionSettings(batch: Readonly<Record<string, string>>, sessionId: string): SessionSettingsView {
  return {
    viewed: Number(batch[`viewed:${sessionId}`] ?? 0),
    title: batch[`title:${sessionId}`] ?? null,
    pinnedLocal: batch[`pinned:${sessionId}`] ?? null
  }
}
