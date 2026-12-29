// What changed the view, written when Settings opens (src/shared/view-trail.ts): one line per opening in <profile>/logs/view-trail.log,
// so a view that jumps (Settings opened from Chats, Mission Control behind it) explains itself next time.
//
//   npm run build && npm run smoke:view-trail
import { homeLabel, navTreeFor } from '@shared/ui-mode'
import { clickName, inputLabel, keepTail, ownNames, pushStep, TRAIL_CONTROLS, trailLine, VIEW_TRAIL_KEEP, type ViewStep } from '@shared/view-trail'
import { NAV_TREE, NAV_VIEWS, viewLabel, type NavGroupId, type ViewId } from '@shared/views'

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
}

console.log("\n[smoke] === a click is written down only by one of Beacon's own names ===")
{
  const clicked = (attrs: Record<string, string>, tagName = 'BUTTON'): string =>
    inputLabel({ kind: 'click', label: clickName({ tagName, getAttribute: (n) => attrs[n] ?? null, hasAttribute: (n) => n in attrs }) })
  /** Its label as a tooltip, as what a screen reader says, and as both: all must come out the same. */
  const all = (label: string, want: string): boolean => [['title'], ['aria-label'], ['title', 'aria-label']].every((on) => clicked(Object.fromEntries(on.map((n) => [n, label]))) === want)

  const names = ownNames()
  const lost = names.filter((n) => !all(n, `click ${n}`))
  assert(names.length > 0 && lost.length === 0, 'every name on the list is kept, whole', lost)
  // Asked of the registries, not of the list: the pages, and what the rail shows in each mode.
  const shown = [
    ...NAV_VIEWS.map((v) => v.label),
    ...(['full', 'everyday'] as const).flatMap((m) => navTreeFor(m).map((e) => (e.kind === 'group' ? e.group.label : e.id === 'mission' ? homeLabel(m) : viewLabel(e.id))))
  ]
  assert(['Chats', 'Mission', 'Today', 'Config'].every((n) => shown.includes(n)) && shown.every((n) => all(n, `click ${n}`)), "every page and every button in the rail is kept, in both modes", shown.filter((n) => !all(n, `click ${n}`)))
  assert(Object.values(TRAIL_CONTROLS).every((n) => all(n, `click ${n}`)), 'so is every fixed control that opens Settings or changes the view')
  const extra = names.filter((n) => !shown.includes(n) && !(Object.values(TRAIL_CONTROLS) as string[]).includes(n))
  assert(extra.length === 0, 'and nothing else is on the list', extra)

  for (const [what, label] of [
    ['an address', 'http://gpu-box:11434'],
    ['a model', 'example-model · ollama'],
    ["a machine's name", 'gpu_box'],
    ["a chat's title", 'Notes for the trip'],
    ['a file path', '/models/example-model.gguf'],
    ['a raw error', 'http://gpu-box:11434 said no'],
    ['a name with more after it', 'Chats · example-model'],
    ['a name with a space after it', 'Chats '],
    ['a name in other letters', 'chats'],
    ["one of Beacon's own labels that is not on the list", 'Refresh']
  ]) {
    assert(all(label, 'click button') && clicked({ title: label }, 'TD') === 'click td', `${what}: only the tag is written`, clicked({ title: label }))
    assert(clicked({ title: label, 'data-untrusted': '' }) === 'click button', `${what}, marked data-untrusted: the same`)
  }
  assert(clicked({ title: 'gpu_box', 'aria-label': 'Chats' }) === 'click Chats', 'a control with two labels goes by the one on the list')
  assert(clicked({ title: 'Files', 'data-untrusted': '' }, 'SPAN') === 'click span', 'a device named like a page is not taken for the page')
  assert(clicked({}) === 'click button' && clickName(null) === 'page', 'no label: the tag; nothing to name: the page')

  // A page and a rail group added to the registries (this process's copy), and nothing else touched.
  assert(all('Brand New', 'click button') && all('New Group', 'click button'), 'before they are added, a new page and a new group are not known')
  NAV_VIEWS.push({ id: 'brand-new' as ViewId, label: 'Brand New' })
  NAV_TREE.push({ kind: 'group', group: { id: 'grp:new' as NavGroupId, label: 'New Group', children: ['brand-new' as ViewId] } })
  assert(all('Brand New', 'click Brand New') && all('New Group', 'click New Group'), 'a new page and a new group are on the list by themselves')
  NAV_VIEWS.pop()
  NAV_TREE.pop()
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
