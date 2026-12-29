import { useCallback, useSyncExternalStore } from 'react'
import { createStagedFiles, packFiles, unpackFiles, type HandedFile } from '@shared/staged-files'
import { CLOSE_FLUSH_TIMEOUT_MS } from '@shared/session-windows'
import type { PendingFile } from './attachments-io'

// This window's unsent attachments, one list per conversation (@shared/staged-files). A module singleton, not React state: it
// has to outlive the ChatShell that shows it.
const store = createStagedFiles<PendingFile>()

export const openStaged = store.open
export const stageWhenRead = store.addWhenRead
export const forgetStaged = store.forget
export const clearStaged = store.clear

/** One conversation's unsent attachments, and a way to change them now. */
export function useStagedFiles(sessionId: string): [PendingFile[], (fn: (prev: PendingFile[]) => PendingFile[]) => void] {
  const files = useSyncExternalStore(store.subscribe, () => store.files(sessionId))
  const change = useCallback((fn: (prev: PendingFile[]) => PendingFile[]) => store.open(sessionId).update(fn), [sessionId])
  return [files, change]
}

/** Take a conversation's files out of this window, to hand to the one it is moving to. */
export const packStaged = (sessionId: string): HandedFile[] => packFiles(store.takeAll(sessionId))

/** The same for a window that is closing: files still being read come along, if they are quick. Main closes a window that says
 *  nothing for CLOSE_FLUSH_TIMEOUT_MS, and every file would go with it, so this answers well before that. */
export async function packStagedToClose(sessionId: string): Promise<HandedFile[]> {
  await store.settled(sessionId, CLOSE_FLUSH_TIMEOUT_MS - 500)
  return packStaged(sessionId)
}

/** Files on their way from another window, for the front of this conversation's list. */
export function unpackStaged(sessionId: string, handed: Promise<HandedFile[]>): void {
  store.addWhenRead(sessionId, handed.then(unpackFiles), true)
}
