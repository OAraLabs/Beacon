// Terminal pane — an xterm.js surface over ptys that live in MAIN (window.beacon.terminal). Shells
// survive this component: unmount detaches, mount re-attaches and replays scrollback, so switching
// panes, switching tabs, popping out, or reloading the window never restarts one. Hosted by the
// chat view's side panel (SidePanel.tsx) or, popped out, by TerminalWindow.
//
// THE INVARIANT (claude/BEACON-TERMINAL-SCOPE.md): this is a HUMAN surface. The ONLY thing written
// into a pty is what xterm emits from the keyboard/paste (`term.onData` → `terminal.write`). This
// file never touches chat, streams, gateway events, or the daemon; terminal-smoke asserts that on
// the source. No colours are defined here — the theme is read from the live tokens.
import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactElement } from 'react'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import '@xterm/xterm/css/xterm.css'
import {
  describeExit,
  isTerminalOpenError,
  xtermThemeFromTokens,
  type TerminalOpenRequest,
  type TerminalPeerMeta,
  type TerminalPlacement,
  type TerminalSession
} from '@shared/terminal'
import {
  SSH_USERS_STORAGE_KEY,
  diagnoseSshFailure,
  getSavedSshUser,
  isSafeSshUser,
  parseSavedSshUsers,
  pickSshTarget,
  sshCommand,
  sshReadiness,
  withSavedSshUser,
  type TailnetPeer,
  type TailnetStatus
} from '@shared/tailscale'

const MONO = 'var(--font-code, var(--font-mono, ui-monospace, SFMono-Regular, Menlo, monospace))'
// Fills whatever hosts it: the side panel's body (a column) or the pop-out window (a row).
const panel: CSSProperties = { flex: 1, minWidth: 0, minHeight: 0, height: '100%', display: 'flex', flexDirection: 'column', overflow: 'hidden' }
const head: CSSProperties = { padding: '10px 16px', borderBottom: '1px solid var(--c-line)', background: 'var(--c-raise)', flexShrink: 0, display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }
const title: CSSProperties = { fontSize: 15, fontWeight: 600, color: 'var(--c-text)' }
const sub: CSSProperties = { fontSize: 12, color: 'var(--c-text-dim)', fontFamily: MONO, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }
const spacer: CSSProperties = { flex: 1 }
const btn = (disabled: boolean): CSSProperties => ({
  font: 'inherit',
  fontSize: 12,
  padding: '4px 10px',
  borderRadius: 'var(--r-2, 6px)',
  border: '1px solid var(--c-line)',
  background: 'var(--c-base)',
  color: disabled ? 'var(--c-text-faint)' : 'var(--c-text)',
  cursor: disabled ? 'default' : 'pointer',
  opacity: disabled ? 0.6 : 1
})
// Tab strip — one row of session tabs + a "+" — sits between the header and the surface.
const strip: CSSProperties = { display: 'flex', alignItems: 'stretch', gap: 2, padding: '4px 8px 0', background: 'var(--c-raise)', borderBottom: '1px solid var(--c-line)', flexShrink: 0, overflowX: 'auto' }
const tab = (active: boolean): CSSProperties => ({
  display: 'flex',
  alignItems: 'center',
  gap: 6,
  padding: '4px 6px 4px 10px',
  fontFamily: MONO,
  fontSize: 12,
  color: active ? 'var(--c-text)' : 'var(--c-text-dim)',
  background: active ? 'var(--c-base)' : 'transparent',
  border: '1px solid var(--c-line)',
  borderBottom: active ? '1px solid var(--c-base)' : '1px solid transparent',
  borderRadius: 'var(--r-2, 6px) var(--r-2, 6px) 0 0',
  marginBottom: -1,
  cursor: 'pointer',
  whiteSpace: 'nowrap',
  maxWidth: 220
})
const tabDot = (exited: boolean): CSSProperties => ({ width: 6, height: 6, borderRadius: '50%', background: exited ? 'var(--c-err)' : 'var(--c-ok)', flexShrink: 0 })
const tabClose: CSSProperties = { font: 'inherit', fontSize: 12, lineHeight: 1, padding: '2px 4px', border: 'none', background: 'transparent', color: 'var(--c-text-faint)', cursor: 'pointer', borderRadius: 'var(--r-1, 4px)' }
const tabAdd: CSSProperties = { ...tabClose, padding: '2px 8px', alignSelf: 'center', color: 'var(--c-text-dim)', fontSize: 14 }
const renameInput: CSSProperties = { font: 'inherit', fontFamily: MONO, fontSize: 12, width: 120, padding: '1px 4px', border: '1px solid var(--c-arc)', borderRadius: 'var(--r-1, 4px)', background: 'var(--c-base)', color: 'var(--c-text)' }
// Peer row (Phase 4) — tailnet boxes as buttons; derived from `tailscale status`, never a stored list.
const peersRow: CSSProperties = { display: 'flex', alignItems: 'center', gap: 6, padding: '4px 10px', background: 'var(--c-raise)', borderBottom: '1px solid var(--c-line)', flexShrink: 0, overflowX: 'auto', fontFamily: MONO, fontSize: 11, color: 'var(--c-text-dim)' }
const peerGroup: CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 2, flexShrink: 0 }
const peerBtn = (online: boolean): CSSProperties => ({
  font: 'inherit',
  fontFamily: MONO,
  fontSize: 11,
  display: 'inline-flex',
  alignItems: 'center',
  gap: 5,
  padding: '2px 8px',
  borderRadius: 'var(--r-round, 999px)',
  border: '1px solid var(--c-line)',
  background: 'transparent',
  color: online ? 'var(--c-text)' : 'var(--c-text-faint)',
  cursor: 'pointer',
  whiteSpace: 'nowrap'
})
const peerAsBtn: CSSProperties = {
  font: 'inherit',
  fontFamily: MONO,
  fontSize: 11,
  padding: '2px 6px',
  borderRadius: 'var(--r-round, 999px)',
  border: '1px solid var(--c-line)',
  background: 'transparent',
  color: 'var(--c-text-dim)',
  cursor: 'pointer',
  whiteSpace: 'nowrap'
}
const peerDot = (online: boolean): CSSProperties => ({ width: 6, height: 6, borderRadius: '50%', background: online ? 'var(--c-ok)' : 'var(--c-idle)', flexShrink: 0 })
const connectAsBar: CSSProperties = { display: 'flex', alignItems: 'center', gap: 8, padding: '6px 10px', background: 'var(--c-raise)', borderBottom: '1px solid var(--c-line)', flexShrink: 0, flexWrap: 'wrap', fontFamily: MONO, fontSize: 11, color: 'var(--c-text)' }
const connectAsInput: CSSProperties = { font: 'inherit', fontFamily: MONO, fontSize: 12, width: 140, padding: '3px 7px', border: '1px solid var(--c-line)', borderRadius: 'var(--r-1, 4px)', background: 'var(--c-base)', color: 'var(--c-text)' }
const connectAsErr: CSSProperties = { color: 'var(--c-err)', fontSize: 11 }
const placeholder: CSSProperties = { flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 12, color: 'var(--c-text-dim)', fontFamily: MONO, fontSize: 13 }
const body: CSSProperties = { flex: 1, minHeight: 0, background: 'var(--c-base)', padding: '6px 0 0 8px', position: 'relative' }
const host: CSSProperties = { width: '100%', height: '100%' }
const exitBar: CSSProperties = { position: 'absolute', left: 0, right: 0, bottom: 0, padding: '8px 16px', background: 'var(--c-raise)', borderTop: '1px solid var(--c-line)', color: 'var(--c-text)', fontFamily: MONO, fontSize: 12, display: 'flex', flexDirection: 'column', gap: 6 }
const exitRow: CSSProperties = { display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }
const exitHint: CSSProperties = { color: 'var(--c-text-dim)', fontSize: 12, lineHeight: 1.4 }

/** Max bytes of recent pty output kept per tab in the renderer to explain non-zero ssh exits. */
const TAIL_CAPTURE_MAX = 4096

function readSavedUsers(): Record<string, string> {
  try {
    return parseSavedSshUsers(window.localStorage.getItem(SSH_USERS_STORAGE_KEY))
  } catch {
    return {}
  }
}

function writeSavedUsers(next: Record<string, string>): void {
  try {
    window.localStorage.setItem(SSH_USERS_STORAGE_KEY, JSON.stringify(next))
  } catch {
    /* ignore storage quota / private mode failures */
  }
}

/** The live token values, read at call time so a theme flip re-paints the terminal. */
const readTheme = (): Record<string, string> => {
  const cs = getComputedStyle(document.documentElement)
  return xtermThemeFromTokens((name) => cs.getPropertyValue(name))
}

/** The tab this window last showed — survives an unmount so re-entering the view re-attaches to
 *  the same shell (main keeps every shell alive either way). */
let lastActiveId: string | null = null

export interface TerminalPanelProps {
  /** `popout` = this instance IS the detached window (#terminal). In the main window the pane
   *  yields to the pop-out while one exists: it detaches and shows a placeholder instead of mirroring. */
  popout?: boolean
  /** Phase 4: a request to open right away (e.g. `ssh <host>` from a peer button). */
  openRequest?: TerminalOpenRequest | null
}

export function TerminalPanel({ popout = false, openRequest = null }: TerminalPanelProps = {}): ReactElement {
  const hostRef = useRef<HTMLDivElement | null>(null)
  const tailOutputRef = useRef<Map<string, string>>(new Map())
  const exitedIdsRef = useRef<Set<string>>(new Set())
  const [sessions, setSessions] = useState<TerminalSession[]>([])
  const [activeId, setActiveId] = useState<string | null>(lastActiveId)
  const [error, setError] = useState<string | null>(null)
  const [renaming, setRenaming] = useState<{ id: string; value: string } | null>(null)
  const [tailnet, setTailnet] = useState<TailnetStatus | null>(null)
  const [savedUsers, setSavedUsers] = useState<Record<string, string>>(() => readSavedUsers())
  const [connectAsEditor, setConnectAsEditor] = useState<{ peer: TailnetPeer; value: string; error: string | null } | null>(null)
  const [exitConnectAs, setExitConnectAs] = useState<{ tabId: string; value: string; error: string | null } | null>(null)
  const [exitOutputs, setExitOutputs] = useState<Record<string, string>>({})
  // null until main answers; the main-window pane must not attach before it knows.
  const [placement, setPlacement] = useState<TerminalPlacement | null>(null)

  const refresh = useCallback(async (): Promise<TerminalSession[]> => {
    const list = (await window.beacon?.terminal.list()) ?? []
    setSessions(list)
    return list
  }, [])

  useEffect(() => {
    const onStorage = (ev: StorageEvent): void => {
      if (ev.key === null || ev.key === SSH_USERS_STORAGE_KEY) setSavedUsers(readSavedUsers())
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])

  useEffect(() => {
    const b = window.beacon
    if (!b) return
    let live = true
    void b.terminal.placement().then((p) => { if (live) setPlacement(p) })
    const off = b.terminal.onPlacement((p) => setPlacement(p))
    return () => { live = false; off() }
  }, [])

  // Exactly one of the two windows attaches: the main pane while NOT popped out, the pop-out
  // while it is. The pop-out window is hidden rather than destroyed on pop-in / close, so its
  // pane must let go of the pty too, or two surfaces would mirror one shell.
  const yields = placement !== null && placement.poppedOut !== popout
  const ready = placement !== null

  /** Spawn a session and make it the active tab. Failures are shown, not thrown. */
  const openTab = useCallback(async (req: TerminalOpenRequest): Promise<void> => {
    const b = window.beacon
    if (!b) return
    const r = await b.terminal.open(req)
    if (!r) { setError('main refused to open a shell for this window'); return }
    if (isTerminalOpenError(r)) { setError(r.error); await refresh(); return }
    setError(null)
    lastActiveId = r.id
    setActiveId(r.id)
    await refresh()
  }, [refresh])

  // Pick a tab on mount: the one this window last showed, else the newest live one, else spawn.
  useEffect(() => {
    if (!ready || yields) return
    let live = true
    void (async () => {
      const list = await refresh()
      if (!live) return
      if (openRequest) { await openTab(openRequest); return }
      const remembered = activeId && list.find((s) => s.id === activeId)
      if (remembered) return
      const newest = [...list].reverse().find((s) => !s.exit) ?? [...list].reverse()[0]
      if (newest) { lastActiveId = newest.id; setActiveId(newest.id); return }
      await openTab({ cols: 80, rows: 24 })
    })()
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, yields, openRequest])

  // The peer row: asked for on mount and on demand; never cached across mounts, never persisted.
  const loadPeers = useCallback(async (): Promise<void> => {
    const t = await window.beacon?.terminal.peers().catch(() => null)
    if (t) setTailnet(t)
  }, [])
  useEffect(() => {
    if (!ready || yields) return
    void loadPeers()
  }, [ready, yields, loadPeers])

  const persistPeerUser = useCallback((dnsName: string, user: string | null): void => {
    setSavedUsers((prev) => {
      const next = withSavedSshUser(prev, dnsName, user)
      writeSavedUsers(next)
      return next
    })
  }, [])

  /** A peer button: opens `ssh <target>` in a new tab only when no credential could ever be asked
   *  for; otherwise reports why and does nothing. */
  const openPeer = (peer: TailnetPeer, userOverride?: string | null): void => {
    if (!tailnet) return
    const r = sshReadiness(peer, tailnet)
    if (!r.ok) { setError(r.reason); return }
    const target = pickSshTarget(peer)
    if (!target) { setError('Refused unsafe host name for this machine.'); return }
    const effectiveUser = peer.sshConfigMatched
      ? undefined
      : (userOverride !== undefined ? (userOverride ?? '').trim() : (getSavedSshUser(savedUsers, peer.dnsName) ?? ''))
    const acceptNew = peer.sshAcceptNew === true
    const cmd = sshCommand(peer, {
      user: effectiveUser || undefined,
      acceptNewHostKey: acceptNew
    })
    if (!cmd) { setError('Refused unsafe host name or username for this machine.'); return }
    const peerMeta: TerminalPeerMeta = {
      dnsName: peer.dnsName,
      hostName: peer.hostName,
      target,
      sshConfigMatched: peer.sshConfigMatched === true,
      acceptNew,
      ...(effectiveUser ? { user: effectiveUser } : {})
    }
    const label = effectiveUser ? `ssh ${effectiveUser}@${peer.hostName}` : `ssh ${peer.hostName}`
    void openTab({ cols: 80, rows: 24, command: cmd, title: label, peer: peerMeta })
  }

  const openPeerFromMeta = (meta: TerminalPeerMeta, user: string): void => {
    const livePeer = tailnet?.peers.find((p) => p.dnsName === meta.dnsName)
    if (livePeer) {
      openPeer(livePeer, user)
      return
    }
    const syntheticPeer: TailnetPeer = {
      hostName: meta.hostName,
      dnsName: meta.dnsName,
      os: 'linux',
      online: true,
      tailscaleSsh: false,
      sshTarget: meta.target,
      sshConfigMatched: meta.sshConfigMatched,
      sshAcceptNew: meta.acceptNew === true
    }
    const cmd = sshCommand(syntheticPeer, { user: user || undefined, acceptNewHostKey: meta.acceptNew === true })
    if (!cmd) { setError('Refused unsafe host name or username for this machine.'); return }
    const nextMeta: TerminalPeerMeta = { ...meta, ...(user ? { user } : { user: undefined }) }
    const label = user ? `ssh ${user}@${meta.hostName}` : `ssh ${meta.hostName}`
    void openTab({ cols: 80, rows: 24, command: cmd, title: label, peer: nextMeta })
  }

  const submitConnectAsBar = (alsoConnect: boolean): void => {
    if (!connectAsEditor) return
    const trimmed = connectAsEditor.value.trim()
    if (trimmed && !isSafeSshUser(trimmed)) {
      setConnectAsEditor({ ...connectAsEditor, error: 'Username cannot start with "-" or contain spaces/special characters.' })
      return
    }
    const peer = connectAsEditor.peer
    persistPeerUser(peer.dnsName, trimmed || null)
    setConnectAsEditor(null)
    if (alsoConnect) openPeer(peer, trimmed || null)
  }

  // Any tab may exit while another is shown: keep the strip's status dots truthful and capture tail output.
  useEffect(() => {
    const b = window.beacon
    if (!b) return
    return b.terminal.onExit((m) => {
      exitedIdsRef.current.add(m.id)
      const captured = tailOutputRef.current.get(m.id)
      if (captured !== undefined) {
        setExitOutputs((prev) => ({ ...prev, [m.id]: captured }))
      }
      void refresh()
    })
  }, [refresh])

  // The xterm surface for the ACTIVE tab. Re-created per tab: dispose + attach-with-replay is what
  // a reload does too, so one code path covers view switch, tab switch, and pop-out.
  useEffect(() => {
    if (!ready || yields || !activeId) return
    const b = window.beacon
    const el = hostRef.current
    if (!b || !el) {
      setError('terminal bridge unavailable')
      return
    }
    const id = activeId
    const term = new Terminal({
      fontFamily: MONO,
      fontSize: 13,
      lineHeight: 1.2,
      cursorBlink: true,
      scrollback: 5000,
      macOptionIsMeta: false,
      theme: readTheme()
    })
    const fit = new FitAddon()
    term.loadAddon(fit)
    term.open(el)
    fit.fit()

    let disposed = false
    const unsubs: Array<() => void> = []

    // Re-skin with the app: the tokens change when <html data-theme> flips.
    const mo = new MutationObserver(() => { term.options.theme = readTheme() })
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    unsubs.push(() => mo.disconnect())

    // Keep the pty's geometry equal to the pane's: fit on every size change → onResize → main.
    const ro = new ResizeObserver(() => { try { fit.fit() } catch { /* not laid out yet */ } })
    ro.observe(el)
    unsubs.push(() => ro.disconnect())
    unsubs.push(term.onResize(({ cols, rows }) => { b.terminal.resize(id, cols, rows) }).dispose)

    // THE only writer: what the keyboard/paste produced inside xterm.
    unsubs.push(term.onData((data) => { b.terminal.write(id, data) }).dispose)

    unsubs.push(b.terminal.onData((m) => {
      if (m.id !== id) return
      term.write(m.data)
      const prev = tailOutputRef.current.get(id) ?? ''
      const combined = prev + m.data
      const tail = combined.length > TAIL_CAPTURE_MAX ? combined.slice(-TAIL_CAPTURE_MAX) : combined
      tailOutputRef.current.set(id, tail)
      if (exitedIdsRef.current.has(id)) {
        setExitOutputs((old) => ({ ...old, [id]: tail }))
      }
    }))

    void (async () => {
      const attached = await b.terminal.attach(id, term.cols, term.rows)
      if (disposed) { if (attached) b.terminal.detach(id); return }
      if (!attached) { setError('session vanished before attach'); await refresh(); return }
      setError(null)
      if (attached.session.exit) exitedIdsRef.current.add(id)
      if (attached.replay) {
        term.write(attached.replay)
        const tail = attached.replay.length > TAIL_CAPTURE_MAX ? attached.replay.slice(-TAIL_CAPTURE_MAX) : attached.replay
        tailOutputRef.current.set(id, tail)
        if (attached.session.exit) {
          setExitOutputs((prev) => ({ ...prev, [id]: tail }))
        }
      }
      term.focus()
    })()

    return () => {
      disposed = true
      for (const u of unsubs) u()
      b.terminal.detach(id)
      term.dispose()
    }
  }, [activeId, ready, yields, refresh])

  const active = sessions.find((s) => s.id === activeId) ?? null
  const activeIsSsh = active !== null && (active.shell === 'ssh' || active.shell.endsWith('/ssh'))
  const activeTarget = active?.peer?.target ?? active?.command[active.command.length - 1]
  const activeDiagnosis =
    active?.exit && activeIsSsh
      ? diagnoseSshFailure(exitOutputs[active.id] ?? tailOutputRef.current.get(active.id) ?? '', active.exit.exitCode, {
          target: activeTarget,
          sshConfigMatched: active.peer?.sshConfigMatched
        })
      : null

  // Sync the exit-bar "Connect as" input when switching to a Permission-denied tab.
  useEffect(() => {
    if (!active?.exit || !active.peer || active.peer.sshConfigMatched || !activeDiagnosis?.offerConnectAs) {
      setExitConnectAs((prev) => (prev?.tabId === active?.id ? null : prev))
      return
    }
    const existing = getSavedSshUser(savedUsers, active.peer.dnsName) ?? active.peer.user ?? ''
    setExitConnectAs((prev) => (prev && prev.tabId === active.id ? prev : { tabId: active.id, value: existing, error: null }))
  }, [active?.id, active?.exit, active?.peer, activeDiagnosis?.offerConnectAs, savedUsers])

  const submitExitConnectAs = (): void => {
    if (!active?.peer || !exitConnectAs) return
    const trimmed = exitConnectAs.value.trim()
    if (!trimmed || !isSafeSshUser(trimmed)) {
      setExitConnectAs({ ...exitConnectAs, error: 'Enter a valid username (cannot start with "-" or contain spaces).' })
      return
    }
    persistPeerUser(active.peer.dnsName, trimmed)
    setExitConnectAs(null)
    openPeerFromMeta(active.peer, trimmed)
  }

  const selectTab = (id: string): void => { lastActiveId = id; setActiveId(id); setError(null) }
  const closeTab = async (id: string): Promise<void> => {
    tailOutputRef.current.delete(id)
    exitedIdsRef.current.delete(id)
    await window.beacon?.terminal.close(id)
    const list = await refresh()
    if (activeId === id) {
      const next = list[list.length - 1] ?? null
      lastActiveId = next?.id ?? null
      setActiveId(next?.id ?? null)
      if (!next) await openTab({ cols: 80, rows: 24 })
    }
  }
  const commitRename = async (): Promise<void> => {
    if (!renaming) return
    const { id, value } = renaming
    setRenaming(null)
    if (value.trim()) { await window.beacon?.terminal.rename(id, value); await refresh() }
  }

  return (
    <div style={panel}>
      <div style={head}>
        <span style={title}>Terminal</span>
        <span style={sub} title="These shells run on this Mac, outside the security gate. The agent cannot write into them.">
          {active ? `${active.shell}  pid ${active.pid}  ·  ${active.cwd}` : error ? `unavailable — ${error}` : 'starting shell…'}
        </span>
        <span style={spacer} />
        {popout ? (
          <button type="button" style={btn(false)} onClick={() => window.beacon?.terminal.popIn()} title="Close this window and show the terminal in the main window">
            Pop in
          </button>
        ) : (
          <button type="button" style={btn(yields)} disabled={yields} onClick={() => void window.beacon?.terminal.popOut()} title="Detach the terminal into its own window — the shells keep running">
            Pop out
          </button>
        )}
      </div>
      {yields ? (
        <div style={placeholder}>
          {popout ? (
            <span>The terminal is back in the main window.</span>
          ) : (
            <>
              <span>The terminal is open in its own window.</span>
              <button type="button" style={btn(false)} onClick={() => window.beacon?.terminal.popIn()}>Bring it back here</button>
            </>
          )}
        </div>
      ) : (
        <>
          <div style={strip} role="tablist" aria-label="Terminal tabs">
            {sessions.map((s) => (
              <div
                key={s.id}
                role="tab"
                aria-selected={s.id === activeId}
                style={tab(s.id === activeId)}
                onClick={() => selectTab(s.id)}
                onDoubleClick={() => setRenaming({ id: s.id, value: s.title })}
                title={s.exit ? describeExit(s.exit, s.shell) : `${s.title} — pid ${s.pid} (double-click to rename)`}
              >
                <span style={tabDot(s.exit !== null)} aria-label={s.exit ? 'exited' : 'running'} />
                {renaming?.id === s.id ? (
                  <input
                    autoFocus
                    style={renameInput}
                    value={renaming.value}
                    onChange={(e) => setRenaming({ id: s.id, value: e.target.value })}
                    onBlur={() => void commitRename()}
                    onKeyDown={(e) => { if (e.key === 'Enter') void commitRename(); else if (e.key === 'Escape') setRenaming(null) }}
                    onClick={(e) => e.stopPropagation()}
                    aria-label="Tab name"
                  />
                ) : (
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{s.title}</span>
                )}
                <button type="button" style={tabClose} title="Close this shell" aria-label={`Close ${s.title}`} onClick={(e) => { e.stopPropagation(); void closeTab(s.id) }}>×</button>
              </div>
            ))}
            <button type="button" style={tabAdd} title="New shell" aria-label="New shell" onClick={() => void openTab({ cols: 80, rows: 24 })}>+</button>
          </div>
          <div style={peersRow} aria-label="Tailnet peers">
            <span title="Boxes on your tailnet, from `tailscale status`. Auth is Tailscale SSH, your ssh config, or your ssh-agent — Beacon never asks for, sees, or stores a password.">tailnet</span>
            {tailnet === null ? (
              <span>…</span>
            ) : !tailnet.available ? (
              <span title={tailnet.error}>{tailnet.error ?? 'tailscale unavailable'}</span>
            ) : tailnet.peers.length === 0 ? (
              <span>no ssh-capable peers ({tailnet.backendState ?? 'unknown state'})</span>
            ) : (
              tailnet.peers.map((peer) => {
                const r = sshReadiness(peer, tailnet)
                const safeTarget = pickSshTarget(peer)
                const savedUser = !peer.sshConfigMatched ? getSavedSshUser(savedUsers, peer.dnsName) : undefined
                const target = safeTarget ?? peer.dnsName
                const hoverTitle = r.ok
                  ? peer.sshConfigMatched
                    ? `ssh ${target} (from ~/.ssh/config, ${r.mode}) — ${peer.os}`
                    : savedUser
                      ? `ssh ${savedUser}@${target} (${r.mode}) — ${peer.os}`
                      : `ssh ${target} (${r.mode}) — ${peer.os}`
                  : r.reason
                return (
                  <span key={peer.dnsName} style={peerGroup}>
                    <button
                      type="button"
                      style={peerBtn(peer.online)}
                      onClick={() => openPeer(peer)}
                      onContextMenu={!peer.sshConfigMatched && safeTarget ? (e) => {
                        e.preventDefault()
                        setConnectAsEditor({ peer, value: getSavedSshUser(savedUsers, peer.dnsName) ?? '', error: null })
                      } : undefined}
                      data-peer={peer.hostName}
                      data-ready={r.ok ? r.mode : 'no'}
                      title={hoverTitle}
                    >
                      <span style={peerDot(peer.online)} aria-label={peer.online ? 'online' : 'offline'} />
                      {peer.hostName}
                    </button>
                    {!peer.sshConfigMatched && safeTarget && (
                      <button
                        type="button"
                        style={peerAsBtn}
                        onClick={() => setConnectAsEditor({ peer, value: getSavedSshUser(savedUsers, peer.dnsName) ?? '', error: null })}
                        aria-label={`Connect as username for ${peer.hostName}`}
                        title={savedUser ? `Connect as ${savedUser} (click to change)` : `Set "Connect as" username for ${peer.hostName}`}
                      >
                        {savedUser ? `as ${savedUser}` : 'Connect as'}
                      </button>
                    )}
                  </span>
                )
              })
            )}
            <button type="button" style={tabClose} title="Refresh the peer list" aria-label="Refresh peers" onClick={() => void loadPeers()}>↻</button>
          </div>
          {connectAsEditor && (
            <div style={connectAsBar} data-testid="terminal-connect-as-bar">
              <span>Connect to {connectAsEditor.peer.hostName} as</span>
              <input
                autoFocus
                style={connectAsInput}
                value={connectAsEditor.value}
                placeholder="username"
                aria-label={`Connect as for ${connectAsEditor.peer.hostName}`}
                onChange={(e) => setConnectAsEditor({ ...connectAsEditor, value: e.target.value, error: null })}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') submitConnectAsBar(true)
                  else if (e.key === 'Escape') setConnectAsEditor(null)
                }}
              />
              <button type="button" style={btn(false)} onClick={() => submitConnectAsBar(true)}>Save & connect</button>
              <button type="button" style={btn(false)} onClick={() => submitConnectAsBar(false)}>Save</button>
              {getSavedSshUser(savedUsers, connectAsEditor.peer.dnsName) && (
                <button
                  type="button"
                  style={btn(false)}
                  onClick={() => {
                    persistPeerUser(connectAsEditor.peer.dnsName, null)
                    setConnectAsEditor(null)
                  }}
                >
                  Clear
                </button>
              )}
              <button type="button" style={btn(false)} onClick={() => setConnectAsEditor(null)}>Cancel</button>
              {connectAsEditor.error && <span style={connectAsErr}>{connectAsEditor.error}</span>}
            </div>
          )}
          <div style={body}>
            <div ref={hostRef} style={host} />
            {error && !active?.exit && (
              <div style={exitBar} role="alert">
                <span>{error}</span>
              </div>
            )}
            {active?.exit && (
              <div style={exitBar} role="status">
                {error && (
                  <div style={connectAsErr} role="alert" data-testid="terminal-exit-error">
                    {error}
                  </div>
                )}
                <div style={exitRow}>
                  <span>{describeExit(active.exit, active.shell)}</span>
                  <button type="button" style={btn(false)} onClick={() => void openTab({ cols: 80, rows: 24, command: active.command, title: active.title, peer: active.peer })}>Start it again</button>
                  <button type="button" style={btn(false)} onClick={() => void closeTab(active.id)}>Close tab</button>
                </div>
                {activeDiagnosis && (
                  <div style={exitHint} data-testid="terminal-ssh-diagnosis">
                    {activeDiagnosis.message}
                  </div>
                )}
                {activeDiagnosis?.offerConnectAs && active.peer && !active.peer.sshConfigMatched && exitConnectAs?.tabId === active.id && (
                  <div style={exitRow} data-testid="terminal-exit-connect-as">
                    <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      <span>Connect as</span>
                      <input
                        style={connectAsInput}
                        value={exitConnectAs.value}
                        placeholder="username"
                        aria-label={`Connect as for ${active.peer.hostName}`}
                        onChange={(e) => setExitConnectAs({ ...exitConnectAs, value: e.target.value, error: null })}
                        onKeyDown={(e) => { if (e.key === 'Enter') submitExitConnectAs() }}
                      />
                    </label>
                    <button type="button" style={btn(false)} onClick={submitExitConnectAs}>Save & connect</button>
                    {exitConnectAs.error && <span style={connectAsErr}>{exitConnectAs.error}</span>}
                  </div>
                )}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  )
}
