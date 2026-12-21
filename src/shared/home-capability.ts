// The Home capability (docs/HA-UI-DATA-CONTRACT.md §0): nothing of Home shows unless the Prometheus Beacon is connected to
// advertises an enabled, healthy Home extension: GET /api/extensions lists one whose manifest capabilities include `home/1`.
// A Home row that opens on "this Prometheus has no Home support", or a Home card for a daemon that cannot send the details to
// fill it, is a broken screen nobody asked for.
//
// The extension's NAME is the operator's config key, not a fixed word, and every Home route is under it
// (/api/extensions/<name>/…). So this answers with the name, and every route is built from it: a Home extension configured
// as `ha` must not show a Home row whose reads all go to /api/extensions/home and come back 404.
//
// Exact match, on the one version Beacon speaks: a future `home/2` is not read as `home/1`. Healthy means `healthy: true`
// said outright; a missing or odd value is not a yes. Only GET /api/extensions is read: the older `capabilities` on
// GET /api/status named routes this Beacon no longer calls. And the manifest must list `/v1/devices` in `read_paths`: only a
// Prometheus with the /v1/ read proxy shows that key (see homeExtensionName).

export const HOME_CAPABILITY = 'home/1'
export const EXTENSIONS_PATH = '/api/extensions'

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** The read Home cannot do without, as the extension lists it in its manifest's `read_paths`. */
export const HOME_DEVICES_READ_PATH = '/v1/devices'

/** A single advertised Home extension name, a collection of qualifying names, or null when none qualifies. */
export type HomeExtensions = string | readonly string[] | ReadonlySet<string> | null

/** Names of every extension this GET /api/extensions answer offers Home through, in the order listed. */
export function homeExtensionNames(raw: unknown): string[] {
  if (!isObj(raw) || !Array.isArray(raw.extensions)) return []
  const names: string[] = []
  const seen = new Set<string>()
  for (const ext of raw.extensions) {
    if (!isObj(ext) || ext.enabled !== true || ext.healthy !== true) continue
    if (typeof ext.name !== 'string' || ext.name.trim().length === 0) continue
    if (seen.has(ext.name)) continue
    const manifest = isObj(ext.manifest) ? ext.manifest : null
    if (!manifest || !Array.isArray(manifest.capabilities) || !manifest.capabilities.includes(HOME_CAPABILITY)) continue
    // Devices, activity and action results are the extension's /v1/ reads, which Prometheus proxies only for the paths the
    // extension lists in its manifest's `read_paths`. A Prometheus without that proxy (0.9.25 to 0.9.28 have the list, status and
    // control routes, but no /v1/ proxy) drops `read_paths` from the manifest it shows, so an extension that says home/1 there
    // would open on a Home with nothing in it. No `/v1/devices` listed: no Home.
    if (Array.isArray(manifest.read_paths) && manifest.read_paths.includes(HOME_DEVICES_READ_PATH)) {
      seen.add(ext.name)
      names.push(ext.name)
    }
  }
  return names
}

/** The name of the first qualifying extension this GET /api/extensions answer offers Home through, or null. */
export function homeExtensionName(raw: unknown): string | null {
  return homeExtensionNames(raw)[0] ?? null
}

/** Does this GET /api/extensions answer advertise Home? Anything unreadable is no. */
export function hasHomeCapability(raw: unknown): boolean {
  return homeExtensionNames(raw).length > 0
}

/** Where every Home route lives: /api/extensions/<name>. */
export const homeExtensionBase = (ext: string): string => `${EXTENSIONS_PATH}/${encodeURIComponent(ext)}`

/**
 * The Home approval card, or the generic one. It takes Home details on the approval AND at least one advertised Home extension
 * AND, when Prometheus's card names the extension the call belongs to, that extension being among the advertised Home extensions.
 * Prometheus builds that card and names the extension itself (@shared/approval-push readCard), so another extension's call never
 * gets the Home card, whatever its preview looks like. The generic card shows everything the daemon sent.
 */
export function showHomeCard(
  a: { home?: unknown; extensionClaim?: { extension: string } },
  ext: HomeExtensions
): boolean {
  if (ext === null || a.home === undefined || a.home === null) return false
  if (typeof ext === 'string') {
    if (ext.trim().length === 0) return false
    return a.extensionClaim === undefined || a.extensionClaim.extension === ext
  }
  const usable = (name: string): boolean => typeof name === 'string' && name.trim().length > 0
  if (Array.isArray(ext)) {
    const hasAny = ext.some(usable)
    if (!hasAny) return false
    return a.extensionClaim === undefined || (usable(a.extensionClaim.extension) && ext.includes(a.extensionClaim.extension))
  }
  const set = ext as ReadonlySet<string>
  let hasAny = false
  for (const name of set) {
    if (usable(name)) {
      hasAny = true
      break
    }
  }
  if (!hasAny) return false
  return a.extensionClaim === undefined || (usable(a.extensionClaim.extension) && set.has(a.extensionClaim.extension))
}
