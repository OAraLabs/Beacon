// What changed the view, written when Settings opens (src/shared/view-trail.ts): one line per opening in <profile>/logs/view-trail.log,
// so a view that jumps (Settings opened from Chats, Mission Control behind it) explains itself next time.
//
//   npm run build && npm run smoke:view-trail
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { clickName, inputLabel, keepTail, pushStep, trailLine, VIEW_TRAIL_KEEP, type ViewStep } from '@shared/view-trail'

let failures = 0
function assert(cond: boolean, label: string, extra?: unknown): void {
  console.log(`[smoke] ${cond ? 'PASS' : 'FAIL'}  ${label}${!cond && extra !== undefined ? ` — ${JSON.stringify(extra)}` : ''}`)
  if (!cond) failures++
}

const step = (o: Partial<ViewStep>): ViewStep => ({ at: 1_000, from: 'chat', to: 'mission', how: 'change', input: null, inputAgoMs: null, ...o })

console.log('\n[smoke] === the trail ===')
{
  let t: ViewStep[] = []
  for (let i = 0; i < VIEW_TRAIL_KEEP + 5; i++) t = pushStep(t, step({ at: i }))
  assert(t.length === VIEW_TRAIL_KEEP && t[0].at === 5, `only the last ${VIEW_TRAIL_KEEP} changes are kept, oldest dropped`, t.map((s) => s.at))
}

console.log('\n[smoke] === the line ===')
{
  const line = trailLine({
    at: Date.UTC(2026, 10, 4, 15, 0, 0),
    opener: 'menu',
    view: 'mission',
    rendererUpMs: 1_500,
    steps: [
      step({ at: Date.UTC(2026, 10, 4, 14, 59, 50), from: null, to: 'mission', how: 'mount' }),
      step({ at: Date.UTC(2026, 10, 4, 14, 59, 55), from: 'mission', to: 'chat', input: 'click Chats', inputAgoMs: 12 })
    ]
  })
  assert(!line.includes('\n'), 'one line', line)
  assert(line.startsWith('2026-11-04T15:00:00.000Z settings opened (menu) on mission'), 'when, how Settings opened, the view on screen', line)
  assert(line.includes('renderer up 1.5s'), "how long the page has been up: a reload says so (it's what resets the view)", line)
  assert(line.includes('mount → mission') && line.includes('mission → chat after click Chats (12 ms)'), 'each change, and the input just before it', line)
}

console.log('\n[smoke] === what an input is called (never what was typed) ===')
{
  assert(inputLabel({ kind: 'key', key: ',', meta: true }) === 'key ⌘,', 'a shortcut by its keys')
  assert(inputLabel({ kind: 'key', key: 'a' }) === 'key (typing)' && inputLabel({ kind: 'key', key: 'A', shift: true }) === 'key (typing)', 'typing is never recorded')
  assert(inputLabel({ kind: 'key', key: 'Escape' }) === 'key Escape', 'a named key by name')
  assert(inputLabel({ kind: 'click', label: 'Chats' }) === 'click Chats', 'a click by the control it hit')
  assert(inputLabel({ kind: 'click', label: 'x'.repeat(200) }).length <= 50, 'a long label is cut short')
  const el = (tagName: string, attrs: Record<string, string>): Parameters<typeof clickName>[0] => ({ tagName, getAttribute: (n) => attrs[n] ?? null, hasAttribute: (n) => n in attrs })
  assert(clickName(el('BUTTON', { title: 'Refresh', 'aria-label': 'Refresh devices' })) === 'Refresh' && clickName(el('BUTTON', { 'aria-label': 'Send' })) === 'Send', "a control goes by its tooltip, else its label")
  assert(clickName(el('DIV', { title: "Alex's iPhone", 'data-untrusted': '' })) === 'div' && clickName(el('BUTTON', {})) === 'button' && clickName(null) === 'page', "a device's name is never written down: only what kind of thing was clicked")
}

console.log('\n[smoke] === the home machines table: no address, model, machine name or raw error is written down ===')
{
  // Every form of it: the one that can be edited, and the read-only ones (an older Prometheus's list, or one row for the main model).
  const from = (file: string, start: string, end: string): string => {
    const text = readFileSync(join(process.cwd(), 'src/renderer/src/components', file), 'utf8')
    const at = text.indexOf(start)
    return at < 0 ? '' : text.slice(at, text.indexOf(end, at))
  }
  /** The opening tag around `at`, to the `>` that ends it (not one inside its braces). */
  const tagAround = (text: string, at: number): string => {
    const open = text.slice(0, at).search(/<[a-z]+(?![\s\S]*<[a-z])/)
    let depth = 0
    for (let i = open; i < text.length; i++) {
      if (text[i] === '{') depth++
      else if (text[i] === '}') depth--
      else if (text[i] === '>' && depth === 0) return text.slice(open, i + 1)
    }
    return ''
  }
  for (const [what, table, tooltips] of [
    ['editable', from('HomeMachinesPanel.tsx', 'data-testid="backend-table"', '</table>'), ['row.modelPath ??', 'row.availableModels.join', 'row.baseUrl ??', 'row.error']],
    ['read-only', from('ModelKeysTab.tsx', 'function BackendTable(', '\n}\n'), ['defaultRowLabel(main', 'title={name}', 'bk.model_path ??', 'pulled.join', 'bk.base_url ??', 'bk.error']]
  ] as const) {
    const label = /(?:title|aria-label)=\{/
    const tags = [...table.matchAll(new RegExp(label, 'g'))]
      .map((m) => tagAround(table, m.index))
      .filter((t) => /base_?url|model_?path|\.model\b|models|pulled|defaultRowLabel|\.error\b|=\{name\}/i.test(t.slice(t.search(label))))
    assert(tags.length === tooltips.length && tooltips.every((t, i) => tags[i].includes(t)), `${what}: the labels with an address, a model, a machine's name or a raw error are the ones expected`, tags)
    assert(tags.length > 0 && tags.every((t) => /\sdata-untrusted[\s>]/.test(t)), `${what}: each of them is marked, so a click on it is not written down`, tags.filter((t) => !/\sdata-untrusted[\s>]/.test(t)))
  }
}

console.log('\n[smoke] === the file stays small ===')
{
  const text = Array.from({ length: 1000 }, (_, i) => `line ${i}`).join('\n') + '\n'
  const kept = keepTail(text, 200)
  assert(kept.length <= 200 && kept.endsWith('line 999\n') && kept.split('\n')[0].startsWith('line '), 'whole lines from the end, within the limit', kept.slice(0, 40))
  assert(keepTail('short\n', 200) === 'short\n', 'a short file is left as it is')
}

if (failures) {
  console.log(`\n[smoke] FAIL — ${failures} check(s) failed`)
  process.exit(1)
}
console.log('\n[smoke] ALL PASS')
