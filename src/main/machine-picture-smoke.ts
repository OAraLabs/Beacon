/**
 * Machine-picture smoke: which drawing stands for which machine, and where this Mac's model may go.
 *
 * A picture says something about a person's hardware, so it comes from a fact or it is the plain box. And the one model Beacon can read,
 * its own Mac's, stays on that Mac: main hands the page a drawing's name and nothing else.
 *
 * Run: npm run smoke:machine-picture
 */
import { execFileSync } from 'node:child_process'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { MACHINE_KINDS, MACHINE_LABEL, devicePicture, macModelKind } from '@shared/machine-picture'
import { thisComputerPicture } from './this-computer-picture'

let failures = 0
let checks = 0
const assert = (ok: boolean, label: string, extra?: string): void => {
  checks++
  if (!ok) failures++
  console.log(`[smoke] ${ok ? 'PASS' : 'FAIL'}  ${label}${!ok && extra ? `\n         ${extra}` : ''}`)
}
const src = (p: string): string => readFileSync(join(process.cwd(), p), 'utf8')
/** Code only: a comment that explains a rule must not satisfy it, or break it. */
const code = (p: string): string => src(p).replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')

async function main(): Promise<void> {
  console.log('\n[smoke] === 1. a Mac model gives its family ===')
  for (const [model, want] of [
    ['Mac16,10', 'mac-mini'], ['Mac14,12', 'mac-mini'], ['Macmini9,1', 'mac-mini'],
    ['Mac13,2', 'mac-studio'], ['Mac15,14', 'mac-studio'], ['Mac17,15', 'mac-studio'],
    ['Mac14,8', 'mac-pro'], ['MacPro7,1', 'mac-pro'],
    ['Mac16,3', 'imac'], ['iMac21,1', 'imac'], ['iMacPro1,1', 'imac'],
    ['Mac18,1', 'macbook'], ['Mac14,2', 'macbook'], ['MacBookPro18,3', 'macbook'], ['MacBookAir10,1', 'macbook'], ['MacBook10,1', 'macbook'],
    ['Mac16,10\n', 'mac-mini']
  ] as const)
    assert(macModelKind(model) === want, `${JSON.stringify(model)} is ${want}`, String(macModelKind(model)))
  for (const model of ['Mac99,1', 'Mac16,100', 'VirtualMac2,1', 'Macmini', 'xMacmini9,1', '', '__proto__'])
    assert(macModelKind(model) === null, `${JSON.stringify(model)} is not guessed at`, String(macModelKind(model)))

  console.log('\n[smoke] === 2. a device gets a picture from what Prometheus says, else the plain box ===')
  assert(devicePicture({ platform: 'ios' }, null).kind === 'iphone' && devicePicture({ platform: 'ios' }, null).label === 'iPhone or iPad', 'ios: a phone, and the words do not claim which')
  assert(devicePicture({ platform: 'macos' }, null).label === 'Mac', 'macos: "Mac", never a model nobody reported')
  for (const platform of ['acp', 'other', 'android', '', 'constructor'])
    assert(devicePicture({ platform }, null).kind === 'box', `${JSON.stringify(platform)}: the plain box`)
  assert(devicePicture({ platform: 'macos', is_self: true }, 'mac-mini').label === 'Mac mini', "this Beacon's own row shows the Mac it runs on")
  assert(devicePicture({ platform: 'macos' }, 'mac-mini').label === 'Mac' && devicePicture({ platform: 'ios' }, 'mac-mini').kind === 'iphone', "and no other row borrows this Mac's picture")
  assert(devicePicture({ platform: 'macos', is_self: true }, null).label === 'Mac', 'a model Beacon could not read: back to what Prometheus says')
  assert(MACHINE_KINDS.every((k) => MACHINE_LABEL[k].length > 0) && new Set(Object.values(MACHINE_LABEL)).size === MACHINE_KINDS.length, `each of the ${MACHINE_KINDS.length} pictures has its own name`)

  console.log("\n[smoke] === 3. this Mac's model stays on this Mac ===")
  assert((await thisComputerPicture('darwin', async () => 'Mac16,10\n')) === 'mac-mini', "main answers with a drawing's name, not the model")
  assert((await thisComputerPicture('darwin', async () => null)) === null && (await thisComputerPicture('darwin', async () => 'Mac99,1')) === null, 'unreadable or unknown: null, never the raw text')
  let asked = false
  assert((await thisComputerPicture('linux', async () => ((asked = true), 'Mac16,10'))) === null && !asked, 'off a Mac: nothing is read')
  // The real read, on the Mac this runs on: were it to break, every person's own card would quietly say "Mac". Never printed.
  const mine = process.platform === 'darwin' ? execFileSync('/usr/sbin/sysctl', ['-n', 'hw.model']).toString() : null
  assert(mine === null || (mine.trim().length > 0 && (await thisComputerPicture()) === macModelKind(mine)), "on a Mac, the model really is read (this Mac's own drawing)")
  const reader = code('src/main/this-computer-picture.ts')
  assert(/\/usr\/sbin\/sysctl/.test(reader) && !/console\.|\blog\w*\(|fetch|request\(|writeFile|appendFile|setSetting|\.send\(/.test(reader), 'the file that reads it has no way to log, store or send it')
  const files: string[] = []
  const walk = (dir: string): void => {
    for (const n of readdirSync(join(process.cwd(), dir))) {
      const p = `${dir}/${n}`
      if (statSync(join(process.cwd(), p)).isDirectory()) walk(p)
      else if (/\.tsx?$/.test(n) && !n.endsWith('-smoke.ts')) files.push(p)
    }
  }
  walk('src')
  const using = (re: RegExp): string => files.filter((f) => re.test(code(f))).sort().join(' ')
  assert(using(/hw\.model/) === 'src/main/this-computer-picture.ts', 'nothing else reads the model', using(/hw\.model/))
  const want = 'src/main/index.ts src/main/this-computer-picture.ts src/preload/index.ts src/renderer/src/components/DevicesPanel.tsx src/shared/ipc.ts'
  assert(using(/thisComputerPicture/) === want, 'and the Devices page is the only place that asks for the picture', using(/thisComputerPicture/))

  console.log('\n[smoke] === 4. the drawings are Beacon\'s own, and in the app ===')
  const art = code('src/renderer/src/components/MachinePicture.tsx')
  assert(!/https?:|<image|<img|<use|url\(|href|\bimport\([^)]*\)|\.(svg|png|jpe?g|webp)\b/i.test(art), 'nothing is loaded: no address, image file or outside reference')
  assert(!/(fill|stroke)="(?!none|currentColor)/.test(art), "they take the theme's colour, never one of their own")

  const MIN_CHECKS = 43
  if (checks < MIN_CHECKS) assert(false, `only ${checks} checks ran, expected at least ${MIN_CHECKS}`)
  console.log(`\n[smoke] outcome: ${failures === 0 ? 'PASS ✓' : `FAIL ✗ (${failures})`} (${checks} checks)`)
  process.exit(failures === 0 ? 0 : 1)
}

void main().catch((e) => {
  console.log(`[smoke] FAIL  crashed: ${e instanceof Error ? e.stack : String(e)}`)
  process.exit(1)
})
