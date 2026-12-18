import { useSyncExternalStore } from 'react'
import {
  promotedEmbedWorkspaces,
  type IntegrationStatus,
  type PromotedEmbedWorkspace
} from '@shared/integrations'

// Shared snapshot of connected, healthy integrations that declare a valid `type: "embed"`
// workspace. Keeps Workspace's SubNav pill row, the ⌘K Command Palette, and IntegrationsPanel
// in lockstep without duplicate polling.

const POLL_MS = 20_000

let current: PromotedEmbedWorkspace[] = []
let currentKey = ''
let started = false
let inflight = false
const listeners = new Set<() => void>()

function fingerprint(items: readonly PromotedEmbedWorkspace[]): string {
  return items
    .map((w) => `${w.id}|${w.name}|${w.viewTitle}|${w.view.endpoint ?? ''}|${w.view.embed?.chromeless ?? ''}|${w.healthState}`)
    .join('\n')
}

function apply(next: PromotedEmbedWorkspace[]): void {
  const key = fingerprint(next)
  if (key === currentKey) return
  currentKey = key
  current = next
  for (const l of listeners) l()
}

/** Feed a fresh status snapshot already fetched by IntegrationsPanel so pills update immediately. */
export function publishIntegrationStatuses(statuses: readonly IntegrationStatus[] | null | undefined): void {
  apply(promotedEmbedWorkspaces(statuses))
}

/** Ask main for the latest integration statuses now. */
export function refreshPromotedEmbeds(): void {
  const b = typeof window === 'undefined' ? undefined : window.beacon
  if (!b?.integrations || inflight) return
  inflight = true
  void b.integrations
    .status()
    .then(
      (s) => apply(promotedEmbedWorkspaces(s)),
      () => undefined
    )
    .finally(() => {
      inflight = false
    })
}

function start(): void {
  if (started) return
  started = true
  const b = typeof window === 'undefined' ? undefined : window.beacon
  if (!b?.integrations) return
  refreshPromotedEmbeds()
  setInterval(refreshPromotedEmbeds, POLL_MS)
  window.addEventListener('focus', refreshPromotedEmbeds)
}

const subscribe = (cb: () => void): (() => void) => {
  start()
  listeners.add(cb)
  return () => listeners.delete(cb)
}

const getSnapshot = (): PromotedEmbedWorkspace[] => {
  start()
  return current
}

/** Connected, healthy integrations promoted as full-bleed Workspace tabs. */
export function usePromotedEmbeds(): readonly PromotedEmbedWorkspace[] {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}
