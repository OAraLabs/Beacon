import { IPC } from '@shared/ipc'
import { isPlausibleSessionId } from '@shared/session-windows'
import { readHandedFiles, type createHeldFiles } from '@shared/staged-files'
import { handleFromShell } from './shell-windows'
import type { SessionWindows } from './session-windows'

// The five requests a page may make about session windows (@shared/session-windows). Registered
// through handleFromShell, so only Beacon's own page in a window Beacon made can make them. Ids are
// checked here, at the boundary, not trusted from the page.
export function registerSessionWindowHandlers(deps: {
  windows: SessionWindows
  /** Unsent attachments on their way between windows, in memory only. */
  held: ReturnType<typeof createHeldFiles>
  /** Show the main window and switch it to `sessionId` (a session coming back from its window). */
  showInMain: (sessionId: string) => void
}): void {
  handleFromShell(IPC.SESSION_WINDOW_OPEN, (_e, sessionId: unknown, files: unknown) => {
    if (!isPlausibleSessionId(sessionId) || deps.windows.open(sessionId) === null) return false
    deps.held.put(sessionId, readHandedFiles(files))
    return true
  })
  handleFromShell(IPC.SESSION_WINDOW_REQUEST_CLOSE, (_e, sessionId: unknown) =>
    isPlausibleSessionId(sessionId) ? deps.windows.requestClose(sessionId) : false
  )
  // The SENDER names the window, not an argument: a page can only close the window it is in.
  handleFromShell(IPC.SESSION_WINDOW_CLOSE_READY, (e, returnToMain: unknown, files: unknown) => {
    const id = deps.windows.closeReady(e.sender, returnToMain === true ? deps.showInMain : undefined)
    if (id !== null) deps.held.put(id, readHandedFiles(files))
    return id !== null
  })
  // Not for a window that is already closing (closed before its page had loaded): they wait for the main window instead.
  handleFromShell(IPC.SESSION_WINDOW_TAKE_FILES, (_e, sessionId: unknown) =>
    isPlausibleSessionId(sessionId) && !deps.windows.closing(sessionId) ? deps.held.take(sessionId) : []
  )
  handleFromShell(IPC.SESSION_WINDOW_LIST, () => deps.windows.list())
}
