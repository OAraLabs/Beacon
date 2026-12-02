// Soul — GET /api/soul (Prometheus 0.9.21+): the persona (SOUL.md) the daemon puts into every prompt, for the
// owner to read, and (Prometheus PR 986, PUT /api/soul) for the owner to change. A Prometheus that can save it says so by
// sending `rev` with every read (the sha256 of the file's bytes; "" when there is no file yet); one that predates the write
// route sends no `rev`, and the tab stays read-only there, as it was.
//
// What the daemon says about the FILE comes as a status, and four of them are not failures but true statements about
// the persona, so the view shows them instead of "couldn't load":
//
//   404 {"error":"not_found"}           the route is there and there is no SOUL.md yet
//   409 {"error":"not_a_regular_file"}  SOUL.md is a link; the daemon opens it without following one
//   413 {"error":"too_large","limit":N} over the daemon's cap, refused unread
//   503 {"error":"unreadable"}          there, and the daemon cannot read it
//
// And one that looks like the first and is not: a Prometheus that predates the route answers it as it answers any path
// it has never heard of, FastAPI's 404 {"detail":"Not Found"}. Told by its BODY, never by the status alone: a client that
// read the status would tell every older daemon "you have no persona file", which is exactly what it would be wrong about.
// Anything else (a 403, no answer, a body that is not what the daemon sends) stays an error, with a retry.

export const SOUL_PATH = '/api/soul'

export interface SoulDocument {
  content: string
  bytes: number
  /** Epoch seconds: the file's modification time. */
  modifiedAt: number
  /** The file's revision (lowercase hex sha256 of its bytes): what a save names as `base_rev`. null from a Prometheus
   *  that cannot save it. */
  rev: string | null
}

export type SoulAnswer =
  | { kind: 'document'; document: SoulDocument }
  /** `rev` is "" when this Prometheus can create one, null when it cannot (it predates the write route). */
  | { kind: 'noPersona'; rev: string | null }
  | { kind: 'daemonTooOld' }
  | { kind: 'linked' }
  | { kind: 'tooLarge'; limit: number | null }
  | { kind: 'unreadable' }
  /** 401 or 403: the daemon will not show this device its persona (a revoked key, or a device that may only chat). Trying again changes nothing. */
  | { kind: 'refused' }
  /** Something that is not a statement about the file: the view says so and offers to try again. */
  | { kind: 'failed' }

/** The 200 body. `failed` when it is not what the daemon sends. */
export function parseSoul(body: unknown): SoulAnswer {
  if (!body || typeof body !== 'object') return { kind: 'failed' }
  const b = body as Record<string, unknown>
  const { content, bytes, modified_at: at } = b
  if (typeof content !== 'string') return { kind: 'failed' }
  if (typeof bytes !== 'number' || !Number.isInteger(bytes) || bytes < 0) return { kind: 'failed' }
  if (typeof at !== 'number' || !Number.isFinite(at) || at < 0) return { kind: 'failed' }
  return { kind: 'document', document: { content, bytes, modifiedAt: at, rev: isRev(b.rev) ? b.rev : null } }
}

/** The answer a failed read stands for. `message` is the error as the bridge throws it ("HTTP 404: GET /api/soul — {body}"). */
export function soulFromError(err: unknown): SoulAnswer {
  const message = err instanceof Error ? err.message : String(err)
  const m = /HTTP (\d{3}): GET \/api\/soul(?:\s|—|-)+([\s\S]*)$/.exec(message)
  if (!m) return { kind: 'failed' }
  const status = Number(m[1])
  if (status === 401 || status === 403) return { kind: 'refused' }
  let obj: Record<string, unknown> | null = null
  try {
    const parsed: unknown = JSON.parse(m[2].trim())
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) obj = parsed as Record<string, unknown>
  } catch {
    obj = null
  }
  const code = typeof obj?.error === 'string' ? obj.error : null
  if (status === 404 && code === 'not_found') return { kind: 'noPersona', rev: obj?.rev === '' ? '' : null }
  if (status === 404 && code === null) return obj?.detail === 'Not Found' ? { kind: 'daemonTooOld' } : { kind: 'failed' }
  if (status === 409 && code === 'not_a_regular_file') return { kind: 'linked' }
  if (status === 413 && code === 'too_large') {
    const limit = obj?.limit
    return { kind: 'tooLarge', limit: typeof limit === 'number' && Number.isInteger(limit) && limit > 0 ? limit : null }
  }
  if (status === 503 && code === 'unreadable') return { kind: 'unreadable' }
  return { kind: 'failed' }
}

/** What to tell a person when there is no persona to show; null when there is one. */
export function soulSentence(a: SoulAnswer): string | null {
  switch (a.kind) {
    case 'document':
      return null
    case 'noPersona':
      return 'This Prometheus has no persona file yet.'
    case 'daemonTooOld':
      return 'This Prometheus is too old to show its persona. It arrives with its next update.'
    case 'linked':
      return "The persona file is a link, so Prometheus won't read it. Replace it with the file itself."
    case 'tooLarge':
      return a.limit === null ? 'The persona file is too large to show here.' : `The persona file is over ${soulSize(a.limit, true)}, which is too large to show here.`
    case 'unreadable':
      return "Prometheus couldn't read its persona file."
    case 'refused':
      return "Prometheus won't show its persona to this device."
    case 'failed':
      return "Beacon couldn't read the persona just now."
  }
}

/** An empty SOUL.md is a persona with nothing in it: not a missing one, and not a blank screen. */
export function soulEmptyLine(d: SoulDocument): string | null {
  return d.content.trim() === '' ? 'The persona file is empty.' : null
}

/** A persona is a few KB; a long one is clipped and says how much. */
export const SOUL_DISPLAY_LIMIT = 100_000

export function soulShown(d: SoulDocument, limit = SOUL_DISPLAY_LIMIT): { text: string; note: string | null } {
  const chars = [...d.content]
  if (chars.length <= limit) return { text: d.content, note: null }
  const n = (v: number): string => v.toLocaleString('en-US')
  return { text: chars.slice(0, limit).join(''), note: `Showing the first ${n(limit)} of ${n(chars.length)} characters.` }
}

/** `whole`: say 256 KB, not 256.0 KB, when the size is a round number of KB (the daemon's cap is). */
export function soulSize(bytes: number, whole = false): string {
  if (bytes === 1) return '1 byte'
  if (bytes < 1024) return `${bytes} bytes`
  if (whole && bytes % 1024 === 0 && bytes < 1_048_576) return `${bytes / 1024} KB`
  if (bytes < 1_048_576) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1_048_576).toFixed(1)} MB`
}

/** The file's own modification day, UTC: the phone's format. */
export function soulEdited(modifiedAt: number): string {
  const d = new Date(modifiedAt * 1000)
  if (Number.isNaN(d.getTime())) return 'Edited at a time Prometheus did not say'
  return `Edited ${d.toISOString().slice(0, 10)}`
}

// ── Saving (PUT /api/soul, Prometheus PR 986) ───────────────────────────────────────────────────────────────────────
// Owner only. The body is exactly {content, base_rev}: base_rev is the rev of the version being replaced, "" to create.
// A save that names a stale rev is refused (409 conflict, with the current rev) instead of overwriting someone else's
// change. The daemon reads SOUL.md when it starts, so a saved persona applies after Prometheus restarts.

/** The daemon's cap, in UTF-8 bytes. */
export const SOUL_MAX_BYTES = 262_144

function isRev(v: unknown): v is string {
  return typeof v === 'string' && /^[0-9a-f]{64}$/.test(v)
}

/** The rev a save starts from, or null when this answer cannot be saved over (an older Prometheus, a refusal, …). */
export function soulBaseRev(a: SoulAnswer): string | null {
  if (a.kind === 'document') return a.document.rev
  if (a.kind === 'noPersona') return a.rev
  return null
}

/** Whether the text Beacon was sent IS the file. `rev` is the sha256 of the file's raw bytes; the daemon decodes bytes
 *  that are not UTF-8 with replacement characters (U+FFFD), so such a file's text no longer hashes to its rev, and saving
 *  it back would write the replacements over the original bytes. Editing is offered only when the two agree. */
export async function soulFaithful(doc: Pick<SoulDocument, 'content' | 'rev'>): Promise<boolean> {
  if (doc.rev === null) return false
  if (!soulLineEndingsKept(doc.content)) return false
  const subtle = globalThis.crypto?.subtle
  if (!subtle) return false
  const digest = await subtle.digest('SHA-256', new TextEncoder().encode(doc.content))
  const hex = [...new Uint8Array(digest)].map((x) => x.toString(16).padStart(2, '0')).join('')
  return hex === doc.rev
}

/** Whether an edit can keep the file's line endings exactly: all LF, or all CRLF. A text field turns a bare CR into LF,
 *  and a mixed file would be sent back all-CRLF, so either would change bytes the person never touched. */
export function soulLineEndingsKept(content: string): boolean {
  const crlf = (content.match(/\r\n/g) ?? []).length
  const cr = (content.match(/\r/g) ?? []).length
  const lf = (content.match(/\n/g) ?? []).length
  if (cr !== crlf) return false // a bare CR
  return crlf === 0 || crlf === lf // all LF, or every LF is part of a CRLF
}

export function soulUtf8Bytes(text: string): number {
  return new TextEncoder().encode(text).length
}

/** Why a draft can't be sent as it is, or null. Checked here so the person hears it before the daemon says 400/413. */
export function soulDraftProblem(text: string): string | null {
  if (text.includes('\u0000')) return 'The text has a NUL character, which a persona file cannot hold.'
  const n = soulUtf8Bytes(text)
  if (n > SOUL_MAX_BYTES) return `That is ${soulSize(n)}; a persona can be at most ${soulSize(SOUL_MAX_BYTES, true)}.`
  return null
}

export function soulPutBody(content: string, baseRev: string): { content: string; base_rev: string } {
  return { content, base_rev: baseRev }
}

/** Whether a persona's lines end in CRLF. A text field hands its value back with LF only, so a file written with CRLF
 *  would have every line ending rewritten by a one-letter edit; the draft is turned back before it is sent. */
export function soulUsesCrlf(original: string): boolean {
  return original.includes('\r\n')
}

/** The text a draft is sent as: LF turned back into CRLF for a file that used CRLF. */
export function soulOutgoing(draft: string, crlf: boolean): string {
  return crlf ? draft.replace(/\r?\n/g, '\r\n') : draft
}

/** What a conflict says once Beacon has tried to read the version saved elsewhere. */
export function soulConflictSentence(read: 'shown' | 'gone' | 'unread'): string {
  if (read === 'shown') return soulSaveSentence({ kind: 'conflict', rev: null })
  if (read === 'gone')
    return 'The persona file was removed since you opened it. Your text is still here; saving again creates it with your text.'
  return "The persona changed since you opened it, and Beacon couldn't read the new version. Your text is still here; Save again to read it and try once more."
}

export interface SoulSaved {
  changed: boolean
  created: boolean
  rev: string
  /** The backup's file name, or null on a create or when nothing changed. */
  backup: string | null
  bytes: number
}

/** The 200 body of a save. null when it is not what the daemon sends. */
export function parseSoulSaved(body: unknown): SoulSaved | null {
  if (!body || typeof body !== 'object') return null
  const b = body as Record<string, unknown>
  if (b.ok !== true || typeof b.changed !== 'boolean' || typeof b.created !== 'boolean' || !isRev(b.rev)) return null
  if (typeof b.bytes !== 'number' || !Number.isInteger(b.bytes) || b.bytes < 0) return null
  const backup = typeof b.backup === 'string' && /^SOUL\.md\.bak-[0-9TZ]+$/.test(b.backup) ? b.backup : null
  return { changed: b.changed, created: b.created, rev: b.rev, backup, bytes: b.bytes }
}

/** What a successful save says. */
export function soulSavedSentence(s: SoulSaved): string {
  if (!s.changed) return 'Nothing to save: that is already the persona.'
  const kept = s.backup ? ` The previous version is kept beside it (${s.backup}).` : ''
  return `${s.created ? 'Persona created' : 'Saved'}. It applies after Prometheus restarts.${kept}`
}

export type SoulSaveRefusal =
  /** Someone else saved first: the draft stays, and the current version is fetched to show. */
  | { kind: 'conflict'; rev: string | null }
  /** This Prometheus has no write route after all (FastAPI's 404, or 405): the tab goes read-only. */
  | { kind: 'unsupported' }
  | { kind: 'refused' }
  | { kind: 'linked' }
  | { kind: 'currentTooLarge' }
  | { kind: 'tooLarge'; limit: number | null }
  | { kind: 'badRequest' }
  | { kind: 'diskError' }
  | { kind: 'failed' }

/** A failed save, from the bridge's error ("HTTP 409: PUT /api/soul — {body}"). */
export function soulSaveRefusal(err: unknown): SoulSaveRefusal {
  const message = err instanceof Error ? err.message : String(err)
  const m = /HTTP (\d{3}): PUT \/api\/soul(?:\s|—|-)+([\s\S]*)$/.exec(message)
  if (!m) return { kind: 'failed' }
  const status = Number(m[1])
  let obj: Record<string, unknown> | null = null
  try {
    const parsed: unknown = JSON.parse(m[2].trim())
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) obj = parsed as Record<string, unknown>
  } catch {
    obj = null
  }
  const code = typeof obj?.error === 'string' ? obj.error : null
  if (status === 405 || (status === 404 && code === null && obj?.detail === 'Not Found')) return { kind: 'unsupported' }
  if (status === 401 || status === 403) return { kind: 'refused' }
  if (status === 409 && code === 'conflict') return { kind: 'conflict', rev: isRev(obj?.rev) ? (obj?.rev as string) : obj?.rev === '' ? '' : null }
  if (status === 409 && code === 'not_a_regular_file') return { kind: 'linked' }
  if (status === 409 && code === 'current_too_large') return { kind: 'currentTooLarge' }
  if (status === 413 && code === 'too_large') {
    const limit = obj?.limit
    return { kind: 'tooLarge', limit: typeof limit === 'number' && Number.isInteger(limit) && limit > 0 ? limit : null }
  }
  if (status === 400 && code === 'bad_request') return { kind: 'badRequest' }
  if (status === 503 && (code === 'unreadable' || code === 'write_failed')) return { kind: 'diskError' }
  return { kind: 'failed' }
}

export function soulSaveSentence(r: SoulSaveRefusal): string {
  switch (r.kind) {
    case 'conflict':
      return 'The persona changed since you opened it (on another device, or by hand). Your text is still here; the current version is below. Saving again replaces it with yours.'
    case 'unsupported':
      return "This Prometheus can't save its persona from Beacon. Nothing was changed."
    case 'refused':
      return 'Prometheus only lets its owner change the persona. Nothing was changed.'
    case 'linked':
      return "The persona file is a link, so Prometheus won't replace it. Nothing was changed."
    case 'currentTooLarge':
      return 'The persona file is too large to replace from here; edit it by hand. Nothing was changed.'
    case 'tooLarge':
      return `That text is over ${a(r.limit)}. Nothing was changed.`
    case 'badRequest':
      return "Prometheus couldn't read what Beacon sent. Nothing was changed."
    case 'diskError':
      return "Prometheus couldn't write the persona file. Nothing was changed."
    case 'failed':
      // No answer can mean it saved and the reply was lost. Saving again is safe either way: a save that landed moved
      // the rev on, so a retry from the old one is refused as a conflict rather than written twice.
      return "Beacon couldn't tell whether that saved. Try again: if it did save, Prometheus says the persona changed and shows it."
  }
}

function a(limit: number | null): string {
  return limit === null ? 'the size limit' : soulSize(limit, true)
}
