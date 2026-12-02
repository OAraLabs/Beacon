// "How is this model paid for?" — one word or a plan's name beside each row of the model switcher.
//
// Three answers, from what the daemon already serves. Nothing here is new on the wire:
//   - local     a row with a `backend` (the default box and every configured backend, Prometheus
//               PR 390) runs on hardware you own: no bill.
//   - a plan    the provider's subscription plan, by its own name ("Token Plan", "GLM Coding Plan"),
//               read from GET /api/providers/keys exactly the way Config → Models words its chip
//               (`planChipText`, @shared/provider-plans): only once its key is saved, never for a
//               custom endpoint.
//   - otherwise the row's `auth` (Prometheus PR 102): "subscription" (SuperGrok for xAI) or "API key".
// Nothing known → null, and the row shows nothing rather than a guess.
//
// The plan names need /api/providers/keys, which a phone-scoped or older daemon may refuse; a
// refusal leaves the index empty and every row falls back to its `auth` word, as before.

import { authBadgeText, coerceAuthMode } from './model-auth'
import { coerceKeyServices } from './model-keys'
import { planChipText } from './provider-plans'
import { optionKind, type ModelOption } from './composer-controls'

export const PROVIDER_KEYS_PATH = '/api/providers/keys'

/** A GET /api/providers/keys body → { service id → subscription plan name }, for services whose
 *  plan chip names a subscription plan. Custom endpoints, plans without a saved key, and junk are
 *  left out, so a lookup is either a plan name or undefined. */
export function planNamesByService(data: unknown): Record<string, string> {
  const out: Record<string, string> = {}
  for (const svc of coerceKeyServices(data)) {
    const text = planChipText(svc)
    if (text && text !== 'a custom endpoint') out[svc.id] = text
  }
  return out
}

/** The catalog key's preset part: `glm::glm-4.6` → `glm` (the daemon joins preset and model with
 *  a separator; the preset is what /api/providers/keys calls the service). */
function presetOf(option: ModelOption): string {
  const key = typeof option.key === 'string' ? option.key : ''
  const m = /^[^:/]+/.exec(key)
  return m ? m[0] : key
}

export type PaidKind = 'local' | 'plan' | 'subscription' | 'api_key'

/** How one switcher row is paid for, or null when nothing is known. */
export function paidBy(
  option: ModelOption,
  defaultKey: string,
  planNames: Record<string, string>
): { kind: PaidKind; text: string } | null {
  const kind = optionKind(option, defaultKey)
  // Local only with a `backend`: the default row can be a cloud model (a Prometheus whose main model
  // is cloud), and an older daemon sends no `backend` at all. Those fall through to plan / auth.
  const hasBackend = typeof option.backend === 'string' && option.backend.length > 0
  if ((kind === 'default' || kind === 'backend') && hasBackend) return { kind: 'local', text: 'local' }
  // By preset only: several presets can share one `provider` (an OpenAI-compatible endpoint), and a
  // plan belongs to the preset's service, not to every row with that provider.
  const plan = Object.prototype.hasOwnProperty.call(planNames, presetOf(option)) ? planNames[presetOf(option)] : undefined
  if (plan) return { kind: 'plan', text: plan }
  const auth = coerceAuthMode(option.auth)
  const text = authBadgeText(auth, option.provider)
  if (!text || !auth) return null
  return { kind: auth, text }
}

/** The row's badge: a backend's health stays (its window, vision, latency), led by "local";
 *  a cloud row says how it is paid. */
export function paidBadge(
  option: ModelOption,
  defaultKey: string,
  planNames: Record<string, string>,
  health: string | null
): string | null {
  const p = paidBy(option, defaultKey, planNames)
  if (p?.kind === 'local') return health ? `local · ${health}` : 'local'
  return p?.text ?? null
}
