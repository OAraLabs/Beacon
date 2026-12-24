// Tailnet peers for the terminal pane — the main-process half: shell out to the `tailscale` CLI,
// to `ssh-add -l`, and to `ssh -G` to check whether the user's ssh config matches a short name and
// whether StrictHostKeyChecking=accept-new is safe for that peer. No Electron import; the headless
// smoke drives this with the real binaries (and reports, not fails, when tailscale is absent).
//
// Beacon never handles a credential here: it reads how many identities the agent holds, not what
// they are; it never reads files on disk directly; it writes nothing.
import { execFile } from 'node:child_process'
import {
  SSH_G_BASELINE_HOST,
  canAcceptNewHostKey,
  hasCustomIdentityFile,
  hasSshConfigMatch,
  isSafeSshHost,
  parseAgentIdentities,
  parseSshGOutput,
  parseTailscaleStatus,
  sshConfigCandidates,
  type SshConfigEffective,
  type SshTargetTrust,
  type TailnetPeer,
  type TailnetStatus
} from '@shared/tailscale'
import { resolveProgram } from './terminal-sessions'

/** Where the CLI lives when the app was launched from Finder (a minimal PATH without /usr/local/bin). */
const TAILSCALE_FALLBACKS = ['/usr/local/bin/tailscale', '/Applications/Tailscale.app/Contents/MacOS/Tailscale', '/opt/homebrew/bin/tailscale']

export function findTailscale(env: NodeJS.ProcessEnv, home: string): string | null {
  return resolveProgram('tailscale', env.PATH, home) ?? TAILSCALE_FALLBACKS.find((p) => resolveProgram(p, env.PATH, home)) ?? null
}

function run(bin: string, args: string[], env: NodeJS.ProcessEnv, timeout = 8000): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    execFile(bin, args, { env, timeout, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
      const code = err && typeof (err as NodeJS.ErrnoException & { code?: unknown }).code === 'number' ? ((err as { code: number }).code) : err ? 127 : 0
      resolve({ code, stdout: String(stdout ?? ''), stderr: String(stderr ?? (err?.message ?? '')) })
    })
  })
}

async function probeSshG(host: string, env: NodeJS.ProcessEnv, configFile?: string): Promise<SshConfigEffective | null> {
  if (!isSafeSshHost(host)) return null
  const args = configFile ? ['-F', configFile, '-G', '--', host] : ['-G', '--', host]
  const r = await run('ssh', args, env, 3000)
  if (r.code !== 0 || !r.stdout) return null
  return parseSshGOutput(r.stdout)
}

/** Pick the ssh destination for each peer using `ssh -G`, and return the per-target trust context
 *  so main-process `TERMINAL_OPEN` enforces the exact same `canAcceptNewHostKey` rule. */
export async function resolvePeersSshTargetsWithTrust(
  peers: TailnetPeer[],
  env: NodeJS.ProcessEnv,
  configFile?: string
): Promise<{ peers: TailnetPeer[]; trust: Map<string, SshTargetTrust> }> {
  const trust = new Map<string, SshTargetTrust>()
  if (peers.length === 0) return { peers: [], trust }
  const baseline = await probeSshG(SSH_G_BASELINE_HOST, env, configFile)
  const out = new Array<TailnetPeer>(peers.length)
  let nextIdx = 0
  const workers = Math.min(4, peers.length)
  const runWorker = async (): Promise<void> => {
    while (nextIdx < peers.length) {
      const i = nextIdx++
      const peer = peers[i]
      const probed = new Map<string, SshConfigEffective | null>()
      const getEff = async (name: string): Promise<SshConfigEffective | null> => {
        if (probed.has(name)) return probed.get(name) ?? null
        const eff = await probeSshG(name, env, configFile)
        probed.set(name, eff)
        return eff
      }

      let chosenTarget: string | undefined
      let chosenEff: SshConfigEffective | null = null
      let matched = false
      let customKey = false

      if (baseline) {
        const candidates = sshConfigCandidates(peer)
        for (const candidate of candidates) {
          const eff = await getEff(candidate)
          if (eff && hasSshConfigMatch(candidate, eff, baseline)) {
            chosenTarget = candidate
            chosenEff = eff
            matched = true
            customKey = hasCustomIdentityFile(eff, baseline)
            break
          }
        }
        if (!chosenTarget && isSafeSshHost(peer.dnsName)) {
          const eff = await getEff(peer.dnsName)
          chosenTarget = peer.dnsName
          chosenEff = eff
          if (eff && hasSshConfigMatch(peer.dnsName, eff, baseline)) {
            matched = true
            customKey = hasCustomIdentityFile(eff, baseline)
          }
        }
      } else if (isSafeSshHost(peer.dnsName)) {
        chosenTarget = peer.dnsName
      }

      const acceptNew = chosenTarget ? canAcceptNewHostKey(chosenTarget, peer, chosenEff) : false
      // Two peers can share a name (a re-installed machine, its old entry still listed), so both can pick
      // the same target. Keep the record that allows accept-new: the check below is about where ssh really
      // goes, and a stale peer finishing last must not block the live one's button.
      if (chosenTarget && (acceptNew || !trust.has(chosenTarget))) {
        trust.set(chosenTarget, {
          peer: { dnsName: peer.dnsName, ips: peer.ips },
          effective: chosenEff
            ? { hostname: chosenEff.hostname, strictHostKeyChecking: chosenEff.strictHostKeyChecking }
            : null
        })
      }
      out[i] = {
        ...peer,
        sshTarget: chosenTarget,
        sshConfigMatched: matched,
        sshConfigHasIdentityFile: customKey,
        sshAcceptNew: acceptNew
      }
    }
  }
  await Promise.all(Array.from({ length: workers }, () => runWorker()))
  return { peers: out, trust }
}

/** Pick the ssh destination for each peer using `ssh -G`: try the first label of dnsName, then
 *  hostName, and use the first one the user's ssh config has settings for; else fall back to the
 *  full dnsName. Unsafe names (starting with "-") are never chosen. */
export async function resolvePeersSshTargets(
  peers: TailnetPeer[],
  env: NodeJS.ProcessEnv,
  configFile?: string
): Promise<TailnetPeer[]> {
  return (await resolvePeersSshTargetsWithTrust(peers, env, configFile)).peers
}

/** The peers `tailscale status --json` lists, and nothing else: no ssh-agent, no other command. Discovery
 *  uses this, because asking "who is on my private network" has no business reading the user's ssh-agent. */
export async function tailnetPeers(env: NodeJS.ProcessEnv, home: string): Promise<Omit<TailnetStatus, 'agentIdentities'>> {
  const bin = findTailscale(env, home)
  if (!bin) {
    return { available: false, backendState: null, peers: [], error: 'tailscale CLI not found (PATH, /usr/local/bin, or Tailscale.app)' }
  }
  const r = await run(bin, ['status', '--json'], env)
  if (r.code !== 0) {
    return { available: false, backendState: null, peers: [], error: `tailscale status failed (${r.code}): ${(r.stderr || r.stdout).trim().slice(0, 200)}` }
  }
  try {
    const parsed = parseTailscaleStatus(JSON.parse(r.stdout))
    return { available: true, backendState: parsed.backendState, peers: parsed.peers }
  } catch (e) {
    return { available: false, backendState: null, peers: [], error: `tailscale status: unreadable JSON (${e instanceof Error ? e.message : String(e)})` }
  }
}

export async function tailnetStatusWithTrust(
  env: NodeJS.ProcessEnv,
  home: string
): Promise<{ status: TailnetStatus; trust: Map<string, SshTargetTrust> }> {
  const [agent, raw] = await Promise.all([run('ssh-add', ['-l'], env), tailnetPeers(env, home)])
  const agentIdentities = parseAgentIdentities(agent.stdout + agent.stderr, agent.code)
  if (!raw.available) {
    return { status: { ...raw, agentIdentities }, trust: new Map() }
  }
  const { peers, trust } = await resolvePeersSshTargetsWithTrust(raw.peers, env)
  return { status: { ...raw, peers, agentIdentities }, trust }
}

export async function tailnetStatus(env: NodeJS.ProcessEnv, home: string): Promise<TailnetStatus> {
  return (await tailnetStatusWithTrust(env, home)).status
}
