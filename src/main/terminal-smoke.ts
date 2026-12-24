// Terminal pane smoke — three halves, all headless (ELECTRON_RUN_AS_NODE, real ptys):
//
//   A. the pure model (@shared/terminal): scrollback bounds, exit prose, token→theme mapping.
//   B. the session manager (terminal-sessions.ts) with REAL node-pty: echo round-trip, scrollback
//      replay on a later attach (what a window reload / pop-out relies on), resize → SIGWINCH
//      (`stty size` reports the new geometry), Ctrl-C interrupts a foreground job, an exit is
//      reported with its code and the session stays listed, disposeAll leaves no live pid.
//   C. THE INVARIANT, asserted on the SOURCE — the absence of any wiring from a chat/agent message
//      to a pty write. Not a comment saying it does not exist: the chat-path files must not mention
//      the pty, the pty files must not mention the chat path, node-pty must be imported in exactly
//      one file, TERMINAL_WRITE must be referenced by exactly the three files of the keyboard path,
//      and every terminal IPC handler must run the Beacon-window-frame guard.
//      House rule (guards prove themselves): the predicates run against embedded fixtures FIRST —
//      one that contains the forbidden wiring, one that is clean — and the smoke exits 2 if a
//      predicate cannot tell them apart. Mutation-tested once against a real wiring (see the
//      Phase 1 commit).
//
// Run: npm run smoke:terminal
import { execFileSync, spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ScrollbackBuffer, TERMINAL_TOKEN_MAP, defaultTitle, describeExit, isTerminalOpenError, xtermThemeFromTokens } from '@shared/terminal'
import { TerminalSessions, resolveProgram, shellEnv, type TerminalSink } from './terminal-sessions'
import {
  canAcceptNewHostKey,
  diagnoseSshFailure,
  getSavedSshUser,
  isSafeSshHost,
  isSafeSshUser,
  parseAgentIdentities,
  parseSavedSshUsers,
  parseTailscaleStatus,
  sshCommand,
  sshConfigCandidates,
  sshReadiness,
  validateTerminalSshCommand,
  withSavedSshUser,
  type SshTargetTrust
} from '@shared/tailscale'
import { resolvePeersSshTargetsWithTrust, tailnetStatus } from './tailnet'

let failures = 0
let sections = 0
function assert(cond: boolean, what: string): void {
  console.log(`[smoke] ${cond ? 'PASS' : 'FAIL'}  ${what}`)
  if (!cond) failures++
}
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
async function until(pred: () => boolean, ms: number): Promise<boolean> {
  const t0 = Date.now()
  while (Date.now() - t0 < ms) {
    if (pred()) return true
    await sleep(25)
  }
  return pred()
}

// ── C's predicates (pure, on source text) — defined first so the self-test can run first ──────
const SRC = join(fileURLToPath(import.meta.url), '../../../src')
const read = (rel: string): string => readFileSync(join(SRC, rel), 'utf8')
function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) walk(full, out)
    else if (/\.(ts|tsx)$/.test(name)) out.push(full)
  }
  return out
}
/** Code only: line + block comments stripped, so prose cannot mask or fake a hit. */
const code = (src: string): string => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
/** Does a chat-path source mention the pty at all (any identifier of the terminal feature)?
 *  The first draft required a dot BEFORE `terminal.` and the self-test caught it: a bare
 *  `terminal.write(` in a chat file would have passed. */
const mentionsPty = (src: string): boolean =>
  /node-pty|\bpty\b|TERMINAL_|terminal-sessions|terminal-ipc|killAllTerminals|registerTerminalHandlers|\bterminal\.|TerminalSessions/i.test(code(src))
/** Does a pty-side source reach for the agent/daemon path? */
const touchesAgentPath = (src: string): boolean =>
  /CHAT_|GATEWAY_EVENT|onStream|onGateway|getConnection|getCache|ConnectionManager|RestClient|\/api\/|daemon|broadcast\(|cache\/service|connection\//.test(code(src))
/** Is every ipcMain handler in the file guarded (one guard call per handler registration)? */
function guardsAllHandlers(src: string): boolean {
  const handlers = (src.match(/ipcMain\.(handle|on)\(/g) ?? []).length
  const guards = (src.match(/isBeaconWindowFrame\(e\)/g) ?? []).length
  return handlers > 0 && guards === handlers
}
/** Imports of a module, as specifiers. */
const importsOf = (src: string): string[] => [...src.matchAll(/from '([^']+)'/g)].map((m) => m[1])

// Fixtures — the self-test. A predicate that passes the dirty fixture is a note, not a guard.
const DIRTY_CHAT = `const onStreamFrame = (f) => { broadcast(IPC.CHAT_STREAM, f); terminal.write(sid, f.text) }`
const CLEAN_CHAT = `const onStreamFrame = (f) => { broadcast(IPC.CHAT_STREAM, f); maybeNotifyTask(f) }`
const DIRTY_PTY = `import { ConnectionManager } from './connection'\nconnection.on('stream', (f) => manager().write(id, f.text))`
const CLEAN_PTY = `import { ipcMain } from 'electron'\nipcMain.on(IPC.TERMINAL_WRITE, (e, id, data) => { if (!isBeaconWindowFrame(e)) return; manager().write(id, data) })`
const UNGUARDED = `ipcMain.on(IPC.TERMINAL_WRITE, (e, id, data) => { if (!isBeaconWindowFrame(e)) return; w(id, data) })\nipcMain.handle(IPC.TERMINAL_OPEN, (e) => open())`
const GUARDED = `ipcMain.on(IPC.TERMINAL_WRITE, (e, id, data) => { if (!isBeaconWindowFrame(e)) return; w(id, data) })\nipcMain.handle(IPC.TERMINAL_OPEN, (e) => { if (!isBeaconWindowFrame(e)) return null; return open() })`
/** Does a renderer surface that lives in a satellite window close itself? A renderer-initiated
 *  window.close() DESTROYS the BrowserWindow, bypassing the cancelable 'close' the satellite
 *  relies on to hide instead (measured 2026-09-03) — for a window hosting a WebContentsView that
 *  is the teardown that hung main. Comments stripped: the sentence above must not count. */
const closesItself = (src: string): boolean => /\bwindow\.close\(/.test(code(src))
const DIRTY_CLOSE = `const popIn = () => { window.beacon?.terminal.popIn(); window.close() }`
const CLEAN_CLOSE = `// never window.close() here\nconst popIn = () => { window.beacon?.terminal.popIn() }`
const selfTest: Array<[boolean, string]> = [
  [closesItself(DIRTY_CLOSE) === true, 'closesItself flags a satellite pane calling window.close()'],
  [closesItself(CLEAN_CLOSE) === false, 'closesItself ignores the word in a comment'],
  [mentionsPty(DIRTY_CHAT) === true, 'mentionsPty flags a chat frame written into a pty'],
  [mentionsPty(CLEAN_CHAT) === false, 'mentionsPty passes a clean chat path'],
  [touchesAgentPath(DIRTY_PTY) === true, 'touchesAgentPath flags a pty fed by the connection'],
  [touchesAgentPath(CLEAN_PTY) === false, 'touchesAgentPath passes the keyboard-only handler'],
  [guardsAllHandlers(UNGUARDED) === false, 'guardsAllHandlers flags one unguarded handler'],
  [guardsAllHandlers(GUARDED) === true, 'guardsAllHandlers passes when every handler checks the sender']
]
for (const [ok, what] of selfTest) {
  if (!ok) {
    console.error(`[smoke] SELF-TEST FAILED: ${what} — the invariant guard cannot detect its own target; refusing to report.`)
    process.exit(2)
  }
}
console.log(`[smoke] self-test: ${selfTest.length}/${selfTest.length} predicates discriminate`)

async function main(): Promise<void> {
  // ── A. pure model ───────────────────────────────────────────────────────────
  console.log('\n[smoke] === A. pure model ===')
  sections++
  {
    const b = new ScrollbackBuffer(10)
    b.push('aaaa'); b.push('bbbb'); b.push('cccc')
    assert(b.snapshot() === 'bbbbcccc' && b.size === 8, 'scrollback evicts whole chunks from the front to stay under the limit')
    b.push('x'.repeat(25))
    assert(b.snapshot() === 'x'.repeat(10), 'a chunk larger than the limit keeps only its tail')
    const empty = new ScrollbackBuffer(10); empty.push('')
    assert(empty.size === 0 && empty.snapshot() === '', 'empty pushes are ignored')
    assert(describeExit({ exitCode: 0, at: 0 }, '/bin/zsh') === 'zsh exited', 'exit 0 prose')
    assert(describeExit({ exitCode: 3, at: 0 }, '/bin/zsh') === 'zsh exited with code 3', 'non-zero exit prose carries the code')
    assert(describeExit({ exitCode: 0, signal: 9, at: 0 }, 'ssh') === 'ssh was killed by signal 9', 'signal prose carries the signal')
    assert(defaultTitle(['/bin/zsh', '-l']) === 'zsh' && defaultTitle(['ssh', 'mini']) === 'ssh mini' && defaultTitle(['ssh', '-o', 'BatchMode=yes', 'box']) === 'ssh box', 'tab titles: shell basename / ssh host (after its -o options)')
    const theme = xtermThemeFromTokens((n) => (n === '--ink' ? ' #fff ' : n === '--c-base' ? '#000' : ''))
    assert(theme.foreground === '#fff' && theme.background === '#000' && theme.cursorAccent === '#000' && !('cursor' in theme), 'theme maps tokens, trims, and OMITS unresolved ones (xterm keeps its default)')
    assert(Object.values(TERMINAL_TOKEN_MAP).every((t) => t.startsWith('--')), 'every theme colour is a token reference, not a literal')
    const env = shellEnv({ ELECTRON_RUN_AS_NODE: '1', PATH: '/usr/bin' })
    assert(!('ELECTRON_RUN_AS_NODE' in env) && env.TERM === 'xterm-256color' && env.PATH === '/usr/bin', 'shell env drops Electron switches, sets TERM, keeps the rest')
  }

  // ── A2. tailnet model (Phase 4) — pure, on a synthetic status (no addresses: the pre-commit guard) ──
  console.log('\n[smoke] === A2. tailnet peers + ssh readiness ===')
  {
    const status = parseTailscaleStatus({
      BackendState: 'Running',
      Peer: {
        a: { HostName: 'box-one', DNSName: 'box-one.example.internal.', OS: 'linux', Online: true, SSH_HostKeys: ['ssh-ed25519 AAAA'] },
        b: { HostName: 'box-two', DNSName: 'box-two.example.internal.', OS: 'linux', Online: true },
        c: { HostName: 'box-off', DNSName: 'box-off.example.internal.', OS: 'macOS', Online: false },
        d: { HostName: 'phone', DNSName: 'phone.example.internal.', OS: 'iOS', Online: true },
        e: { nonsense: true }
      }
    })
    assert(status.backendState === 'Running' && status.peers.map((p) => p.hostName).join(',') === 'box-one,box-two,box-off', `parses peers, drops phones + junk, online first: ${status.peers.map((p) => p.hostName).join(',')}`)
    assert(status.peers[0].dnsName === 'box-one.example.internal' && status.peers[0].tailscaleSsh && !status.peers[1].tailscaleSsh, 'trailing dot stripped; Tailscale SSH read from SSH_HostKeys')
    assert(parseTailscaleStatus(null).peers.length === 0 && parseTailscaleStatus('x').peers.length === 0, 'junk status → no peers, no throw')
    const [one, two, off] = status.peers
    assert(sshReadiness(one, { agentIdentities: 0 }).ok === true && (sshReadiness(one, { agentIdentities: 0 }) as { mode: string }).mode === 'tailscale-ssh', 'Tailscale SSH peer is ready with an EMPTY agent (ACLs authorize, nothing stored)')
    assert(sshReadiness(two, { agentIdentities: 2 }).ok === true && (sshReadiness(two, { agentIdentities: 2 }) as { mode: string }).mode === 'agent', 'a plain peer is ready when the agent holds identities')
    const refused = sshReadiness(two, { agentIdentities: 0 })
    assert(refused.ok === false && /Tailscale SSH is not enabled on box-two/.test(refused.reason) && /holds no identities/.test(refused.reason) && /will not ask for a password/.test(refused.reason), 'neither → refused with BOTH reasons and the no-password promise')
    assert(sshReadiness(two, { agentIdentities: -1 }).ok === false && /no ssh-agent is reachable/.test((sshReadiness(two, { agentIdentities: -1 }) as { reason: string }).reason), 'no agent at all → says so')
    assert(sshReadiness(off, { agentIdentities: 5 }).ok === false && /offline/.test((sshReadiness(off, { agentIdentities: 5 }) as { reason: string }).reason), 'an offline peer is refused even with keys')
    const cmdDefault = sshCommand(one)
    assert(
      cmdDefault !== null &&
        cmdDefault[0] === 'ssh' &&
        cmdDefault[cmdDefault.length - 1] === 'box-one.example.internal' &&
        cmdDefault.includes('BatchMode=yes') &&
        cmdDefault.includes('PasswordAuthentication=no') &&
        cmdDefault.includes('KbdInteractiveAuthentication=no') &&
        cmdDefault.includes('StrictHostKeyChecking=yes') &&
        !cmdDefault.includes('StrictHostKeyChecking=accept-new'),
      `ssh argv defaults to StrictHostKeyChecking=yes and switches every interactive credential path off: ${cmdDefault?.join(' ')}`
    )
    const cmdAcceptNew = sshCommand(one, { acceptNewHostKey: true })
    assert(
      cmdAcceptNew !== null &&
        cmdAcceptNew.includes('StrictHostKeyChecking=accept-new') &&
        cmdAcceptNew.includes('BatchMode=yes') &&
        cmdAcceptNew.includes('PasswordAuthentication=no') &&
        cmdAcceptNew.includes('KbdInteractiveAuthentication=no') &&
        cmdAcceptNew[cmdAcceptNew.length - 2] === '--' &&
        cmdAcceptNew[cmdAcceptNew.length - 1] === 'box-one.example.internal',
      `listed tailnet peer argv uses StrictHostKeyChecking=accept-new with -- separator and no-password flags: ${cmdAcceptNew?.join(' ')}`
    )

    // Saved "Connect as" username helpers + sshCommand -l wiring
    {
      let saved = parseSavedSshUsers(null)
      saved = withSavedSshUser(saved, 'box-two.example.internal', 'alice')
      saved = withSavedSshUser(saved, '-badhost', 'bob')
      saved = withSavedSshUser(saved, 'box-one.example.internal', '-evil')
      const roundTripped = parseSavedSshUsers(JSON.stringify({ ...saved, '-injected': 'root', 'box-three.example.internal': 'bad user' }))
      assert(
        roundTripped['box-two.example.internal'] === 'alice' &&
          getSavedSshUser(roundTripped, 'box-two.example.internal') === 'alice' &&
          getSavedSshUser(roundTripped, 'constructor') === undefined &&
          Object.keys(roundTripped).length === 1,
        'saved Connect-as username persists valid usernames, drops bad keys/flag-like usernames, and resists prototype keys'
      )
      const cleared = withSavedSshUser(roundTripped, 'box-two.example.internal', '')
      assert(!('box-two.example.internal' in cleared), 'clearing Connect-as removes the remembered username')
      const cmdWithUser = sshCommand(two, { user: roundTripped['box-two.example.internal'], acceptNewHostKey: true })
      assert(
        cmdWithUser !== null &&
          cmdWithUser.includes('-l') &&
          cmdWithUser[cmdWithUser.indexOf('-l') + 1] === 'alice' &&
          cmdWithUser[cmdWithUser.length - 1] === 'box-two.example.internal',
        `saved username is passed via -l before -- target: ${cmdWithUser?.join(' ')}`
      )
      assert(sshCommand(two, { user: '-oProxyCommand=id', acceptNewHostKey: true }) === null, 'sshCommand refuses a username starting with "-"')
      assert(sshCommand(two, { user: 'alice bob', acceptNewHostKey: true }) === null, 'sshCommand refuses a username with spaces')
    }

    // Bad host names (leading "-", spaces, option injection) refused everywhere
    {
      const badDash = { hostName: '-oProxyCommand=id', dnsName: '-evil.example.internal', os: 'linux', online: true, tailscaleSsh: true }
      const badSpace = { hostName: 'box one', dnsName: 'box one.example.internal', os: 'linux', online: true, tailscaleSsh: true }
      const badAt = { hostName: 'root@box', dnsName: 'root@box.example.internal', os: 'linux', online: true, tailscaleSsh: true }
      assert(
        !isSafeSshHost('-evil') &&
          !isSafeSshUser('-root') &&
          sshConfigCandidates(badDash).length === 0 &&
          sshCommand(badDash, { acceptNewHostKey: true }) === null &&
          sshCommand(badSpace, { acceptNewHostKey: true }) === null &&
          sshCommand(badAt, { acceptNewHostKey: true }) === null &&
          sshReadiness(badDash, { agentIdentities: 2 }).ok === false,
        'bad host names (leading "-", spaces, "@") are refused by candidates, readiness, and sshCommand'
      )
    }

    // Main-process host-trust validator: accept-new ONLY for peers listed by tailscale status
    // whose ssh -G hostname stays on the peer (target / dnsName / Tailscale IP) and whose
    // ssh -G stricthostkeychecking is not yes/true; all four safety options REQUIRED; no
    // trailing/duplicate options.
    {
      const fakeTsIp = [100, 64, 0, 42].join('.')
      const listed = new Map<string, SshTargetTrust>([
        ['box-one', { peer: { dnsName: 'box-one.example.internal', ips: [fakeTsIp] }, effective: { hostname: 'box-one.example.internal', strictHostKeyChecking: 'ask' } }],
        ['box-one.example.internal', { peer: { dnsName: 'box-one.example.internal', ips: [fakeTsIp] }, effective: { hostname: 'box-one.example.internal', strictHostKeyChecking: 'ask' } }],
        ['box-lan', { peer: { dnsName: 'box-lan.example.internal', ips: [fakeTsIp] }, effective: { hostname: '192.168.50.10', strictHostKeyChecking: 'ask' } }],
        ['box-tsip', { peer: { dnsName: 'box-tsip.example.internal', ips: [fakeTsIp] }, effective: { hostname: fakeTsIp, strictHostKeyChecking: 'ask' } }],
        ['box-strict', { peer: { dnsName: 'box-strict.example.internal', ips: [fakeTsIp] }, effective: { hostname: 'box-strict.example.internal', strictHostKeyChecking: 'true' } }],
        ['box-strict-yes', { peer: { dnsName: 'box-strict-yes.example.internal', ips: [fakeTsIp] }, effective: { hostname: 'box-strict-yes.example.internal', strictHostKeyChecking: 'yes' } }]
      ])
      const lanPeer = { hostName: 'box-lan', dnsName: 'box-lan.example.internal', sshTarget: 'box-lan', os: 'linux', online: true, tailscaleSsh: false, ips: [fakeTsIp] }
      const tsIpPeer = { hostName: 'box-tsip', dnsName: 'box-tsip.example.internal', sshTarget: 'box-tsip', os: 'linux', online: true, tailscaleSsh: false, ips: [fakeTsIp] }
      const strictPeer = { hostName: 'box-strict', dnsName: 'box-strict.example.internal', sshTarget: 'box-strict', os: 'linux', online: true, tailscaleSsh: false, ips: [fakeTsIp] }
      const strictYesPeer = { hostName: 'box-strict-yes', dnsName: 'box-strict-yes.example.internal', sshTarget: 'box-strict-yes', os: 'linux', online: true, tailscaleSsh: false, ips: [fakeTsIp] }
      assert(
        canAcceptNewHostKey('box-tsip', tsIpPeer, { hostname: fakeTsIp, strictHostKeyChecking: 'ask' }) === true &&
          canAcceptNewHostKey('box-lan', lanPeer, { hostname: '192.168.50.10', strictHostKeyChecking: 'ask' }) === false &&
          canAcceptNewHostKey('box-lan', lanPeer, { hostname: 'public.example.org', strictHostKeyChecking: 'ask' }) === false &&
          canAcceptNewHostKey('box-strict', strictPeer, { hostname: 'box-strict', strictHostKeyChecking: 'true' }) === false &&
          canAcceptNewHostKey('box-strict', strictPeer, { hostname: 'box-strict', strictHostKeyChecking: 'yes' }) === false &&
          canAcceptNewHostKey('box-strict', strictPeer, null) === false,
        'canAcceptNewHostKey allows target/dnsName/Tailscale IP when not strict, and refuses LAN/public HostName, StrictHostKeyChecking yes/true, and missing ssh -G'
      )
      assert(
        validateTerminalSshCommand(sshCommand(one, { acceptNewHostKey: true })!, listed) === null &&
          validateTerminalSshCommand(sshCommand(tsIpPeer, { acceptNewHostKey: true })!, listed) === null &&
          validateTerminalSshCommand(sshCommand(lanPeer, { acceptNewHostKey: true })!, listed) !== null &&
          validateTerminalSshCommand(sshCommand(lanPeer, { acceptNewHostKey: false })!, listed) === null &&
          validateTerminalSshCommand(sshCommand(strictPeer, { acceptNewHostKey: true })!, listed) !== null &&
          validateTerminalSshCommand(sshCommand(strictPeer, { acceptNewHostKey: false })!, listed) === null &&
          validateTerminalSshCommand(sshCommand(strictYesPeer, { acceptNewHostKey: true })!, listed) !== null &&
          validateTerminalSshCommand(sshCommand(two, { acceptNewHostKey: true })!, listed) !== null &&
          validateTerminalSshCommand(sshCommand(two, { acceptNewHostKey: false })!, listed) === null &&
          validateTerminalSshCommand(['ssh', 'box-one'], listed) !== null &&
          validateTerminalSshCommand(['ssh', '-o', 'StrictHostKeyChecking=accept-new', '--', 'box-one'], listed) !== null &&
          validateTerminalSshCommand(['ssh', '-o', 'BatchMode=yes', '-o', 'PasswordAuthentication=no', '-o', 'KbdInteractiveAuthentication=no', '--', 'box-one'], listed) !== null &&
          validateTerminalSshCommand(['ssh', '-o', 'BatchMode=yes', '-o', 'PasswordAuthentication=no', '-o', 'KbdInteractiveAuthentication=no', '-o', 'StrictHostKeyChecking=yes', '-o', 'StrictHostKeyChecking=accept-new', '--', 'box-one'], listed) !== null &&
          validateTerminalSshCommand(['ssh', '-o', 'BatchMode=yes', '-o', 'PasswordAuthentication=no', '-o', 'KbdInteractiveAuthentication=no', '-o', 'StrictHostKeyChecking=yes', 'box-one', '-o', 'StrictHostKeyChecking=accept-new'], listed) !== null &&
          validateTerminalSshCommand(['ssh', '-o', 'BatchMode=yes', '-o', 'PasswordAuthentication=no', '-o', 'KbdInteractiveAuthentication=no', '-o', 'StrictHostKeyChecking=yes', 'box-one', 'id'], listed) !== null &&
          validateTerminalSshCommand(['ssh', '-o', 'BatchMode=yes', '-o', 'PasswordAuthentication=no', '-o', 'KbdInteractiveAuthentication=no', '-o', 'StrictHostKeyChecking=yes', '-l', 'alice', '-l', 'bob', '--', 'box-one'], listed) !== null &&
          validateTerminalSshCommand(['ssh', '-o', 'StrictHostKeyChecking=no', '--', 'box-one'], listed) !== null &&
          validateTerminalSshCommand(['ssh', '-o', 'ProxyCommand=id', '--', 'box-one'], listed) !== null &&
          validateTerminalSshCommand(['ssh', '-o', 'BatchMode=no', '--', 'box-one'], listed) !== null &&
          validateTerminalSshCommand(['ssh', '-o', 'BatchMode=yes', '-o', 'PasswordAuthentication=no', '-o', 'KbdInteractiveAuthentication=no', '-o', 'StrictHostKeyChecking=accept-new', '--', '-evil'], new Map([['-evil', { peer: { dnsName: '-evil', ips: [] }, effective: { hostname: '-evil', strictHostKeyChecking: 'ask' } }]])) !== null,
        'validateTerminalSshCommand enforces Tailscale-only HostName + non-strict check for accept-new, requires all safety options, and rejects trailing args, duplicates, and bad hosts'
      )
    }

    // Real `ssh -G` resolution against a synthetic ssh config (made-up names only)
    {
      const tmpDir = mkdtempSync(join(tmpdir(), 'beacon-ssh-g-'))
      try {
        const fakeTsIp = [100, 64, 0, 42].join('.')
        const cfg = join(tmpDir, 'ssh_config')
        writeFileSync(
          cfg,
          [
            'Host box-alpha',
            '  HostName box-alpha.example.internal',
            '  User alice',
            `  IdentityFile ${join(tmpDir, 'id_alpha')}`,
            '',
            'Host box-beta',
            '  User bob',
            '',
            'Host box-lan',
            '  HostName 192.168.50.10',
            '  User alice',
            '',
            'Host box-tsip',
            `  HostName ${fakeTsIp}`,
            '  User alice',
            '',
            'Host box-strict',
            '  HostName box-strict.example.internal',
            '  StrictHostKeyChecking yes',
            '',
            'Host *.wild.invalid',
            '  User carol',
            '',
            'Host *',
            '  User defaultuser',
            '  ServerAliveInterval 60',
            ''
          ].join('\n'),
          'utf8'
        )
        const syntheticPeers = [
          { hostName: 'alpha-host', dnsName: 'box-alpha.example.internal', os: 'linux', online: true, tailscaleSsh: false, ips: [fakeTsIp] },
          { hostName: 'box-beta', dnsName: 'alt-beta.example.internal', os: 'linux', online: true, tailscaleSsh: false, ips: [fakeTsIp] },
          { hostName: 'box-lan', dnsName: 'box-lan.example.internal', os: 'linux', online: true, tailscaleSsh: false, ips: [fakeTsIp] },
          { hostName: 'box-tsip', dnsName: 'box-tsip.example.internal', os: 'linux', online: true, tailscaleSsh: false, ips: [fakeTsIp] },
          { hostName: 'box-strict', dnsName: 'box-strict.example.internal', os: 'linux', online: true, tailscaleSsh: false, ips: [fakeTsIp] },
          { hostName: 'box-wild', dnsName: 'box-wild.wild.invalid', os: 'linux', online: true, tailscaleSsh: false, ips: [fakeTsIp] },
          { hostName: 'box-plain', dnsName: 'box-plain.example.internal', os: 'linux', online: true, tailscaleSsh: false, ips: [fakeTsIp] },
          { hostName: '-bad-host', dnsName: '-bad-dns.example.internal', os: 'linux', online: true, tailscaleSsh: false }
        ]
        const { peers: resolved, trust } = await resolvePeersSshTargetsWithTrust(syntheticPeers, process.env, cfg)
        const [rAlpha, rBeta, rLan, rTsIp, rStrict, rWild, rPlain, rBad] = resolved
        assert(
          rAlpha.sshTarget === 'box-alpha' &&
            rAlpha.sshConfigMatched === true &&
            rAlpha.sshConfigHasIdentityFile === true &&
            rAlpha.sshAcceptNew === true &&
            sshReadiness(rAlpha, { agentIdentities: 0 }).ok === true,
          `ssh -G config match (first label of dnsName): target=${rAlpha.sshTarget} matched=${rAlpha.sshConfigMatched} acceptNew=${rAlpha.sshAcceptNew}`
        )
        assert(
          rBeta.sshTarget === 'box-beta' &&
            rBeta.sshConfigMatched === true &&
            rBeta.sshConfigHasIdentityFile === false &&
            rBeta.sshAcceptNew === true,
          `ssh -G config match (fallback to hostName when first label misses): target=${rBeta.sshTarget} matched=${rBeta.sshConfigMatched} acceptNew=${rBeta.sshAcceptNew}`
        )
        assert(
          rLan.sshTarget === 'box-lan' &&
            rLan.sshConfigMatched === true &&
            rLan.sshAcceptNew === false &&
            sshCommand(rLan, { acceptNewHostKey: rLan.sshAcceptNew })?.includes('StrictHostKeyChecking=yes') === true &&
            validateTerminalSshCommand(sshCommand(rLan, { acceptNewHostKey: true })!, trust) !== null &&
            validateTerminalSshCommand(sshCommand(rLan, { acceptNewHostKey: false })!, trust) === null,
          'ssh -G with LAN HostName disables accept-new and main-process validator refuses accept-new while allowing StrictHostKeyChecking=yes'
        )
        assert(
          rTsIp.sshTarget === 'box-tsip' &&
            rTsIp.sshConfigMatched === true &&
            rTsIp.sshAcceptNew === true &&
            sshCommand(rTsIp, { acceptNewHostKey: rTsIp.sshAcceptNew })?.includes('StrictHostKeyChecking=accept-new') === true &&
            validateTerminalSshCommand(sshCommand(rTsIp, { acceptNewHostKey: true })!, trust) === null,
          'ssh -G with Tailscale IP HostName matching peer.ips enables accept-new and passes main-process validator'
        )
        assert(
          rStrict.sshTarget === 'box-strict' &&
            rStrict.sshConfigMatched === true &&
            rStrict.sshAcceptNew === false &&
            sshCommand(rStrict, { acceptNewHostKey: rStrict.sshAcceptNew })?.includes('StrictHostKeyChecking=yes') === true &&
            validateTerminalSshCommand(sshCommand(rStrict, { acceptNewHostKey: true })!, trust) !== null &&
            validateTerminalSshCommand(sshCommand(rStrict, { acceptNewHostKey: false })!, trust) === null,
          'ssh -G with StrictHostKeyChecking yes disables accept-new and main-process validator refuses accept-new'
        )
        assert(
          rWild.sshTarget === 'box-wild.wild.invalid' &&
            rWild.sshConfigMatched === true &&
            rWild.sshConfigHasIdentityFile === false &&
            rWild.sshAcceptNew === true,
          `ssh -G full-dnsName config match (*.wild.invalid): target=${rWild.sshTarget} matched=${rWild.sshConfigMatched}`
        )
        assert(
          rPlain.sshTarget === 'box-plain.example.internal' &&
            rPlain.sshConfigMatched === false &&
            rPlain.sshConfigHasIdentityFile === false &&
            rPlain.sshAcceptNew === true,
          `ssh -G no match (Host * User does not false-match; falls back to full dnsName): target=${rPlain.sshTarget} matched=${rPlain.sshConfigMatched}`
        )
        assert(
          rBad.sshTarget === undefined &&
            rBad.sshConfigMatched === false &&
            rBad.sshAcceptNew === false &&
            sshCommand(rBad, { acceptNewHostKey: true }) === null,
          'ssh -G refuses peer whose dnsName and hostName start with "-"'
        )

        // Two peers with one name (a re-installed machine, its old entry still listed) pick the same target.
        // The stale one takes one more probe, so it finishes last; the live one's button must still work.
        const staleTsIp = [100, 64, 0, 43].join('.')
        const twins = await resolvePeersSshTargetsWithTrust(
          [
            { hostName: 'box-tsip', dnsName: 'box-tsip.example.internal', os: 'linux', online: true, tailscaleSsh: false, ips: [fakeTsIp] },
            { hostName: 'box-tsip', dnsName: 'box-stale.example.internal', os: 'linux', online: false, tailscaleSsh: false, ips: [staleTsIp] }
          ],
          process.env,
          cfg
        )
        const [rLive, rStale] = twins.peers
        assert(
          rLive.sshTarget === 'box-tsip' &&
            rStale.sshTarget === 'box-tsip' &&
            rLive.sshAcceptNew === true &&
            rStale.sshAcceptNew === false &&
            validateTerminalSshCommand(sshCommand(rLive, { acceptNewHostKey: true })!, twins.trust) === null &&
            validateTerminalSshCommand(sshCommand(rStale, { acceptNewHostKey: false })!, twins.trust) === null,
          'two peers sharing a name: the stale one does not block accept-new for the live one'
        )

        // Global `Host *` with `StrictHostKeyChecking yes` must ALSO disable accept-new for unmatched peers
        const strictGlobalCfg = join(tmpDir, 'ssh_config_strict_global')
        writeFileSync(strictGlobalCfg, 'Host *\n  StrictHostKeyChecking yes\n', 'utf8')
        const strictGlobalRes = await resolvePeersSshTargetsWithTrust(
          [{ hostName: 'box-plain', dnsName: 'box-plain.example.internal', os: 'linux', online: true, tailscaleSsh: false, ips: [fakeTsIp] }],
          process.env,
          strictGlobalCfg
        )
        const rGlobalStrict = strictGlobalRes.peers[0]
        assert(
          rGlobalStrict.sshTarget === 'box-plain.example.internal' &&
            rGlobalStrict.sshConfigMatched === false &&
            rGlobalStrict.sshAcceptNew === false &&
            validateTerminalSshCommand(sshCommand(rGlobalStrict, { acceptNewHostKey: true })!, strictGlobalRes.trust) !== null &&
            validateTerminalSshCommand(sshCommand(rGlobalStrict, { acceptNewHostKey: false })!, strictGlobalRes.trust) === null,
          'global Host * StrictHostKeyChecking yes disables accept-new even for unmatched peers'
        )
      } finally {
        rmSync(tmpDir, { recursive: true, force: true })
      }
    }

    // Failure diagnosis prose
    {
      const permNoCfg = diagnoseSshFailure('alice@box-plain.example.internal: Permission denied (publickey).', 255, { target: 'box-plain.example.internal', sshConfigMatched: false })
      const permWithCfg = diagnoseSshFailure('alice@box-alpha: Permission denied (publickey).', 255, { target: 'box-alpha', sshConfigMatched: true })
      const changed = diagnoseSshFailure('WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED!\nHost key verification failed.', 255, { target: 'box-plain.example.internal', sshConfigMatched: false })
      const refusedConn = diagnoseSshFailure('ssh: connect to host box-plain port 22: Connection refused', 255, { target: 'box-plain' })
      const timedOut = diagnoseSshFailure('ssh: connect to host box-plain port 22: Operation timed out', 255, { target: 'box-plain' })
      const dnsFail = diagnoseSshFailure('ssh: Could not resolve hostname nowhere.invalid: nodename nor servname provided', 255, { target: 'nowhere.invalid' })
      assert(
        diagnoseSshFailure('ok', 0) === null &&
          diagnoseSshFailure('Permission denied', 1) === null &&
          permNoCfg?.kind === 'permission-denied' && permNoCfg.offerConnectAs === true && /Connect as/.test(permNoCfg.message) &&
          permWithCfg?.kind === 'permission-denied' && permWithCfg.offerConnectAs === false && /~\/\.ssh\/config/.test(permWithCfg.message) &&
          changed?.kind === 'host-key-changed' && changed.offerConnectAs === false && /ssh-keygen -R box-plain\.example\.internal/.test(changed.message) &&
          refusedConn?.kind === 'connection-refused' &&
          timedOut?.kind === 'timeout' &&
          dnsFail?.kind === 'dns-failed',
        'diagnoseSshFailure classifies permission-denied (Connect as when unmatched), changed host key, connection refused, timeout, and DNS failure'
      )
    }

    assert(parseAgentIdentities('The agent has no identities.', 1) === 0 && parseAgentIdentities('256 SHA256:x a (ED25519)\n256 SHA256:y b (ED25519)\n', 0) === 2 && parseAgentIdentities('Could not open a connection to your authentication agent.', 2) === -1, 'ssh-add -l parsing: none / two / no agent')
    // Live report — this Mac's answer, reported not asserted (a CI box has no tailnet).
    const live = await tailnetStatus(process.env, homedir())
    console.log(`[smoke] tailscale on this Mac: available=${live.available} state=${live.backendState} peers=${live.peers.length} tailscale-ssh peers=${live.peers.filter((p) => p.tailscaleSsh).length} agent identities=${live.agentIdentities}${live.error ? ' error=' + live.error : ''}`)
    assert(typeof live.available === 'boolean' && Array.isArray(live.peers), 'tailnetStatus answers with a description, never a throw')
  }

  // ── B. real ptys ────────────────────────────────────────────────────────────
  console.log('\n[smoke] === B. session manager with real node-pty ===')
  sections++
  const mgr = new TerminalSessions({ shell: '/bin/zsh', shellArgs: ['-f'], home: homedir(), env: process.env, scrollbackLimit: 64 * 1024 })
  let outA = ''
  const exits: Array<{ id: string; code: number }> = []
  const sinkA: TerminalSink = { data: (_id, c) => { outA += c }, exit: (id, ex) => exits.push({ id, code: ex.exitCode }) }
  const opened = mgr.open({ cols: 80, rows: 24 })
  if (isTerminalOpenError(opened)) { console.error('[smoke] cannot open a shell:', opened.error); process.exit(1) }
  const s = opened
  assert(s.pid > 0 && s.exit === null && s.title === 'zsh' && s.cwd === homedir() && s.command[0] === '/bin/zsh', `open: pid ${s.pid}, title zsh, cwd home, argv kept`)
  assert(mgr.rename(s.id, '  build box  ') && mgr.get(s.id)?.title === 'build box', 'rename trims and applies')
  // Crashed-shell prose needs a REASON: a missing program is refused with a sentence, not spawned into a silent exit 1.
  const missing = mgr.open({ cols: 80, rows: 24, command: ['definitely-not-a-program-xyz'] })
  assert(isTerminalOpenError(missing) && /not installed or not on PATH/.test(missing.error), `a missing program is a described refusal: ${JSON.stringify(missing)}`)
  assert(mgr.list().length === 1, 'a refused open leaves no session behind')
  assert(resolveProgram('zsh', '/nonexistent:/bin', '/') === '/bin/zsh' && resolveProgram('/bin/zsh', '', '/') === '/bin/zsh' && resolveProgram('nope', '/bin', '/') === null, 'resolveProgram: PATH search, absolute path, and not-found')
  const first = mgr.attach(s.id, sinkA)
  assert(first !== null && first.session.id === s.id, 'attach returns the session')
  mgr.write(s.id, 'echo SMOKE_$((6*7))\r')
  assert(await until(() => /SMOKE_42/.test(outA), 5000), 'echo round-trips through the pty')

  // A later attach (a reloaded window, a popped-out window) must see the history without a restart.
  let outB = ''
  const sinkB: TerminalSink = { data: (_id, c) => { outB += c }, exit: () => undefined }
  const later = mgr.attach(s.id, sinkB)
  assert(later !== null && /SMOKE_42/.test(later.replay) && later.session.pid === s.pid, 'a later attach replays the scrollback for the SAME pid (no restart)')
  mgr.write(s.id, 'echo BOTH_$((2*2))\r')
  assert(await until(() => /BOTH_4/.test(outA) && /BOTH_4/.test(outB), 5000), 'both attached sinks receive new output')
  mgr.detach(s.id, sinkB)
  const bLen = outB.length
  mgr.write(s.id, 'echo AFTER_DETACH\r')
  assert(await until(() => /AFTER_DETACH\r\n/.test(outA), 5000) && outB.length === bLen, 'a detached sink receives nothing more')

  assert(mgr.resize(s.id, 100, 30) && mgr.get(s.id)?.cols === 100, 'resize is recorded')
  outA = ''
  mgr.write(s.id, 'stty size\r')
  assert(await until(() => /\r\n30 100\r\n/.test(outA), 5000), 'the pty reports the new geometry (SIGWINCH reached the shell)')

  outA = ''
  mgr.write(s.id, 'sleep 30\r')
  await sleep(400)
  mgr.write(s.id, '\x03')
  mgr.write(s.id, 'echo AFTER_$((1+1))\r')
  assert(await until(() => /AFTER_2/.test(outA), 3000), 'Ctrl-C interrupts a foreground job (the prompt came back within 3 s of a 30 s sleep)')

  mgr.write(s.id, 'exit 3\r')
  assert(await until(() => exits.some((e) => e.id === s.id && e.code === 3), 5000), 'exit is reported with its code')
  const afterExit = mgr.get(s.id)
  assert(afterExit !== null && afterExit.exit?.exitCode === 3, 'an exited session stays listed with its exit — the pane shows why, never a silent close')
  assert(mgr.write(s.id, 'x') === false, 'writes to an exited session are refused')
  assert(mgr.list().length === 1, 'list holds the exited session until closed')

  // A real `ssh` through the pane's own argv, to a name that cannot resolve: ssh's words + its exit
  // code land in the pane, and BatchMode guarantees no prompt ever could.
  {
    const sshOut: string[] = []
    const sshExit: number[] = []
    const nowhereCmd = sshCommand({ hostName: 'nowhere', dnsName: 'nowhere.invalid', os: 'linux', online: true, tailscaleSsh: false })
    assert(nowhereCmd !== null, 'sshCommand builds argv for nowhere.invalid')
    const sshSess = mgr.open({ cols: 80, rows: 24, command: nowhereCmd ?? undefined })
    if (isTerminalOpenError(sshSess)) { assert(false, `ssh could not be opened: ${sshSess.error}`) } else {
      mgr.attach(sshSess.id, { data: (_i, c) => sshOut.push(c), exit: (_i, ex) => sshExit.push(ex.exitCode) })
      assert(sshSess.title === 'ssh nowhere.invalid' && sshSess.command[0] === 'ssh', 'an ssh tab is titled after its host and keeps its argv')
      assert(await until(() => sshExit.length > 0, 15000), `ssh to an unresolvable host exited (code ${sshExit[0]})`)
      const text = sshOut.join('')
      assert(sshExit[0] === 255 && /resolve|not known|nodename/i.test(text), `ssh's own words reached the pane: ${JSON.stringify(text.trim().slice(0, 80))}`)
      assert(!/password|passphrase/i.test(text), 'no credential prompt in the output (BatchMode)')
      mgr.close(sshSess.id)
    }
  }

  // Real loopback sshd test: StrictHostKeyChecking=accept-new accepts a first-time host key
  // (never asking for a password) AND STILL REFUSES a CHANGED host key.
  {
    const sshdBin = resolveProgram('/usr/sbin/sshd', process.env.PATH, homedir()) ?? resolveProgram('sshd', process.env.PATH, homedir())
    const keygenBin = resolveProgram('ssh-keygen', process.env.PATH, homedir())
    assert(sshdBin !== null && keygenBin !== null, 'sshd and ssh-keygen available for live host-key test')
    if (sshdBin && keygenBin) {
      const tmpDir = mkdtempSync(join(tmpdir(), 'beacon-sshd-'))
      let activeSshd: ReturnType<typeof spawn> | null = null
      const stopSshd = async (): Promise<void> => {
        if (!activeSshd) return
        const p = activeSshd
        activeSshd = null
        try { p.kill('SIGTERM') } catch { /* already gone */ }
        await new Promise<void>((resolve) => {
          const t = setTimeout(() => { try { p.kill('SIGKILL') } catch { /* ignore */ }; resolve() }, 1500)
          p.once('exit', () => { clearTimeout(t); resolve() })
        })
      }
      const pickFreePort = (): Promise<number> =>
        new Promise((resolve, reject) => {
          const srv = createServer()
          srv.once('error', reject)
          srv.listen(0, '127.0.0.1', () => {
            const addr = srv.address()
            const port = typeof addr === 'object' && addr ? addr.port : 0
            srv.close(() => resolve(port))
          })
        })
      const startSshd = async (port: number, hostKeyPath: string, name: string): Promise<void> => {
        const cfgPath = join(tmpDir, `${name}_config`)
        writeFileSync(
          cfgPath,
          [
            'ListenAddress 127.0.0.1',
            `Port ${port}`,
            `HostKey ${hostKeyPath}`,
            `PidFile ${join(tmpDir, `${name}.pid`)}`,
            'AuthorizedKeysFile none',
            'PasswordAuthentication no',
            'KbdInteractiveAuthentication no',
            'UsePAM no',
            'StrictModes no',
            ''
          ].join('\n'),
          'utf8'
        )
        activeSshd = spawn(sshdBin, ['-D', '-e', '-f', cfgPath], { stdio: 'ignore' })
        await sleep(400)
      }
      const runSshOnce = async (argv: string[]): Promise<{ code: number; text: string }> => {
        const out: string[] = []
        const codes: number[] = []
        const sess = mgr.open({ cols: 80, rows: 24, command: argv })
        if (isTerminalOpenError(sess)) return { code: -1, text: sess.error }
        mgr.attach(sess.id, { data: (_i, c) => out.push(c), exit: (_i, ex) => codes.push(ex.exitCode) })
        await until(() => codes.length > 0, 10000)
        mgr.close(sess.id)
        return { code: codes[0] ?? -1, text: out.join('') }
      }
      try {
        const key1 = join(tmpDir, 'host_key_1')
        const key2 = join(tmpDir, 'host_key_2')
        execFileSync(keygenBin, ['-t', 'ed25519', '-N', '', '-f', key1, '-q'])
        execFileSync(keygenBin, ['-t', 'ed25519', '-N', '', '-f', key2, '-q'])
        const port = await pickFreePort()
        const knownHosts = join(tmpDir, 'known_hosts')
        const clientCfg = join(tmpDir, 'client_ssh_config')
        writeFileSync(
          clientCfg,
          [
            'Host box-tofu',
            '  HostName 127.0.0.1',
            `  Port ${port}`,
            '  User nobody',
            `  UserKnownHostsFile ${knownHosts}`,
            '  IdentitiesOnly yes',
            ''
          ].join('\n'),
          'utf8'
        )
        const tofuPeer = {
          hostName: 'box-tofu',
          dnsName: 'box-tofu.example.internal',
          sshTarget: 'box-tofu',
          os: 'linux',
          online: true,
          tailscaleSsh: false
        }
        const baseArgv = sshCommand(tofuPeer, { acceptNewHostKey: true })!
        const testArgv = [baseArgv[0], '-F', clientCfg, ...baseArgv.slice(1)]

        // 1. First connection: key1 accepted automatically, fails cleanly on auth with zero password prompt
        await startSshd(port, key1, 'sshd1')
        const firstRun = await runSshOnce(testArgv)
        await stopSshd()
        const khText = readFileSync(knownHosts, 'utf8').trim()
        const firstDiag = diagnoseSshFailure(firstRun.text, firstRun.code, { target: 'box-tofu', sshConfigMatched: false })
        assert(
          firstRun.code === 255 &&
            khText.length > 0 &&
            /Permission denied/i.test(firstRun.text) &&
            !/password:|passphrase/i.test(firstRun.text) &&
            firstDiag?.kind === 'permission-denied' &&
            firstDiag.offerConnectAs === true,
          `accept-new learns first-time host key without prompting for a password and diagnoses Permission denied`
        )

        // 2. Second connection with CHANGED key2: MUST be refused even under accept-new
        await startSshd(port, key2, 'sshd2')
        const changedRun = await runSshOnce(testArgv)
        await stopSshd()
        const changedDiag = diagnoseSshFailure(changedRun.text, changedRun.code, { target: 'box-tofu', sshConfigMatched: false })
        assert(
          changedRun.code === 255 &&
            /REMOTE HOST IDENTIFICATION HAS CHANGED/i.test(changedRun.text) &&
            /Host key verification failed/i.test(changedRun.text) &&
            changedDiag?.kind === 'host-key-changed' &&
            changedDiag.offerConnectAs === false,
          'changed host key is strictly refused even under StrictHostKeyChecking=accept-new'
        )
      } finally {
        await stopSshd()
        rmSync(tmpDir, { recursive: true, force: true })
      }
    }
  }

  const s2 = mgr.open({ cols: 80, rows: 24 })
  if (isTerminalOpenError(s2)) { console.error('[smoke] cannot open a second shell:', s2.error); process.exit(1) }
  const alive = (pid: number): boolean => { try { process.kill(pid, 0); return true } catch { return false } }
  assert(alive(s2.pid), 'a second shell is running')
  const killed = mgr.disposeAll()
  assert(killed === 1, `disposeAll reports the live count (1 running, 1 already exited): ${killed}`)
  assert(await until(() => !alive(s2.pid), 3000), 'disposeAll leaves no live pid (no orphan on quit)')
  assert(mgr.list().length === 0, 'disposeAll forgets every session')

  // ── C. the invariant, on the source ─────────────────────────────────────────
  console.log('\n[smoke] === C. INVARIANT: no path from a chat/agent message to a pty ===')
  sections++
  const chatPath = ['main/ipc.ts', 'main/cache/service.ts', 'main/connection/index.ts', 'main/connection/rest.ts', 'main/connection/ws.ts']
  for (const rel of chatPath) assert(!mentionsPty(read(rel)), `${rel} never mentions the pty`)
  {
    // index.ts may name exactly the two registration identifiers, on their own lines; nothing else.
    const idx = read('main/index.ts').split('\n').filter((l) => !/registerTerminalHandlers|killAllTerminals|Terminal pane: the ptys/.test(l)).join('\n')
    assert(!mentionsPty(idx), 'main/index.ts mentions the pty only to register handlers and kill on quit')
  }
  const ptyIpc = read('main/terminal-ipc.ts')
  const ptySess = read('main/terminal-sessions.ts')
  assert(!touchesAgentPath(ptyIpc), 'terminal-ipc.ts never reaches the connection, cache, chat, daemon, or broadcast')
  assert(!touchesAgentPath(ptySess), 'terminal-sessions.ts never reaches the connection, cache, chat, daemon, or broadcast')
  assert(!touchesAgentPath(read('shared/terminal.ts')), 'shared/terminal.ts is agent-free')
  {
    // Phase 4: the tailnet half handles NO credential. It reads a count from ssh-add, never ~/.ssh, writes nothing.
    const tn = read('main/tailnet.ts')
    const tnImports = importsOf(tn)
    assert(tnImports.every((i) => i.startsWith('node:') || i === '@shared/tailscale' || i === './terminal-sessions'), `tailnet.ts imports only node builtins + the pure model: ${tnImports.join(', ')}`)
    assert(!touchesAgentPath(tn), 'tailnet.ts never reaches the connection, cache, chat, daemon, or broadcast')
    // The shared model may NAME passwords — in the sentence promising never to ask for one. The
    // main half, which actually runs things, may not touch files, ~/.ssh, or any key store.
    assert(!/writeFile|appendFile|readFile|\.ssh\/|safeStorage|keychain|password|passphrase/i.test(code(tn)), 'tailnet.ts never reads or writes files, never touches ~/.ssh, a keychain, or a password (comments stripped)')
    assert(!/writeFile|readFile|safeStorage|child_process|execFile|spawn\(/i.test(code(read('shared/tailscale.ts'))), 'shared/tailscale.ts is pure: no I/O, no processes')
    assert(/ssh-add', \['-l'\]/.test(tn), 'the agent is asked only to LIST (ssh-add -l), never to add or export')
  }
  const sessImports = importsOf(ptySess)
  const allowedImport = (i: string): boolean => i === 'node-pty' || i === '@shared/terminal' || i.startsWith('node:')
  assert(sessImports.includes('node-pty') && sessImports.every(allowedImport), `terminal-sessions.ts imports only node-pty, node builtins, and the shared model: ${sessImports.join(', ')}`)
  assert(guardsAllHandlers(ptyIpc), 'every terminal IPC handler checks the sender is a Beacon window main frame')
  assert(
    /validateTerminalSshCommand\(command, listedTailnetTargets\)/.test(code(ptyIpc)) &&
      /listedTailnetTargets = status\.available \? trust : new Map\(\)/.test(code(ptyIpc)),
    'terminal-ipc.ts validates ssh commands against tailscale status + ssh -G trust records before spawning'
  )
  // The guard's body moved to shell-windows.ts (2026-09-24) when it gained the shell-page check; the
  // pin follows it. shell-window-smoke tests the decision itself in both directions.
  const shellWin = code(read('main/shell-windows.ts'))
  assert(
    /return isShellSender\(e\)/.test(code(ptyIpc)) &&
      /known: adopted\.has\(wc\)/.test(shellWin) &&
      /mainFrame: frame !== null && frame === wc\.mainFrame/.test(shellWin) &&
      /frameUrl: frame\?\.url \?\? null/.test(shellWin),
    'the guard is a Beacon-window check AND a main-frame check (a rendered artifact iframe is neither) AND a shell-page check'
  )

  const all = walk(SRC)
  const rel = (f: string): string => f.slice(SRC.length + 1)
  const importers = all.filter((f) => /from ['"]node-pty['"]|require\(['"]node-pty['"]\)/.test(readFileSync(f, 'utf8'))).map(rel)
  assert(importers.length === 1 && importers[0] === 'main/terminal-sessions.ts', `node-pty is imported by exactly one file: ${importers.join(', ')}`)
  const writers = all.filter((f) => /TERMINAL_WRITE/.test(readFileSync(f, 'utf8'))).map(rel).sort()
  assert(writers.join(',') === 'main/terminal-ipc.ts,main/terminal-smoke.ts,preload/index.ts,shared/ipc.ts', `TERMINAL_WRITE is referenced only by its definition, the preload, the handler (and this smoke): ${writers.join(', ')}`)
  const preload = read('preload/index.ts')
  const pw = preload.match(/TERMINAL_WRITE/g) ?? []
  assert(pw.length === 1 && /write: \(id: string, data: string\) => ipcRenderer\.send\(IPC\.TERMINAL_WRITE, id, data\)/.test(preload), 'the preload exposes terminal.write as one fire-and-forget send and nothing else')
  const rendererWriters = all.filter((f) => f.includes('/renderer/') && /terminal\.write\(/.test(readFileSync(f, 'utf8'))).map(rel)
  assert(rendererWriters.length === 1 && rendererWriters[0] === 'renderer/src/components/TerminalPanel.tsx', `terminal.write is called from exactly one renderer file: ${rendererWriters.join(', ')}`)
  const pane = read('renderer/src/components/TerminalPanel.tsx')
  assert(/term\.onData\(\(data\) => \{ b\.terminal\.write\(id, data\) \}\)/.test(pane), 'the pane writes ONLY what xterm emitted from the keyboard/paste')
  assert(!/chat\.|events\.|daemon\.|onStream|onGateway|CHAT|GATEWAY|useChat|stream/i.test(code(pane)), 'the pane never touches chat, events, streams, or the daemon (code, comments stripped)')
  assert(!/broadcast/.test(code(ptyIpc)) && /wc\.send\(IPC\.TERMINAL_DATA/.test(ptyIpc), 'pty output goes only to the webContents that attached, never broadcast')
  {
    // Satellite hygiene (popout-window.ts, shared with the browser pane): no surface that can be
    // hosted in a satellite may window.close() itself. Checked for every renderer file under the
    // terminal and browser surfaces that exist in this tree.
    //
    // WHY ONLY THESE DIRECTORIES: a renderer window.close() destroys the window, bypassing the
    // cancelable 'close' (scripts/electron-close-semantics-probe.js). The satellite panes hold
    // something that must be detached on that cancelable path — a WebContentsView (browser) or a
    // live pty attachment (terminal) — so for them a self-close is the hang / the silent
    // destroy-and-recreate. The quick-capture box and the tray HUD also call window.close() on
    // Esc, and there it is CORRECT: they hold no view and no subscription, and a fresh window per
    // toggle is the better lifecycle. Widening this guard to them would forbid the right thing.
    const satelliteSurfaces = all.filter((f) => f.includes('/renderer/') && /\/(components\/Terminal[A-Za-z]*\.tsx|browser\/[^/]+\.tsx?)$/.test(f))
    const selfClosing = satelliteSurfaces.filter((f) => closesItself(readFileSync(f, 'utf8'))).map(rel)
    assert(satelliteSurfaces.length >= 2 && selfClosing.length === 0, `no satellite-hosted surface calls window.close() (${satelliteSurfaces.length} files checked): ${selfClosing.join(', ') || 'none'}`)
  }

  assert(sections === 3, 'all three sections ran')
  console.log(`\n[smoke] terminal: ${failures === 0 ? 'ALL PASS' : `${failures} FAILURE(S)`}`)
  process.exit(failures === 0 ? 0 : 1)
}
main().catch((e) => { console.error('[smoke] threw:', e); process.exit(1) })
