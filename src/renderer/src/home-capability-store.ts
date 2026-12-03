import { useSyncExternalStore } from 'react'
import { EXTENSIONS_PATH, homeExtensionName } from '@shared/home-capability'
import type { ConnectionStatus } from '@shared/ipc'

// ONE copy of "does the Prometheus Beacon is connected to advertise Home?" for the whole page (docs/HA-UI-DATA-CONTRACT.md §0), so
// the Integrations row, the approval card and the rest all agree, and a view mounted later knows it at its first render. It holds
// the NAME of the extension Home comes through, since every Home route is built from it (@shared/home-capability).
//
// False until the daemon has said yes, and false again at once when the connection moves to another Prometheus (its gateway
// changes) or the answer cannot be read: Home never shows on a guess. Read from the daemon's status through the bridge, and read
// again whenever the connection reports anything, at most once a second.

let current: string | null = null
let gateway: string | null | undefined
let lastRead = 0
let inflight = false
let generation = 0 // bumped when the answer stops applying (another Prometheus, or a limited role); a lookup from before is dropped
let limited = false
let started = false
const listeners = new Set<() => void>()

function set(next: string | null): void {
  if (next === current) return
  current = next
  for (const l of listeners) l()
}

/** Ask the daemon now (throttled to once a second; one request at a time). */
export function refreshHomeCapability(): void {
  const b = typeof window === 'undefined' ? undefined : window.beacon
  if (!b || limited || inflight || Date.now() - lastRead < 1000) return
  inflight = true
  lastRead = Date.now()
  const asked = generation
  void b.daemon
    .get(EXTENSIONS_PATH)
    .then(
      (s) => asked === generation && set(homeExtensionName(s)),
      () => asked === generation && set(null)
    )
    .finally(() => {
      inflight = false
      // An answer about a Prometheus Beacon has since left (or for a role it no longer has) was dropped: ask the one it is on now.
      if (asked !== generation) {
        lastRead = 0
        refreshHomeCapability()
      }
    })
}

function start(): void {
  if (started) return
  started = true
  const b = typeof window === 'undefined' ? undefined : window.beacon
  if (!b) return
  const onStatus = (s: ConnectionStatus): void => {
    if (s.gateway !== gateway) {
      gateway = s.gateway
      generation += 1
      set(null) // another Prometheus: what the last one advertised says nothing about this one
      lastRead = 0
    }
    const nowLimited = s.role === 'limited'
    if (nowLimited !== limited) {
      limited = nowLimited
      generation += 1
    }
    if (limited) return set(null) // an approved device is refused the owner's status, and Home is the owner's
    refreshHomeCapability()
  }
  void b.connection.status().then(onStatus).catch(() => undefined)
  b.connection.onStatus(onStatus)
}

const subscribe = (cb: () => void): (() => void) => {
  listeners.add(cb)
  return () => listeners.delete(cb)
}

/** True only while the connected Prometheus advertises Home. */
export function useHomeCapability(): boolean {
  start()
  return useSyncExternalStore(subscribe, () => current !== null)
}

/** The name of the extension the connected Prometheus offers Home through, or null while it offers none. */
export function useHomeExtension(): string | null {
  start()
  return useSyncExternalStore(subscribe, () => current)
}
