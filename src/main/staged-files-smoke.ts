/**
 * staged-files-smoke — unsent attachments stay with their conversation (@shared/staged-files).
 *
 * WHY THIS EXISTS. Files attached to a message lived in ChatShell's own state, which is thrown away on almost every move:
 * the typed text came back and the files did not. This pins:
 *   1. a list belongs to one conversation, outlives whoever shows it, and is never another one's;
 *   2. it goes on send, on remove, on delete and when Beacon leaves its Prometheus, also for a file still being read;
 *   3. a conversation that moves between windows takes its files along, once, through main's memory, slow reads included;
 *   4. the wiring, and that nothing writes a file down.
 *
 *   npm run build && npm run smoke:staged-files
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createHeldFiles, createStagedFiles, packFiles, readHandedFiles, unpackFiles, type HandedFile } from '@shared/staged-files'

const read = (rel: string): string => readFileSync(join(process.cwd(), rel), 'utf8')
let failures = 0
let checks = 0
const same = (got: unknown, want: unknown, label: string): void => check(JSON.stringify(got) === JSON.stringify(want), label, JSON.stringify(got))
function check(cond: boolean, label: string, detail?: string): void {
  checks++
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${detail !== undefined && !cond ? ` — ${detail}` : ''}`)
  if (!cond) failures++
}
// A crash partway through must read as INCOMPLETE, never as a pass.
const MIN_CHECKS = 77
process.on('uncaughtException', (e) => {
  console.error(`staged-files: CRASHED at check ${checks + 1}: ${e instanceof Error ? e.message : String(e)}`)
  process.exitCode = 1
})
process.on('exit', () => {
  if (checks < MIN_CHECKS) console.error(`staged-files: only ${checks} of ${MIN_CHECKS} checks ran — INCOMPLETE`)
  else if (failures > 0) console.error(`staged-files: ${failures} failure(s)`)
  else console.log(`staged-files: ${checks} checks passed`)
  if (checks < MIN_CHECKS || failures > 0) process.exitCode = 1
})

console.log('one list per conversation')
{
  const s = createStagedFiles<string>()
  same(s.files('a'), [], 'a conversation nobody attached anything to has none')
  check(s.files('a') === s.files('b'), 'and "none" is one value, so a reader that compares sees no change')
  s.open('a').update((prev) => [...prev, 'one'])
  s.open('a').update((prev) => [...prev, 'two'])
  same(s.files('a'), ['one', 'two'], 'files are kept in the order they were attached, whoever attached them')
  same(s.files('b'), [], 'never shown in another conversation')
  check(s.files('a') === s.files('a'), 'the same list until it changes')
  s.open('a').update((prev) => prev.filter((f) => f !== 'one'))
  same(s.files('a'), ['two'], 'removing one leaves the rest')
  s.open('a').update(() => [])
  same(s.files('a'), [], 'sending empties it')
}

console.log('telling the message box')
{
  const s = createStagedFiles<string>()
  let told = 0
  const off = s.subscribe(() => void told++)
  s.open('a').update(() => ['one'])
  check(told === 1, 'a change is told')
  s.takeAll('b')
  s.forget('b')
  check(told === 1, 'nothing taken or forgotten: nothing told')
  s.forget('a')
  check(told === 2, 'a delete is told')
  s.clear()
  check(told === 3, 'leaving the Prometheus is told')
  off()
  s.open('a').update(() => ['one'])
  check(told === 3, 'not after unsubscribing')
}

console.log('deleting, and leaving the Prometheus')
{
  const s = createStagedFiles<string>()
  s.open('a').update(() => ['a1'])
  s.open('b').update(() => ['b1'])
  const reading = s.open('a')
  s.forget('a')
  same([s.files('a'), s.files('b')], [[], ['b1']], 'a deleted conversation loses its files, the others keep theirs')
  reading.update((prev) => [...prev, 'late'])
  same(s.files('a'), [], 'a file still being read when it was deleted never appears')
  s.open('a').update((prev) => [...prev, 'new'])
  same(s.files('a'), ['new'], 'the conversation speaks again: a new file is kept')
  const readingB = s.open('b')
  s.clear()
  same([s.files('a'), s.files('b')], [[], []], 'on another Prometheus, nothing is left')
  readingB.update((prev) => [...prev, 'late'])
  same(s.files('b'), [], 'nor does a file still being read turn up in the one with the same id there')
}

console.log('moving between windows')
{
  const s = createStagedFiles<string>()
  s.open('a').update(() => ['a1', 'a2'])
  const reading = s.open('a')
  same(s.takeAll('a'), ['a1', 'a2'], 'the window it leaves gives up all of them')
  same([s.files('a'), s.takeAll('a')], [[], []], 'and keeps none')
  reading.update((prev) => [...prev, 'late'])
  same(s.files('a'), ['late'], 'a file still being read is not lost: it waits here for the conversation to come back')
}

const f = (name: string): HandedFile => ({ base64: 'QQ==', mimeType: 'text/plain', name, isImage: false, size: 1 })
const names = (files: HandedFile[]): string[] => files.map((x) => x.name)

console.log('main, between windows')
{
  const h = createHeldFiles()
  h.put('a', [f('one'), f('two')])
  same(names(h.take('b')), [], 'main gives a conversation only its own')
  same(names(h.take('a')), ['one', 'two'], 'the window it moves to takes them, in order')
  same(names(h.take('a')), [], 'once')
  h.put('a', [f('one')])
  h.put('a', [f('late')])
  same(names(h.take('a')), ['one', 'late'], 'a second lot joins the first')
  h.put('a', [f('a1')])
  h.put('b', [f('b1')])
  h.forget('a')
  same([names(h.take('a')), names(h.take('b'))], [[], ['b1']], 'deleted while on their way: gone, and only its own')
  h.put('a', [f('a1')])
  h.put('b', [f('b1')])
  h.clear()
  same([names(h.take('a')), names(h.take('b'))], [[], []], 'on another Prometheus, nothing held is left')

  const pic = { ...f('p.png'), mimeType: 'image/png', isImage: true, dataUrl: 'data:image/png;base64,QQ==' }
  check(!('dataUrl' in packFiles([pic])[0]), 'the preview is not sent along: it is the same bytes again')
  same(unpackFiles(packFiles([pic])), [pic], 'and the other window gets the file it was, preview included')
  same(readHandedFiles([f('ok'), null, 7, { ...f('no bytes'), base64: undefined }, { ...f('odd'), isImage: 'yes', path: '/etc' }]), [f('ok'), f('odd')], 'main keeps only what is a file, and only its known fields')
  same([readHandedFiles(undefined), readHandedFiles({ length: 1 })], [[], []], 'anything else is no files')
}

console.log('the wiring')
{
  const chat = read('src/renderer/src/components/ChatShell.tsx')
  const main = read('src/renderer/src/components/MainView.tsx')
  const own = read('src/renderer/src/components/SessionWindow.tsx')
  const app = read('src/renderer/src/App.tsx')
  const store = read('src/renderer/src/staged-files-store.ts')
  const preload = read('src/preload/index.ts')
  const ipc = read('src/main/session-window-ipc.ts')
  const index = read('src/main/index.ts')
  const pins: [string, string, RegExp][] = [
    ['the chat shows its own conversation\'s list', chat, /\[pendingFiles, setPendingFiles\] = useStagedFiles\(sessionId\)/],
    ['which the hook reads by that id', store, /useSyncExternalStore\(store\.subscribe, \(\) => store\.files\(sessionId\)\)[\s\S]{0,160}store\.open\(sessionId\)\.update\(fn\), \[sessionId\]\)\n\s*return \[files, change\]/],
    ['forgetting and clearing are the store\'s own', store, /export const forgetStaged = store\.forget\nexport const clearStaged = store\.clear\n/],
    ['a file is given its place before it is read', chat, /const read = stageFiles\(arr\)\n\s*stageWhenRead\(sessionId, read\.then\(\(r\) => r\.ok\)\)/],
    ['and a screenshot before it is taken', chat, /const staged = openStaged\(sessionId\)\n\s*void window\.beacon\?\.screenshot/],
    ['Remove removes that one', chat, /function removePending\(idx: number\): void \{\n\s*setPendingFiles\(\(prev\) => prev\.filter\(\(_, i\) => i !== idx\)\)/],
    ['Send sends them', chat, /const files = pendingFiles\n[\s\S]*if \(files\.length > 0\) \{\n\s*await uploadFiles\(files, text, clientMsgId\)/],
    ['and clears them with the text', chat, /setDraft\(''\)\n\s*setPendingFiles\(\(\) => \[\]\)/],
    ['the chat takes what it was moved with', chat, /const taken = window\.beacon\?\.sessionWindows\.takeFiles\(sessionId\)[^\n]*\n[^\n]*\n\s*unpackStaged\(sessionId, taken\)/],
    ['in the mode attachments send in', chat, /void taken\.then\(\(files\) => \{\n\s*if \(files\.length > 0\) onModeChange\?\.\('agent'\)/],
    ['to the front of its list', store, /addWhenRead\(sessionId, handed\.then\(unpackFiles\), true\)/],
    ['moving to its own window takes them along; a window that does not open gives them back', main, /const files = packStaged\(popping\)\n[^\n]*open\(popping, files\)\.catch\(\(\) => false\)[\s\S]{0,120}unpackStaged\(popping, Promise\.resolve\(files\)\)\n\s*setPopping\(null\)/],
    ['packed in full', store, /packStaged = \(sessionId: string\): HandedFile\[\] => packFiles\(store\.takeAll\(sessionId\)\)/],
    ['closing that window waits for slow files and sends them back', own, /const files = await packStagedToClose\(sessionId\)\n\s*await window\.beacon\?\.sessionWindows\.closeReady\(closing === 'return', files\)/],
    ['but answers before main gives up on it', store, /await store\.settled\(sessionId, CLOSE_FLUSH_TIMEOUT_MS - 500\)\n\s*return packStaged\(sessionId\)/],
    ['the bridge carries them to a new window', preload, /open: \(sessionId: string, files\?: HandedFile\[\]\) => ipcRenderer\.invoke\(IPC\.SESSION_WINDOW_OPEN, sessionId, files \?\? \[\]\)/],
    ['and back', preload, /ipcRenderer\.invoke\(IPC\.SESSION_WINDOW_CLOSE_READY, returnToMain === true, files \?\? \[\]\)/],
    ['where the chat asks for them', preload, /ipcRenderer\.invoke\(IPC\.SESSION_WINDOW_TAKE_FILES, sessionId\)/],
    ['main holds what a new window is to get', ipc, /deps\.windows\.open\(sessionId\) === null\) return false\n\s*deps\.held\.put\(sessionId, readHandedFiles\(files\)\)/],
    ['and what a closing one gives back, for the conversation whose window it is', ipc, /if \(id !== null\) deps\.held\.put\(id, readHandedFiles\(files\)\)/],
    ['but gives none to a window that is already closing', ipc, /!deps\.windows\.closing\(sessionId\) \? deps\.held\.take\(sessionId\) : \[\]/],
    ['deleting: the sidebar\'s way', main, /forgetDraft\(id\)\n\s*forgetStaged\(id\)/],
    ['deleting: the sessions list\'s way, and the list is read again after it', main, /const forgotten = window\.beacon\?\.session\.forget\(id\)[^\n]*\n\s*void forgotten\?\.then\(async \(\) => \{\n\s*forgetStaged\(id\)\n\s*await refreshSessions\(\)[^\n]*\n\s*await doneDeleting\(id\)/],
    ['deleting: held as popped out, so its chat does not open here', main, /const next = new Set\(\[\.\.\.ids, \.\.\.\[\.\.\.deletingRef\.current\]\.filter\(\(id\) => prev\.has\(id\)\)\]\)/],
    ['and let go of only once the list is read again', main, /await refreshSessions\(\)\n\s*void doneDeleting\(id\)/],
    ['closing first: only the windows asked for, and it waits until they are gone', index, /async function closePopoutsFirst\(ids = sessionWindows\.list\(\)\): Promise<void> \{\n\s*for \(const sid of ids\) sessionWindows\.requestClose\(sid\)\n\s*for \(let t = 0; ids\.some\(\(id\) => sessionWindows\.has\(id\)\) && t < 60; t\+\+\) await new Promise/],
    ['a window is closing from when it is asked until it is gone', read('src/main/session-windows.ts'), /closing: \(id\) => timers\.has\(id\)/],
    ['deleting: its window closes before anything is deleted', read('src/main/ipc.ts'), /await deps\.beforeForget\(sessionId\)\n\s*await deps\.getCache\(\)\?\.forgetSession\(sessionId\)/],
    ['and what it gave back goes', index, /beforeForget: async \(id\) => \{\n\s*await closePopoutsFirst\(\[id\]\)\n\s*heldFiles\.forget\(id\)/],
    ['another Prometheus: the main window', app, /onFolderChanged\(\(change\) => \{[^}]*clearStaged\(\)/],
    ['another Prometheus: a window still open', own, /onFolderChanged\(\(\) => clearStaged\(\)\)/],
    ['another Prometheus: main', index, /heldFiles\.clear\(\)\n\s*broadcast\(IPC\.CACHE_FOLDER_CHANGED/],
    ['starting over: the windows close first', index, /forgetConnection: async \(\) => \{\n\s*await closePopoutsFirst\(\)\n\s*return forgetConnection\(\)/],
    ['starting over: main', index, /cache = null\n\s*heldFiles\.clear\(\)/],
    ['starting over: the main window', app, /setup\.forget\(\)[^\n]*\n\s*clearStaged\(\)/]
  ]
  for (const [label, text, want] of pins) check(want.test(text), label)
  check((main.match(/deletingRef\.current\.add\(id\)\n[^\n]*session\.forget\(id\)/g) ?? []).length === 2, 'both ways of deleting hold it before they ask main')
  check((index.match(/await closePopoutsFirst\(\)/g) ?? []).length === 3, 'starting over, adding a Prometheus and switching each close every window first')
  check((main.match(/forgetStaged\(id\)/g) ?? []).length === (main.match(/session\.forget\(id\)/g) ?? []).length, 'no other way to delete a conversation')
  const code = (t: string): string => t.replace(/\/\/.*$/gm, '')
  const files = [read('src/shared/staged-files.ts'), store, ipc].map(code).join('\n')
  check(!/settings|localStorage|sessionStorage|indexedDB|node:fs|writeFile|console\./.test(files), 'nothing on their way writes a file down or logs one')
  const said = code(chat).split('\n').filter((l) => /console\.|settings\.set\(|localStorage/.test(l) && /pendingFiles|staged|\bfiles?\b|base64|dataUrl/i.test(l))
  same(said, [], 'nor does the chat')
}

console.log('files that are still being read')
void (async () => {
  const s = createStagedFiles<string>()
  let done: (files: string[]) => void = () => undefined
  const slow = (): Promise<string[]> => new Promise((r) => (done = r))
  s.addWhenRead('a', slow())
  s.open('a').update((prev) => [...prev, 'quick'])
  same(s.files('a'), ['quick'], 'nothing shows until it is read')
  const waited = s.settled('a', 5000).then(() => s.takeAll('a'))
  done(['slow'])
  same(await waited, ['quick', 'slow'], 'a window that closes waits for it, and takes it along')
  s.open('a').update(() => ['mine'])
  s.addWhenRead('a', Promise.resolve(['moved']), true)
  await s.settled('a', 5000)
  same(s.files('a'), ['moved', 'mine'], 'files from another window go in front of what is there')
  s.addWhenRead('a', slow())
  const t = Date.now()
  await s.settled('a', 60)
  check(Date.now() - t >= 50 && Date.now() - t < 2000, 'but not for ever: a read that hangs is given up on', String(Date.now() - t))
  s.forget('a')
  done(['too late'])
  await new Promise((r) => setTimeout(r, 5))
  same(s.files('a'), [], 'read after the conversation was deleted: nowhere')
  s.addWhenRead('b', Promise.reject(new Error('unreadable')))
  await s.settled('b', 5000)
  same(s.files('b'), [], 'one that cannot be read is no file, and holds nothing up')
  const t2 = Date.now()
  await s.settled('nobody', 5000)
  check(Date.now() - t2 < 1000, 'nothing being read: no wait')
})()
