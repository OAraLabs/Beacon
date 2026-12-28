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

console.log("\n[smoke] === the labels with an address, a model, a machine's name or a raw error: home machines, Mission Control, the model switcher ===")
{
  // Every form of the table: the one that can be edited, and the read-only ones (an older Prometheus's list, or one row for the main model).
  const from = (file: string, start = '', end?: string): string => {
    const text = readFileSync(join(process.cwd(), 'src/renderer/src/components', file), 'utf8')
    if (end === undefined) return text
    const at = text.indexOf(start)
    return at < 0 ? '' : text.slice(at, text.indexOf(end, at))
  }
  /** From `at` to the character that ends it outside its braces: a tag to its `>`, a label's braces to their last `}`. */
  const upTo = (text: string, at: number, end: '>' | '}'): string => {
    let depth = 0
    for (let i = at; i < text.length; i++) {
      if (text[i] === '{') depth++
      else if (text[i] === '}') depth--
      if (text[i] === end && depth === 0) return text.slice(at, i + 1)
    }
    return ''
  }
  // Every computed label in each of them: the ones that must be marked, and the known others, which are harmless or free text left for a
  // follow-up (an approval's or a task's description, a story's title). One on neither list fails, so a new label is looked at before it ships.
  for (const [what, source, marked, others] of [
    ['home machines, editable', from('HomeMachinesPanel.tsx', 'data-testid="backend-table"', '</table>'), ['{hostWords}', 'row.modelPath ??', 'row.availableModels.join', 'row.baseUrl ??', 'row.error'], []],
    ['home machines, read-only', from('ModelKeysTab.tsx', 'function BackendTable(', '\n}\n'), ['defaultRowLabel(main', '{name}', 'bk.model_path ??', 'pulled.join', 'bk.base_url ??', 'bk.error'], []],
    ['Mission Control', from('MissionControl.tsx'), ['status?.model ??', 'm.model ?? m.key', 'm.health?.error', '{t.summary}', '{a.summary}'],
      ['{a.description}', '{item.sessionId}', '{backgroundSummaryTitle(taskSnap)}', '{refused.title}', '{`Stop ${t.description || t.type}`}', '{`Stop task ${t.id}`}', "{j.lastStatus === 'success' ? 'last run ok' : `last run ${j.lastStatus ?? 'unknown'}`}", '{j.schedule}', '{checked ?? undefined}', '{r.title}']],
    ['the model switcher', from('ModelSwitcher.tsx'), ['Model list unavailable', 'click to switch', 'o.detail'], ['{`${MC.other} ${v.label}`}']]
  ] as const) {
    const labels = [...source.matchAll(/(?:title|aria-label)=(?=\{)/g)]
      .map((m) => {
        // The tag it is in: the last `<` that is not a type's (`querySelector<HTMLElement>`).
        const open = [...source.slice(0, m.index).matchAll(/(?<!\w)<[a-z]/gi)].at(-1)?.index ?? 0
        return { tag: upTo(source, open, '>').replace(/\/\*[\s\S]*?\*\//g, ''), says: upTo(source, m.index + m[0].length, '}') }
      })
      .filter(({ tag }) => !/^<Card\b/.test(tag)) // a Card's title is its heading, not a tooltip
    const [on, off] = [labels.filter((l) => /\sdata-untrusted[\s>]/.test(l.tag)), labels.filter((l) => !/\sdata-untrusted[\s>]/.test(l.tag))].map((ls) => ls.map((l) => l.says))
    assert(on.length === marked.length && marked.every((t, i) => on[i].includes(t)), `${what}: the labels with an address, a model, a machine's name or a raw error are marked, so a click on one is not written down`, on)
    assert(off.every((says) => (others as readonly string[]).includes(says)), `${what}: every other label is a known one`, off.filter((says) => !(others as readonly string[]).includes(says)))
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
