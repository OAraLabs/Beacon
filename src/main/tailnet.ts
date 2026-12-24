// Tailnet peers for the terminal pane — the main-process half: shell out to the `tailscale` CLI,
// to `ssh-add -l`, and to `ssh -G` to check whether the user's ssh config matches a short name.
// No Electron import; the headless smoke drives this with the real binaries (and reports, not fails,
// when tailscale is absent).
//
// Beacon never handles a credential here: it reads how many identities the agent holds, not what
// they are; it never reads files on disk directly; it writes nothing.
import { execFile } from 'node:child_process'
import {
  SSH_G_BASELINE_HOST,
  hasCustomIdentityFile,
  hasSshConfigMatch,
  isSafeSshHost,
  parseAgentIdentities,
  parseSshGOutput,
  parseTailscaleStatus,
  sshConfigCandidates,
  type SshConfigEffective,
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

/** Pick the ssh destination for each peer using `ssh -G`: try the first label of dnsName, then
 *  hostName, and use the first one the user's ssh config has settings for; else fall back to the
 *  full dnsName (also checking whether a full-dnsName or wildcard rule matches it). Unsafe names
 *  (starting with "-") are never chosen. Concurrency is bounded to avoid spawning bursts on large
 *  tailnets. */
export async function resolvePeersSshTargets(
  peers: TailnetPeer[],
  env: NodeJS.ProcessEnv,
  configFile?: string
): Promise<TailnetPeer[]> {
  if (peers.length === 0) return []
  const baseline = await probeSshG(SSH_G_BASELINE_HOST, env, configFile)
  const out = new Array<TailnetPeer>(peers.length)
  let nextIdx = 0
  const workers = Math.min(4, peers.length)
  const runWorker = async (): Promise<void> => {
    while (nextIdx < peers.length) {
      const i = nextIdx++
      const peer = peers[i]
      let resolved: TailnetPeer | null = null
      if (baseline) {
        const candidates = sshConfigCandidates(peer)
        for (const candidate of candidates) {
          const eff = await probeSshG(candidate, env, configFile)
          if (eff && hasSshConfigMatch(candidate, eff, baseline)) {
            resolved = {
              ...peer,
              sshTarget: candidate,
              sshConfigMatched: true,
              sshConfigHasIdentityFile: hasCustomIdentityFile(eff, baseline)
            }
            break
          }
        }
        if (!resolved && isSafeSshHost(peer.dnsName) && !candidates.includes(peer.dnsName)) {
          const eff = await probeSshG(peer.dnsName, env, configFile)
          if (eff && hasSshConfigMatch(peer.dnsName, eff, baseline)) {
            resolved = {
              ...peer,
              sshTarget: peer.dnsName,
              sshConfigMatched: true,
              sshConfigHasIdentityFile: hasCustomIdentityFile(eff, baseline)
            }
          }
        }
      }
      if (!resolved) {
        const fallback = isSafeSshHost(peer.dnsName) ? peer.dnsName : undefined
        resolved = {
          ...peer,
          sshTarget: fallback,
          sshConfigMatched: false,
          sshConfigHasIdentityFile: false
        }
      }
      out[i] = resolved
    }
  }
  await Promise.all(Array.from({ length: workers }, () => runWorker()))
  return out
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

export async function tailnetStatus(env: NodeJS.ProcessEnv, home: string): Promise<TailnetStatus> {
  const [agent, raw] = await Promise.all([run('ssh-add', ['-l'], env), tailnetPeers(env, home)])
  const agentIdentities = parseAgentIdentities(agent.stdout + agent.stderr, agent.code)
  const peers = raw.available ? await resolvePeersSshTargets(raw.peers, env) : raw.peers
  return { ...raw, peers, agentIdentities }
}
