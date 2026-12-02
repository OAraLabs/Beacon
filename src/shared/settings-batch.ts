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

/** The most keys one `settings:get-many` call takes; main refuses more (src/main/ipc.ts). */
export const SETTINGS_BATCH_MAX = 5000

/** Read any number of keys through getMany, in calls of at most `max` keys, merged. A list longer
 *  than one call allows (over 1666 sessions at three keys each) is split, never refused: a refusal
 *  the caller turns into {} would read as "no settings" and drop every watermark, title and pin.
 *  A failed call still rejects, as it did before, so the caller decides what a failure means. */
export async function readSettingsChunked(
  keys: readonly string[],
  getMany: (keys: string[]) => Promise<Record<string, string>>,
  max: number = SETTINGS_BATCH_MAX
): Promise<Record<string, string>> {
  const out: Record<string, string> = {}
  for (let i = 0; i < keys.length; i += max) Object.assign(out, await getMany(keys.slice(i, i + max)))
  return out
}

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
