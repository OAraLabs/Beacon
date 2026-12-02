// The Home capability (docs/HA-UI-DATA-CONTRACT.md §0): nothing of Home shows unless the Prometheus Beacon is connected to
// advertises an enabled, healthy Home extension (`GET /api/extensions`, manifest capability `home/1`). A Home row that opens
// on "this Prometheus has no Home support", or a Home card for a daemon that cannot send the details to fill it, is a broken
// screen nobody asked for.
//
// Exact match, on the one version Beacon speaks: a future `home/2` is not read as `home/1`.

export const HOME_CAPABILITY = 'home/1'
export const EXTENSIONS_PATH = '/api/extensions'

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** Does this GET /api/extensions (or legacy /api/status) answer advertise Home? Anything unreadable is no. */
export function hasHomeCapability(raw: unknown): boolean {
  if (!isObj(raw)) return false
  if (Array.isArray(raw.extensions)) {
    return raw.extensions.some((ext) => {
      if (!isObj(ext) || ext.enabled !== true || ext.healthy === false) return false
      const manifest = isObj(ext.manifest) ? ext.manifest : null
      return manifest !== null && Array.isArray(manifest.capabilities) && manifest.capabilities.includes(HOME_CAPABILITY)
    })
  }
  return Array.isArray(raw.capabilities) && raw.capabilities.includes(HOME_CAPABILITY)
}

/** The Home approval card, or the generic one: Home details on the approval AND the capability advertised. The generic card shows everything the daemon sent. */
export function showHomeCard(a: { home?: unknown }, capable: boolean): boolean {
  return capable && a.home !== undefined && a.home !== null
}
