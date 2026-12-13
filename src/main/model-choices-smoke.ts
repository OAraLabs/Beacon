/**
 * model-choices-smoke — "Other model…" in the model picker (@shared/model-choices), headless: the name check, which
 * providers take a name, the 200 body, and each refusal in Beacon's words. The contract is the one agreed with the
 * Prometheus session on 2026-12-02 (POST /api/models/{preset}/choices), merged as Prometheus #1001 (a7a0dd1). Section 7 holds
 * Beacon's reading to that daemon's real answers (src/main/fixtures/model_choices_1001.json, scripts/record-model-choices-1001.mjs).
 */
import { readFileSync } from 'node:fs'
import { isAllowedDaemonPath } from '@shared/daemon-api'
import { addChoiceFailure, canTakeOtherModel, modelChoiceDeletePath, modelChoicesPath, modelNameProblem, parseAddChoice, removeChoiceFailure } from '@shared/model-choices'

const MIN_CHECKS = 48
let checks = 0
let failures = 0
function check(cond: boolean, name: string): void {
  checks++
  console.log(`  ${cond ? '✓' : '✗'} ${name}`)
  if (!cond) failures++
}
process.on('exit', () => {
  if (failures === 0 && checks < MIN_CHECKS) {
    console.error(`model-choices smoke: FAIL ✗ (only ${checks} of at least ${MIN_CHECKS} checks ran)`)
    process.exitCode = 1
  } else if (failures > 0) {
    console.error(`model-choices smoke: FAIL ✗ (${failures} of ${checks})`)
    process.exitCode = 1
  } else console.log(`model-choices smoke: PASS ✓ (${checks} checks)`)
})
const err = (status: number, body: unknown): Error => new Error(`HTTP ${status}: POST /api/models/xai/choices — ${JSON.stringify(body)}`)

console.log('1. the path')
check(modelChoicesPath('xai') === '/api/models/xai/choices' && isAllowedDaemonPath(modelChoicesPath('xai')), 'one route per provider, one the bridge allows')
check(modelChoicesPath('a/b') === '/api/models/a%2Fb/choices', 'the provider id is encoded')

console.log('2. the name')
check(modelNameProblem('grok-4.7') === null && modelNameProblem('  qwen/qwen3.7-plus@latest ') === null, 'a plain model name goes (spaces around it are trimmed)')
check(modelNameProblem('') !== null && modelNameProblem('   ') !== null, 'an empty name is said, not sent')
check(modelNameProblem('grok 4') !== null && modelNameProblem('a;rm') !== null && modelNameProblem('$(x)') !== null, "characters Prometheus refuses are said before anything is sent")
check(modelNameProblem('x'.repeat(201)) !== null, 'a name too long is said')

console.log('3. which providers take a name')
check(canTakeOtherModel([{ key: 'xai', label: 'xAI' }, { key: 'xai:grok-4.5', label: 'xAI · grok-4.5' }], 'local'), 'a cloud provider: yes')
check(!canTakeOtherModel([{ key: 'box', label: 'box', backend: 'box' }], 'local'), 'a box of your own: no (it lists what it serves)')
check(!canTakeOtherModel([{ key: 'local', label: 'Local', backend: 'local' }], 'local'), 'the default local row: no')
check(!canTakeOtherModel([], 'local'), 'nothing to add to: no')

console.log('4. the answer')
const ok = parseAddChoice({ key: 'xai:grok-4.8', models: { models: [{ key: 'xai', label: 'xAI' }, { key: 'xai:grok-4.8', label: 'xAI · grok-4.8' }], default_key: 'local' } }, 'xai', 'grok-4.8')
check(ok.kind === 'added' && ok.key === 'xai:grok-4.8' && ok.catalog?.models.length === 2 && ok.catalog.default_key === 'local', 'an object with its own models and default_key is read too')
check(parseAddChoice({ key: 'xai:grok-4.8' }, 'xai', ' grok-4.8 ').kind === 'added', 'no catalog in the answer: still added (the switcher keeps its list)')
check(parseAddChoice({ key: 'anthropic:grok-4.8' }, 'xai', 'grok-4.8').kind === 'refused', "a key for another provider is not switched to")
check(parseAddChoice({ key: 'xai:Grok-4.8' }, 'xai', 'grok-4.8').kind === 'added', "Prometheus's own spelling of the name, inside the same provider: added (the settings already hold it)")
check(parseAddChoice({ key: 'xai:' }, 'xai', 'x').kind === 'refused' && parseAddChoice({ key: 'xai' }, 'xai', 'x').kind === 'refused' && parseAddChoice(null, 'xai', 'x').kind === 'refused', 'a bare provider key, or no body: refused, not trusted')
{
  const a = parseAddChoice({ key: 'xai:x', models: { models: [{ key: 'xai' }, { label: 'no key' }, null, 3], default_key: 'local' } }, 'xai', 'x')
  check(a.kind === 'added' && a.catalog?.models.length === 1, 'catalog rows without a key are dropped, not drawn')
}
check(!canTakeOtherModel([{ key: 'anthropic', label: 'Claude', is_default: true }], 'local'), 'a row the daemon flags as its default (an older one without default_key): no')

console.log('5. refusals, in words')
check(/Only the owner/.test(addChoiceFailure(err(403, { error: 'operator_only' }), 'xAI')), '403 operator_only: the owner only')
check(/no longer offers xAI/.test(addChoiceFailure(err(404, { error: 'unknown_preset', message: 'x' }), 'xAI')), '404 unknown_preset: names the provider')
check(/didn't accept that name/.test(addChoiceFailure(err(400, { error: 'bad_model' }), 'xAI')), '400 bad_model')
check(/own hardware/.test(addChoiceFailure(err(409, { error: 'backend_preset' }), 'Box')), '409 backend_preset')
check(/couldn't save/.test(addChoiceFailure(err(500, { error: 'persist_failed' }), 'xAI')) && /settings file/.test(addChoiceFailure(err(409, { error: 'no_config_file' }), 'xAI')), 'persist_failed and no_config_file, as PUT /api/model says them')
check(/Update Prometheus/.test(addChoiceFailure(err(404, { detail: 'Not Found' }), 'xAI')) && /Update Prometheus/.test(addChoiceFailure(err(405, { detail: 'Method Not Allowed' }), 'xAI')), 'a Prometheus without the route: update it')
check(/couldn't add/.test(addChoiceFailure(err(500, { error: 'boom' }), 'xAI')) && /couldn't add/.test(addChoiceFailure(new Error('socket hang up'), 'xAI')), 'anything else: a plain failure, never raw text')

console.log('6. wiring')
const sw = readFileSync(new URL('../../src/renderer/src/components/ModelSwitcher.tsx', import.meta.url), 'utf8')
const shell = readFileSync(new URL('../../src/renderer/src/components/ChatShell.tsx', import.meta.url), 'utf8')
check(/if \(!onAddModel \|\| !canTakeOtherModel\(v\.options, defaultKey\)\) return null/.test(sw), 'the row shows only with a handler, and only on a cloud provider')
check(/\{limited \? null : \(\s*<ModelSwitcher[\s\S]{0,400}onAddModel=\{onAddModel\}/.test(shell), 'the chat passes the handler to a switcher an approved device never gets')
check(/daemon\.write\(modelChoicesPath\(preset\), \{ model: name \}, 'POST'\)/.test(shell) && /await onSelectModel\(answer\.key\)/.test(shell), 'it adds through Prometheus, then switches this chat to the key Prometheus answered')
check(/if \(open \|\| addBusy\) return/.test(sw), "closing the menu mid-add keeps the field, so Prometheus's answer is not lost")
check(!/prometheus\.yaml/.test(shell.replace(/\/\/.*$|\/\*[\s\S]*?\*\//gm, '')), 'Beacon never writes the settings file itself')

console.log('7. the real answers (Prometheus #1001, a7a0dd1)')
type Rec = { status: number; json: Record<string, unknown> }
const R = JSON.parse(readFileSync(new URL('../../src/main/fixtures/model_choices_1001.json', import.meta.url), 'utf8')) as Record<string, Rec> & { preset: string }
const P = R.preset
const asErr = (r: Rec): Error => new Error(`HTTP ${r.status}: POST ${modelChoicesPath(P)} — ${JSON.stringify(r.json)}`)
{
  const a = parseAddChoice(R.add.json, P, '  Probe-Model-9  ')
  check(R.add.status === 200 && a.kind === 'added' && a.key === `${P}:Probe-Model-9` && Array.isArray(R.add.json.models), 'an add: the key for the trimmed name, its case kept, and `models` as a list')
  check(a.kind === 'added' && a.catalog !== null && a.catalog.models.some((m) => m.key === a.key) && a.catalog.default_key === null, 'the list Prometheus sends back has the new row; no default_key in it, so the switcher keeps its own')
  check(a.kind === 'added' && canTakeOtherModel(a.catalog!.models.filter((m) => m.key.startsWith(`${P}:`) || m.key === P), 'local'), "the provider's rows still take another name")
  check(a.kind === 'added' && !canTakeOtherModel(a.catalog!.models.filter((m) => m.key === 'local'), 'local'), 'the real local row takes none')
  check(parseAddChoice(R.add_again.json, P, 'Probe-Model-9').kind === 'added' && R.add_again.status === 200, 'a name already offered: the same 200')
  check(R.switch.status === 200 && R.switch.json.key === `${P}:Probe-Model-9`, 'the key it answered switches a chat at once')
}
check(R.bad_model.status === 400 && /didn't accept that name/.test(addChoiceFailure(asErr(R.bad_model), 'Claude')), 'bad_model, in words')
check(R.missing_model.json.error === 'bad_model', 'no name is bad_model too')
check(R.extra_field.json.error === 'invalid_request' && R.not_object.json.error === 'invalid_request' && /couldn't add/.test(addChoiceFailure(asErr(R.extra_field), 'Claude')), 'invalid_request: a plain failure (Beacon sends only the name)')
check(R.unknown_preset.status === 404 && /no longer offers Claude/.test(addChoiceFailure(asErr(R.unknown_preset), 'Claude')), 'unknown_preset names the provider')
check(R.backend_preset.json.error === 'unknown_preset', 'the default local key is not a preset at all (Beacon never offers the row there)')
check(R.as_device.status === 403 && /Only the owner/.test(addChoiceFailure(asErr(R.as_device), 'Claude')), "an approved device: operator_only (with the gate's detail, not a message), said as owner-only")
check(R.delete_builtin.json.error === 'not_listed' && R.delete_default.json.error === 'is_default' && R.delete_added.status === 200 && R.delete_again.json.error === 'not_listed', 'DELETE answers as agreed')
check(Array.isArray(R.tripwire) && R.tripwire.length === 0, 'recorded with nothing listening beyond loopback')

console.log('8. DELETE path, refusals, and Config -> Models wiring')
check(modelChoiceDeletePath('xai', 'grok-4.8') === '/api/models/xai/choices/grok-4.8' && isAllowedDaemonPath(modelChoiceDeletePath('xai', 'grok-4.8')), 'DELETE path is allowed by the bridge')
check(modelChoiceDeletePath('qwen', 'org/qwen5@latest') === '/api/models/qwen/choices/org/qwen5%40latest' && isAllowedDaemonPath(modelChoiceDeletePath('qwen', 'org/qwen5@latest')), 'slashes in model names stay path separators while special chars are encoded')
const delErr = (status: number, body: unknown): Error => new Error(`HTTP ${status}: DELETE /api/models/xai/choices/m — ${JSON.stringify(body)}`)
check(/Only the owner/.test(removeChoiceFailure(delErr(403, { error: 'operator_only' }), 'xAI')), 'DELETE 403 operator_only')
check(/default model/.test(removeChoiceFailure(delErr(409, { error: 'is_default' }), 'xAI')), 'DELETE 409 is_default')
check(/Only versions you added/.test(removeChoiceFailure(delErr(404, { error: 'not_listed' }), 'xAI')), 'DELETE 404 not_listed')
check(/Update Prometheus/.test(removeChoiceFailure(delErr(404, { detail: 'Not Found' }), 'xAI')) && /Update Prometheus/.test(removeChoiceFailure(delErr(405, { detail: 'Method Not Allowed' }), 'xAI')), 'DELETE on old daemon says to update Prometheus')
const keysTab = readFileSync(new URL('../../src/renderer/src/components/ModelKeysTab.tsx', import.meta.url), 'utf8')
check(/daemon\.write\(modelChoicesPath\(serviceId\), \{ model: name \}, 'POST'\)/.test(keysTab) && /daemon\.write\(modelChoiceDeletePath\(serviceId, model\), undefined, 'DELETE'\)/.test(keysTab), 'Config -> Models wires both POST add and DELETE remove through Prometheus')
check(/canEdit=\{svc\.kind === 'llm' && isOwner\}/.test(keysTab) && /canEdit && v\.removable/.test(keysTab), 'Config -> Models gates add/remove on owner + LLM preset, and remove on v.removable')
