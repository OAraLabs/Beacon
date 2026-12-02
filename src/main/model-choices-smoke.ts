/**
 * model-choices-smoke — "Other model…" in the model picker (@shared/model-choices), headless: the name check, which
 * providers take a name, the 200 body, and each refusal in Beacon's words. The contract is the one agreed with the
 * Prometheus session on 2026-12-02 (POST /api/models/{preset}/choices); no recorded answer exists yet, so these bodies are
 * written from it and must be replaced by a recording once Prometheus ships the route.
 */
import { readFileSync } from 'node:fs'
import { isAllowedDaemonPath } from '@shared/daemon-api'
import { addChoiceFailure, canTakeOtherModel, modelChoicesPath, modelNameProblem, parseAddChoice } from '@shared/model-choices'

const MIN_CHECKS = 20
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
check(!canTakeOtherModel([{ key: 'mini', label: 'mini', backend: 'mini' }], 'local'), 'a box of your own: no (it lists what it serves)')
check(!canTakeOtherModel([{ key: 'local', label: 'Local', backend: 'local' }], 'local'), 'the default local row: no')
check(!canTakeOtherModel([], 'local'), 'nothing to add to: no')

console.log('4. the answer')
const ok = parseAddChoice({ key: 'xai:grok-4.8', models: { models: [{ key: 'xai', label: 'xAI' }, { key: 'xai:grok-4.8', label: 'xAI · grok-4.8' }], default_key: 'local' } }, 'xai', 'grok-4.8')
check(ok.kind === 'added' && ok.key === 'xai:grok-4.8' && ok.catalog?.models.length === 2 && ok.catalog.default_key === 'local', 'added: the key to switch to and the fresh catalog')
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
check(/own hardware/.test(addChoiceFailure(err(409, { error: 'backend_preset' }), 'mini')), '409 backend_preset')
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
