// Tailnet peers for the terminal pane — the pure model (no Electron, no child_process).
//
// The host list is DERIVED from `tailscale status --json` every time it is asked for. It is not a
// fourth registry of remote boxes beside backends, Devices and Integrations; nothing here is stored.
//
// Auth is never Beacon's: a peer that advertises Tailscale SSH host keys is reachable because the
// tailnet's ACLs say so; otherwise the local ssh-agent's identities (or a key configured in the
// user's ssh config) are the only fallback. Beacon shells out to `ssh` and never sees, stores, or
// prompts for a credential — the command it builds forbids password and keyboard-interactive auth
// so the pane can never turn into a password field.

export interface TailnetPeer {
  hostName: string
  /** MagicDNS name without the trailing dot. */
  dnsName: string
  os: string
  online: boolean
  /** The peer runs Tailscale SSH (it advertises SSH host keys in the netmap). */
  tailscaleSsh: boolean
  /** Its Tailscale addresses, as the CLI lists them (at most four). Used to ask a peer who it is without
   *  depending on name resolution. */
  ips?: string[]
  /** Destination chosen via `ssh -G` (first label of dnsName, then hostName, else dnsName). */
  sshTarget?: string
  /** True when `ssh -G` found user ssh config settings for `sshTarget`. */
  sshConfigMatched?: boolean
  /** True when the matched ssh config sets a custom IdentityFile. */
  sshConfigHasIdentityFile?: boolean
  /** True ONLY when `ssh -G` for `sshTarget` resolves to the target itself, `dnsName`, or one of
   *  this peer's Tailscale IPs AND does not set `StrictHostKeyChecking yes/true`. Fail-closed. */
  sshAcceptNew?: boolean
}

export interface TailnetStatus {
  /** `tailscale` CLI found and answered. */
  available: boolean
  /** BackendState from the CLI ('Running', 'Stopped', 'NeedsLogin', …). */
  backendState: string | null
  peers: TailnetPeer[]
  /** Identities the local ssh-agent holds (ssh-add -l). -1 = no agent reachable. */
  agentIdentities: number
  /** Why `available` is false, in the CLI's or the OS's own words. */
  error?: string
}

/** Synthetic RFC 2606 host passed to `ssh -G` to measure global (`Host *`) defaults. */
export const SSH_G_BASELINE_HOST = 'beacon-ssh-baseline.invalid'

/** Per-computer localStorage key for remembered "Connect as" usernames (usernames only, zero secrets). */
export const SSH_USERS_STORAGE_KEY = 'beacon:terminal:ssh-users:v1'

/** Effective fields parsed from `ssh -G` output. */
export interface SshConfigEffective {
  hostname: string | null
  user: string | null
  port: string | null
  identityFiles: string[]
  identitiesOnly: string | null
  proxyJump: string | null
  proxyCommand: string | null
  certificateFiles: string[]
  strictHostKeyChecking: string | null
}

/** Main-process host-trust record for a listed tailnet peer target (derived from `tailscale status` + `ssh -G`). */
export interface SshTargetTrust {
  peer: Pick<TailnetPeer, 'dnsName' | 'ips'>
  effective: Pick<SshConfigEffective, 'hostname' | 'strictHostKeyChecking'> | null
}

export interface SshCommandOptions {
  /** Optional login username ("Connect as") for machines with no ssh config entry. */
  user?: string | null
  /** Trust-on-first-use (`StrictHostKeyChecking=accept-new`), ONLY for peers listed by `tailscale status`.
   *  Changed host keys are still strictly refused by OpenSSH. Defaults to false (`StrictHostKeyChecking=yes`). */
  acceptNewHostKey?: boolean
}

export type SshFailureKind =
  | 'host-key-changed'
  | 'host-key-failed'
  | 'permission-denied'
  | 'connection-refused'
  | 'timeout'
  | 'dns-failed'
  | 'other'

export interface SshFailureDiagnosis {
  kind: SshFailureKind
  /** One plain line explaining what went wrong and what to do. */
  message: string
  /** True when offering the "Connect as" username control makes sense. */
  offerConnectAs: boolean
}

/** Operating systems worth an ssh button. Phones and tablets are peers too, but not shells. */
const SSH_CAPABLE_OS = new Set(['linux', 'macos', 'freebsd', 'openbsd', 'windows'])

const SAFE_SSH_HOST_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,254}$/
const SAFE_SSH_USER_RE = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,63}$/

/** Strict host/alias check: refuses empty strings, any name starting with "-", spaces, quotes,
 *  `@`, paths, and control characters so a peer name can never become an ssh flag or injection. */
export function isSafeSshHost(name: string): boolean {
  return typeof name === 'string' && !name.startsWith('-') && SAFE_SSH_HOST_RE.test(name)
}

/** Strict login username check: refuses leading "-", whitespace, `@`, and control characters. */
export function isSafeSshUser(user: string): boolean {
  return typeof user === 'string' && !user.startsWith('-') && SAFE_SSH_USER_RE.test(user)
}

/** Ordered `ssh -G` probe candidates for a peer: first label of dnsName, then hostName.
 *  Unsafe names (including anything starting with "-") are dropped before `ssh -G` sees them. */
export function sshConfigCandidates(peer: Pick<TailnetPeer, 'dnsName' | 'hostName'>): string[] {
  const firstLabel = typeof peer.dnsName === 'string' ? peer.dnsName.split('.')[0] : ''
  const raw = [firstLabel, peer.hostName]
  const out: string[] = []
  for (const name of raw) {
    if (isSafeSshHost(name) && !out.includes(name)) out.push(name)
  }
  return out
}

/** Parse `ssh -G` key/value lines into the subset that indicates host-specific config. */
export function parseSshGOutput(stdout: string): SshConfigEffective {
  const eff: SshConfigEffective = {
    hostname: null,
    user: null,
    port: null,
    identityFiles: [],
    identitiesOnly: null,
    proxyJump: null,
    proxyCommand: null,
    certificateFiles: [],
    strictHostKeyChecking: null
  }
  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line) continue
    const sp = line.indexOf(' ')
    if (sp <= 0) continue
    const key = line.slice(0, sp).toLowerCase()
    const val = line.slice(sp + 1).trim()
    if (key === 'hostname') eff.hostname = val
    else if (key === 'user') eff.user = val
    else if (key === 'port') eff.port = val
    else if (key === 'identityfile') eff.identityFiles.push(val)
    else if (key === 'identitiesonly') eff.identitiesOnly = val
    else if (key === 'proxyjump') eff.proxyJump = val
    else if (key === 'proxycommand') eff.proxyCommand = val
    else if (key === 'certificatefile') eff.certificateFiles.push(val)
    else if (key === 'stricthostkeychecking') eff.strictHostKeyChecking = val
  }
  return eff
}

/** Does `ssh -G` show host-specific settings for `candidate` beyond the `Host *` baseline? */
export function hasSshConfigMatch(
  candidate: string,
  effective: SshConfigEffective,
  baseline: SshConfigEffective
): boolean {
  if (effective.hostname !== null && effective.hostname.toLowerCase() !== candidate.toLowerCase()) return true
  if (effective.user !== baseline.user) return true
  if (effective.port !== baseline.port) return true
  if (effective.identityFiles.join('\n') !== baseline.identityFiles.join('\n')) return true
  if (effective.identitiesOnly !== baseline.identitiesOnly) return true
  if (effective.proxyJump !== baseline.proxyJump) return true
  if (effective.proxyCommand !== baseline.proxyCommand) return true
  if (effective.certificateFiles.join('\n') !== baseline.certificateFiles.join('\n')) return true
  if (effective.strictHostKeyChecking !== baseline.strictHostKeyChecking) return true
  return false
}

/** May Beacon use `StrictHostKeyChecking=accept-new` for `target` on this listed tailnet peer?
 *  True ONLY when BOTH hold:
 *   1. `ssh -G` hostname is the target we asked for, the peer's `dnsName`, or one of its Tailscale IPs
 *      (never a LAN or public HostName override in ~/.ssh/config).
 *   2. `ssh -G` stricthostkeychecking is NOT `yes`/`true` (never weakens a user who opted into strict).
 *  Fails closed (returns false) when `effective` is missing or empty. */
export function canAcceptNewHostKey(
  target: string,
  peer: Pick<TailnetPeer, 'dnsName' | 'ips'>,
  effective: Pick<SshConfigEffective, 'hostname' | 'strictHostKeyChecking'> | null
): boolean {
  if (!effective || !isSafeSshHost(target)) return false
  const shkc = effective.strictHostKeyChecking?.trim().toLowerCase() ?? ''
  if (shkc === 'yes' || shkc === 'true') return false
  const resolved = effective.hostname?.trim().toLowerCase().replace(/\.$/, '') ?? ''
  if (!resolved) return false
  const allowed = new Set<string>([target.toLowerCase()])
  const cleanDns = peer.dnsName?.trim().toLowerCase().replace(/\.$/, '') ?? ''
  if (cleanDns) allowed.add(cleanDns)
  for (const ip of peer.ips ?? []) {
    const cleanIp = ip.trim().toLowerCase()
    if (cleanIp) allowed.add(cleanIp)
  }
  return allowed.has(resolved)
}

/** Did the matched ssh config override the default IdentityFile list? */
export function hasCustomIdentityFile(
  effective: SshConfigEffective,
  baseline: SshConfigEffective
): boolean {
  return effective.identityFiles.join('\n') !== baseline.identityFiles.join('\n')
}

/** Choose and validate the destination host for a peer. Returns null if unsafe (e.g. starts with "-"). */
export function pickSshTarget(peer: Pick<TailnetPeer, 'dnsName' | 'hostName' | 'sshTarget'>): string | null {
  const chosen = peer.sshTarget ?? peer.dnsName
  return isSafeSshHost(chosen) ? chosen : null
}

/** Parse the persisted per-machine "Connect as" username map (tolerant; drops any invalid entries). */
export function parseSavedSshUsers(raw: string | null): Record<string, string> {
  if (!raw) return {}
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const out: Record<string, string> = {}
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (isSafeSshHost(k) && typeof v === 'string' && isSafeSshUser(v)) out[k] = v
    }
    return out
  } catch {
    return {}
  }
}

/** Safe lookup on a saved-users map (immune to Object.prototype keys like "constructor"). */
export function getSavedSshUser(map: Readonly<Record<string, string>>, peerKey: string): string | undefined {
  if (!isSafeSshHost(peerKey) || !Object.prototype.hasOwnProperty.call(map, peerKey)) return undefined
  const v = map[peerKey]
  return typeof v === 'string' && isSafeSshUser(v) ? v : undefined
}

/** Return an updated per-machine "Connect as" map (set a validated username, or clear when empty/null). */
export function withSavedSshUser(
  map: Readonly<Record<string, string>>,
  peerKey: string,
  user: string | null
): Record<string, string> {
  const next: Record<string, string> = {}
  for (const [k, v] of Object.entries(map)) {
    if (isSafeSshHost(k) && typeof v === 'string' && isSafeSshUser(v)) next[k] = v
  }
  if (!isSafeSshHost(peerKey)) return next
  const trimmed = (user ?? '').trim()
  if (!trimmed) {
    delete next[peerKey]
    return next
  }
  if (!isSafeSshUser(trimmed)) return next
  next[peerKey] = trimmed
  return next
}

/** Parse `tailscale status --json`. Tolerant: an unexpected shape yields an empty list, not a throw. */
export function parseTailscaleStatus(json: unknown): { backendState: string | null; peers: TailnetPeer[] } {
  if (!json || typeof json !== 'object') return { backendState: null, peers: [] }
  const d = json as { BackendState?: unknown; Peer?: Record<string, unknown> | null }
  const backendState = typeof d.BackendState === 'string' ? d.BackendState : null
  const peers: TailnetPeer[] = []
  for (const raw of Object.values(d.Peer ?? {})) {
    if (!raw || typeof raw !== 'object') continue
    const p = raw as { HostName?: unknown; DNSName?: unknown; OS?: unknown; Online?: unknown; SSH_HostKeys?: unknown; TailscaleIPs?: unknown }
    const hostName = typeof p.HostName === 'string' ? p.HostName : ''
    const dns = typeof p.DNSName === 'string' ? p.DNSName.replace(/\.$/, '') : ''
    if (!hostName && !dns) continue
    const os = typeof p.OS === 'string' ? p.OS.toLowerCase() : ''
    if (!SSH_CAPABLE_OS.has(os)) continue
    peers.push({
      hostName: hostName || dns,
      dnsName: dns || hostName,
      os,
      online: p.Online === true,
      tailscaleSsh: Array.isArray(p.SSH_HostKeys) && p.SSH_HostKeys.length > 0,
      ips: Array.isArray(p.TailscaleIPs) ? p.TailscaleIPs.filter((x): x is string => typeof x === 'string').slice(0, 4) : []
    })
  }
  peers.sort((a, b) => Number(b.online) - Number(a.online) || a.hostName.localeCompare(b.hostName))
  return { backendState, peers }
}

/** Count identities from `ssh-add -l` output; -1 when the agent could not be reached. */
export function parseAgentIdentities(stdout: string, exitCode: number): number {
  if (exitCode === 1 || /no identities/i.test(stdout)) return 0
  if (exitCode !== 0) return -1
  return stdout.split('\n').filter((l) => /^\d+ /.test(l.trim())).length
}

export type SshReadiness =
  | { ok: true; mode: 'tailscale-ssh' | 'agent' | 'ssh-config' }
  | { ok: false; reason: string }

/** Can this peer be opened without Beacon ever touching a credential? If not, say exactly why. */
export function sshReadiness(peer: TailnetPeer, status: Pick<TailnetStatus, 'agentIdentities'>): SshReadiness {
  if (!pickSshTarget(peer)) {
    return { ok: false, reason: 'Refused unsafe host name for this machine (host names starting with "-" or containing invalid characters are not allowed).' }
  }
  if (!peer.online) return { ok: false, reason: `${peer.hostName} is offline on the tailnet` }
  if (peer.tailscaleSsh) return { ok: true, mode: 'tailscale-ssh' }
  if (peer.sshConfigHasIdentityFile) return { ok: true, mode: 'ssh-config' }
  if (status.agentIdentities > 0) return { ok: true, mode: 'agent' }
  const agent =
    status.agentIdentities === 0
      ? 'the local ssh-agent holds no identities (ssh-add --apple-use-keychain ~/.ssh/<key>)'
      : 'no ssh-agent is reachable'
  return {
    ok: false,
    reason: `Tailscale SSH is not enabled on ${peer.hostName} (run \`tailscale up --ssh\` there, and allow it in the tailnet ACLs) and ${agent}. Beacon will not ask for a password.`
  }
}

/** The argv for a peer: ssh with every interactive credential path switched OFF. A failure is ssh's
 *  own message in the pane followed by its exit code — never a prompt. Returns null if the target
 *  or username is unsafe (e.g. starts with "-"). */
export function sshCommand(peer: TailnetPeer, opts?: SshCommandOptions): string[] | null {
  const target = pickSshTarget(peer)
  if (!target) return null
  const rawUser = opts?.user?.trim() ?? ''
  if (rawUser && !isSafeSshUser(rawUser)) return null
  const args: string[] = [
    'ssh',
    '-o', 'BatchMode=yes',
    '-o', 'PasswordAuthentication=no',
    '-o', 'KbdInteractiveAuthentication=no',
    '-o', 'ConnectTimeout=10',
    '-o', opts?.acceptNewHostKey === true ? 'StrictHostKeyChecking=accept-new' : 'StrictHostKeyChecking=yes'
  ]
  if (rawUser) args.push('-l', rawUser)
  args.push('--', target)
  return args
}

/** Main-process guard for `TERMINAL_OPEN` commands that invoke `ssh`.
 *  Enforces:
 *   - Only the safe, non-interactive option set produced by `sshCommand()` is accepted, and all
 *     four safety options (`BatchMode=yes`, `PasswordAuthentication=no`,
 *     `KbdInteractiveAuthentication=no`, `StrictHostKeyChecking=yes|accept-new`) are REQUIRED so
 *     user config cannot re-enable password prompts or disable host-key checks.
 *   - No duplicate `StrictHostKeyChecking` or `-l` flags, and no arguments after the destination host.
 *   - StrictHostKeyChecking=accept-new is ONLY allowed when `target` is in `listedTargets` (peers
 *     returned by `tailscale status`) AND `canAcceptNewHostKey(target, entry.peer, entry.effective)`
 *     holds (ssh -G hostname stays on the peer's target/dnsName/Tailscale IP and ssh -G
 *     stricthostkeychecking is not yes/true).
 *   - Destination host and `-l` username must be safe (never starting with "-").
 *  Returns null when allowed, or a plain refusal reason when blocked. */
export function validateTerminalSshCommand(
  command: readonly string[],
  listedTargets: ReadonlyMap<string, SshTargetTrust>
): string | null {
  if (command.length === 0) return null
  const base = (command[0].split('/').pop() || command[0]).toLowerCase()
  if (base !== 'ssh') return null

  let hasBatchMode = false
  let hasNoPassword = false
  let hasNoKbdInteractive = false
  let hostKeyMode: 'yes' | 'accept-new' | null = null
  let hasUser = false
  let target: string | null = null
  let sawDoubleDash = false
  let i = 1
  while (i < command.length) {
    if (target !== null) {
      return 'Refused ssh command: extra arguments after destination host are not allowed'
    }
    const arg = command[i]
    if (sawDoubleDash) {
      target = arg
      i++
      continue
    }
    if (arg === '--') {
      sawDoubleDash = true
      i++
      continue
    }
    if (arg === '-o' || arg.startsWith('-o')) {
      const optVal = (arg === '-o' ? (command[i + 1] ?? '') : arg.slice(2)).trim()
      i += arg === '-o' ? 2 : 1
      const eq = /^([A-Za-z]+)\s*=\s*(\S+)$/.exec(optVal)
      if (!eq) return `Refused ssh command: unsupported option (${optVal || 'empty'})`
      const key = eq[1].toLowerCase()
      const val = eq[2].toLowerCase()
      if (key === 'stricthostkeychecking') {
        if (hostKeyMode !== null) return 'Refused ssh command: duplicate StrictHostKeyChecking option'
        if (val === 'yes') { hostKeyMode = 'yes'; continue }
        if (val === 'accept-new') { hostKeyMode = 'accept-new'; continue }
        return 'Refused ssh command: disabling StrictHostKeyChecking is not allowed'
      }
      if (key === 'batchmode' && val === 'yes') { hasBatchMode = true; continue }
      if (key === 'passwordauthentication' && val === 'no') { hasNoPassword = true; continue }
      if (key === 'kbdinteractiveauthentication' && val === 'no') { hasNoKbdInteractive = true; continue }
      if (key === 'connecttimeout' && /^\d+$/.test(val) && Number(val) >= 1 && Number(val) <= 60) continue
      return `Refused ssh command: disallowed ssh option (${optVal})`
    }
    if (arg === '-l' || arg.startsWith('-l')) {
      if (hasUser) return 'Refused ssh command: duplicate -l username flag'
      const userVal = arg === '-l' ? (command[i + 1] ?? '') : arg.slice(2)
      i += arg === '-l' ? 2 : 1
      if (!isSafeSshUser(userVal)) return 'Refused ssh command: invalid username'
      hasUser = true
      continue
    }
    if (arg.startsWith('-')) {
      return `Refused ssh command: disallowed flag (${arg})`
    }
    target = arg
    i++
  }

  if (!target || !isSafeSshHost(target)) {
    return 'Refused ssh command: unsafe or missing destination host'
  }
  if (!hasBatchMode || !hasNoPassword || !hasNoKbdInteractive || hostKeyMode === null) {
    return 'Refused ssh command: required non-interactive and host-key safety options are missing'
  }
  if (hostKeyMode === 'accept-new') {
    const entry = listedTargets.get(target)
    if (!entry) {
      return `Refused ssh command: StrictHostKeyChecking=accept-new is only allowed for peers listed by tailscale status (${target} is not listed)`
    }
    if (!canAcceptNewHostKey(target, entry.peer, entry.effective)) {
      return `Refused ssh command: StrictHostKeyChecking=accept-new is not allowed for ${target} (ssh config overrides HostName outside this peer's tailnet address or sets StrictHostKeyChecking=yes)`
    }
  }
  return null
}

// eslint-disable-next-line no-control-regex
const ANSI_ESCAPE_RE = /\x1b(?:\[[0-9;?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)|[@-Z\\-_])/g

/** Turn a failed ssh exit (OpenSSH exits 255 on transport/auth/host-key failures; other codes
 *  belong to the remote command after login succeeded) + its terminal output into one plain
 *  sentence: what went wrong and what to do. */
export function diagnoseSshFailure(
  output: string,
  exitCode: number,
  ctx?: { target?: string; sshConfigMatched?: boolean }
): SshFailureDiagnosis | null {
  if (exitCode !== 255) return null
  const text = output.replace(ANSI_ESCAPE_RE, '')
  const safeTarget = ctx?.target && isSafeSshHost(ctx.target) ? ctx.target : null

  if (/REMOTE HOST IDENTIFICATION HAS CHANGED|Host key for .+ has changed|Offending .+ key in/i.test(text)) {
    const fix = safeTarget
      ? `run \`ssh-keygen -R ${safeTarget}\` in a local tab`
      : 'remove the old key with `ssh-keygen -R` in a local tab'
    return {
      kind: 'host-key-changed',
      message: `This machine's host key changed, so ssh refused to connect. If you reinstalled or rotated it, ${fix} and try again.`,
      offerConnectAs: false
    }
  }

  if (/Host key verification failed/i.test(text)) {
    const fix = safeTarget ? `Run \`ssh ${safeTarget}\` once` : 'Run `ssh` to this machine once'
    return {
      kind: 'host-key-failed',
      message: `Host key could not be verified. ${fix} in a local tab to inspect and accept its fingerprint, then try again.`,
      offerConnectAs: false
    }
  }

  if (/Permission denied/i.test(text)) {
    if (ctx?.sshConfigMatched) {
      return {
        kind: 'permission-denied',
        message: 'Login was refused. Check the User and IdentityFile in ~/.ssh/config or load your key with `ssh-add`, then try again.',
        offerConnectAs: false
      }
    }
    return {
      kind: 'permission-denied',
      message: 'Login was refused for this username or key. Set "Connect as" below, or load your SSH key with `ssh-add`, then try again.',
      offerConnectAs: true
    }
  }

  if (/Connection refused/i.test(text)) {
    return {
      kind: 'connection-refused',
      message: 'Nothing answered on the SSH port. Turn on SSH on that machine (or run `tailscale up --ssh`) and try again.',
      offerConnectAs: false
    }
  }

  if (/Operation timed out|Connection timed out|No route to host|Network is unreachable/i.test(text)) {
    return {
      kind: 'timeout',
      message: 'Could not reach that machine on the tailnet. Check that Tailscale is running on both machines and try again.',
      offerConnectAs: false
    }
  }

  if (/Could not resolve hostname|nodename nor servname provided|Name or service not known/i.test(text)) {
    return {
      kind: 'dns-failed',
      message: 'Could not resolve that hostname. Check Tailscale MagicDNS (or the HostName in ~/.ssh/config) and refresh peers.',
      offerConnectAs: false
    }
  }

  return {
    kind: 'other',
    message: 'SSH could not connect. Check the message above, then try again or run the command in a local tab.',
    offerConnectAs: false
  }
}
