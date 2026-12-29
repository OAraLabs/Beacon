// Files attached to a message that is not sent yet, kept with their conversation while Beacon runs. Pure: no DOM, no IPC.
//
// ChatShell is thrown away on almost every move (another view, another conversation, a pane that closes; see @shared/drafts),
// so files held in its own state went with it: the text came back and the attachments did not. They live here instead, one
// list per conversation, so a list can only ever be shown in its own conversation.
//
// MEMORY ONLY, unlike a draft's text: a file can be 20 MB and is somebody's document, so it is never written down. It goes
// when it is sent or removed, when the conversation is deleted, when Beacon leaves that Prometheus, and when Beacon quits.

/** One conversation's list as it was when an operation began. */
export interface StagedBox<F> {
  /** Change the list. Does nothing once the conversation was forgotten, or Beacon left its Prometheus, since `open`: reading a
   *  file takes a moment, and one that finishes late must not appear in whatever has the same id by then. */
  update(fn: (prev: F[]) => F[]): void
}

/** Files in a message box. HandedFile plus what its preview shows. */
export interface StagedFile extends HandedFile {
  dataUrl: string
}

export function createStagedFiles<F>() {
  const none: F[] = [] // one empty list, so a reader that compares by identity sees no change
  const slots = new Map<string, { files: F[] }>()
  const reading = new Map<string, Set<Promise<void>>>()
  const subs = new Set<() => void>()
  const tell = (): void => {
    for (const cb of [...subs]) cb()
  }
  const open = (sessionId: string): StagedBox<F> => {
    const slot = slots.get(sessionId) ?? { files: none }
    slots.set(sessionId, slot)
    return {
      update(fn) {
        if (slots.get(sessionId) !== slot) return
        slot.files = fn(slot.files)
        tell()
      }
    }
  }
  return {
    files: (sessionId: string): F[] => slots.get(sessionId)?.files ?? none,
    open,
    /** Add files that take a moment to come. Their place is kept now, and `settled` waits for them. `first`: before what is there. */
    addWhenRead(sessionId: string, read: Promise<F[]>, first = false): void {
      const box = open(sessionId)
      const running = reading.get(sessionId) ?? new Set()
      reading.set(sessionId, running)
      const done: Promise<void> = read
        .then((files) => {
          if (files.length > 0) box.update((prev) => (first ? [...files, ...prev] : [...prev, ...files]))
        })
        .catch(() => undefined) // whoever started the read says what went wrong
        .finally(() => running.delete(done))
      running.add(done)
    },
    /** Every file still being read for this conversation has landed, or `ms` passed. */
    async settled(sessionId: string, ms: number): Promise<void> {
      const running = [...(reading.get(sessionId) ?? [])]
      if (running.length === 0) return
      let timer: ReturnType<typeof setTimeout> | undefined
      await Promise.race([Promise.all(running), new Promise((r) => (timer = setTimeout(r, ms)))])
      clearTimeout(timer)
    },
    /** Take the whole list out, for the window the conversation moves to. */
    takeAll(sessionId: string): F[] {
      const slot = slots.get(sessionId)
      const files = slot?.files ?? none
      if (slot && files.length > 0) {
        slot.files = none
        tell()
      }
      return files
    },
    /** The conversation was deleted. */
    forget(sessionId: string): void {
      if (slots.delete(sessionId)) tell()
    },
    /** Beacon left this Prometheus: another one can have a conversation with the same id. */
    clear(): void {
      slots.clear()
      tell()
    },
    subscribe(cb: () => void): () => void {
      subs.add(cb)
      return () => void subs.delete(cb)
    }
  }
}

// ── between windows ──────────────────────────────────────────────────────────
// Each window is a page of its own with its own list, so a conversation that moves to its own window, or back, hands its files
// to main, and the chat takes them when it mounts in the other one.
//
// Deleting a conversation, switching Prometheus and starting setup over close its window FIRST (closePopoutsFirst,
// src/main/index.ts), so what that window hands back has reached main by the time main drops it.

/** A staged file on its way to another window. The preview's data URL is these same bytes again, so it is rebuilt there. */
export interface HandedFile {
  base64: string
  mimeType: string
  name: string
  isImage: boolean
  size: number
}

export const packFiles = (files: StagedFile[]): HandedFile[] =>
  files.map(({ base64, mimeType, name, isImage, size }) => ({ base64, mimeType, name, isImage, size }))

export const unpackFiles = (handed: HandedFile[]): StagedFile[] =>
  handed.map((f) => ({ ...f, dataUrl: `data:${f.mimeType};base64,${f.base64}` }))

/** What a page handed over, checked: anything that is not a file is left out. */
export function readHandedFiles(raw: unknown): HandedFile[] {
  if (!Array.isArray(raw)) return []
  return raw.flatMap((f: Partial<HandedFile> | null) =>
    f && typeof f.base64 === 'string' && typeof f.mimeType === 'string' && typeof f.name === 'string' && typeof f.size === 'number'
      ? [{ base64: f.base64, mimeType: f.mimeType, name: f.name, isImage: f.isImage === true, size: f.size }]
      : []
  )
}

/** Main's side: files on their way, until the chat they belong to mounts and takes them. */
export function createHeldFiles() {
  const held = new Map<string, HandedFile[]>()
  return {
    put(sessionId: string, files: HandedFile[]): void {
      if (files.length > 0) held.set(sessionId, [...(held.get(sessionId) ?? []), ...files])
    },
    /** The chat mounted: its files, once. */
    take(sessionId: string): HandedFile[] {
      const files = held.get(sessionId) ?? []
      held.delete(sessionId)
      return files
    },
    /** The conversation was deleted. */
    forget: (sessionId: string): void => void held.delete(sessionId),
    /** Beacon left this Prometheus. */
    clear: (): void => held.clear()
  }
}
