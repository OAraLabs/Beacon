// "Other model…" on a provider's rows in the model picker: name a model the provider's list does not have yet, and Prometheus
// adds it to that provider's list in its own settings file (prometheus.yaml `slash_commands.<preset>.models`), never a hand
// edit. Contract agreed with the Prometheus session (2026-12-02):
//
//   POST   /api/models/{preset}/choices           {"model": "<name>"}  operator-only
//   DELETE /api/models/{preset}/choices/{model}                        operator-only (Beacon does not offer it yet)
//   200 {"key": "<preset>:<model>", "models": [GET /api/models' `models`, rebuilt]}   (a name already offered: the same 200)
//   refusals {"error": <code>, "message": ...} (operator_only carries "detail" instead):
//     403 operator_only · 404 unknown_preset (also the default/local key) · 400 bad_model · 400 invalid_request
//     409 backend_preset · 409 no_config_file · 500 persist_failed · DELETE only: 409 is_default, 404 not_listed
//   Recorded from Prometheus main a7a0dd1 (#1001): src/main/fixtures/model_choices_1001.json.
//
// The name is checked here with the rule Prometheus applies (PUT /api/model's), so a bad one is said before anything is
// sent; Prometheus checks again, and its answer wins. It trims the name and keeps its case. No Node/Electron imports (same rule as the rest of src/shared).

import { isDefaultOption, splitOptionKey, type ModelOption } from './composer-controls'

export function modelChoicesPath(preset: string): string {
  return `/api/models/${encodeURIComponent(preset)}/choices`
}

/** Path for DELETE /api/models/{preset}/choices/{model:path}. Preserves slashes inside a model id (e.g. org/model)
 *  while encoding every segment cleanly. */
export function modelChoiceDeletePath(preset: string, model: string): string {
  const encodedModel = model
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/')
  return `/api/models/${encodeURIComponent(preset)}/choices/${encodedModel}`
}

/** The characters Prometheus accepts in a model name (PUT /api/model's bad_model rule). */
const NAME = /^[A-Za-z0-9._:/@+-]+$/
const MAX = 200

export const MODEL_CHOICES_COPY = {
  other: 'Other model…',
  addVersion: '+ Add version',
  addVersionSave: 'Add',
  removeVersion: 'Remove',
  removing: 'Removing…',
  placeholder: 'Model name, as {vendor} spells it',
  add: 'Use',
  adding: 'Adding…',
  hint: 'Prometheus adds it to {vendor}’s list and switches this chat to it.',
  tabHint: 'Added to {vendor}’s list right away — no restart or Prometheus update needed.',
  empty: 'Type the model’s name first.',
  tooLong: 'That name is too long.',
  badChars: 'Use letters, numbers and . _ : / @ + - only.',
  refused: {
    operator_only: 'Only the owner of this Prometheus can add a model.',
    unknown_preset: 'Prometheus no longer offers {vendor}, so a model can’t be added to it.',
    bad_model: "Prometheus didn't accept that name. Use letters, numbers and . _ : / @ + - only.",
    backend_preset: '{vendor} runs on your own hardware and lists the models it serves itself.',
    persist_failed: "Prometheus couldn't save this. Nothing changed.",
    no_config_file: "Prometheus wasn't started from a settings file, so a model can't be added here.",
    invalid_request: "Beacon couldn't add this model just now."
  },
  removeRefused: {
    operator_only: 'Only the owner of this Prometheus can remove a model.',
    unknown_preset: 'Prometheus no longer offers {vendor}.',
    bad_model: "Prometheus didn't recognize that model name.",
    backend_preset: '{vendor} runs on your own hardware and lists the models it serves itself.',
    is_default: 'That is {vendor}’s default model, so it can’t be removed here.',
    not_listed: 'Only versions you added can be removed here.',
    persist_failed: "Prometheus couldn't save this. Nothing changed.",
    no_config_file: "Prometheus wasn't started from a settings file, so a model can't be removed here."
  },
  old: 'Update Prometheus to add a model from Beacon.',
  removeOld: 'Update Prometheus to remove a model from Beacon.',
  failed: "Beacon couldn't add this model just now.",
  removeFailed: "Beacon couldn't remove this model just now."
} as const

const fill = (s: string, vars: Record<string, string>): string => s.replace(/\{(\w+)\}/g, (_, k: string) => vars[k] ?? '')

/** What is wrong with a typed name before it is sent, or null when it can go. */
export function modelNameProblem(raw: string): string | null {
  const name = raw.trim()
  if (!name) return MODEL_CHOICES_COPY.empty
  if (name.length > MAX) return MODEL_CHOICES_COPY.tooLong
  if (!NAME.test(name)) return MODEL_CHOICES_COPY.badChars
  return null
}

/** Which vendor groups get an "Other model…" row: cloud presets only. A backend (a box of your own) lists what it serves,
 *  and the default row is the local model, so neither can take a name. */
export function canTakeOtherModel(options: ModelOption[], defaultKey: string): boolean {
  if (options.length === 0) return false
  return options.every((o) => !o.backend && !isDefaultOption(o, defaultKey) && splitOptionKey(o.key).preset !== defaultKey)
}

export type AddChoiceAnswer =
  | { kind: 'added'; key: string; catalog: { models: ModelOption[]; default_key: string | null } | null }
  | { kind: 'refused'; message: string }

/** The 200 body: the key to switch to and the fresh catalog. A key that is not this preset's is refused, not trusted. `name` is
 *  what was typed; Prometheus may answer with its own spelling of it, inside the same provider. */
export function parseAddChoice(body: unknown, preset: string, name: string): AddChoiceAnswer {
  const b = body && typeof body === 'object' ? (body as Record<string, unknown>) : null
  const key = typeof b?.key === 'string' ? b.key : ''
  // This provider's key, whatever spelling of the name Prometheus settled on (it may tidy it); never another provider's.
  void name
  if (!key.startsWith(`${preset}:`) || key.length === preset.length + 1) return { kind: 'refused', message: MODEL_CHOICES_COPY.failed }
  // `models` is GET /api/models' `models`, rebuilt after the change (Prometheus #1001). An object carrying its own `models`
  // (and `default_key`) is read too. Rows without a string key are dropped, not drawn: the menu groups by the key.
  const raw = Array.isArray(b?.models) ? b.models : b?.models && typeof b.models === 'object' ? (b.models as Record<string, unknown>).models : null
  const dk = b?.models && typeof b.models === 'object' && !Array.isArray(b.models) ? (b.models as Record<string, unknown>).default_key : undefined
  const rows = Array.isArray(raw) ? (raw as unknown[]).filter((o): o is ModelOption => !!o && typeof o === 'object' && typeof (o as ModelOption).key === 'string') : null
  const catalog = rows && rows.length > 0 ? { models: rows, default_key: typeof dk === 'string' ? dk : null } : null
  return { kind: 'added', key, catalog }
}

function parseErrorStatusAndCode(err: unknown): { status: number; code: string; detail: string } {
  const msg = err instanceof Error ? err.message : String(err ?? '')
  const status = Number(/HTTP (\d{3})/.exec(msg)?.[1] ?? 0)
  let code = ''
  let detail = ''
  const body = /\{[\s\S]*\}\s*$/.exec(msg)?.[0]
  if (body) {
    try {
      const o = JSON.parse(body) as { error?: unknown; detail?: unknown }
      if (typeof o.error === 'string') code = o.error
      if (typeof o.detail === 'string') detail = o.detail
    } catch {
      /* not JSON */
    }
  }
  return { status, code, detail }
}

/** A failed POST, from the bridge's error ("HTTP 409: POST /api/models/x/choices — {body}"), in Beacon's words. */
export function addChoiceFailure(err: unknown, vendor: string): string {
  const { status, code, detail } = parseErrorStatusAndCode(err)
  const words = (MODEL_CHOICES_COPY.refused as Record<string, string>)[code]
  if (words) return fill(words, { vendor })
  // A Prometheus without the route: FastAPI's own 404 (or its page catch-all's 405).
  if ((status === 404 && detail === 'Not Found' && !code) || status === 405) return MODEL_CHOICES_COPY.old
  return MODEL_CHOICES_COPY.failed
}

/** A failed DELETE, from the bridge's error, in Beacon's words. */
export function removeChoiceFailure(err: unknown, vendor: string): string {
  const { status, code, detail } = parseErrorStatusAndCode(err)
  const words = (MODEL_CHOICES_COPY.removeRefused as Record<string, string>)[code]
  if (words) return fill(words, { vendor })
  if ((status === 404 && detail === 'Not Found' && !code) || status === 405) return MODEL_CHOICES_COPY.removeOld
  return MODEL_CHOICES_COPY.removeFailed
}

export const modelChoicesFill = fill
