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
import {
  MACHINE_KINDS, MACHINE_LABEL, MACHINE_PICTURES_KEY, MAX_GPUS, deviceKey, devicePicture, holdsGpus, homeMachineKey, homeMachinePicture,
  macModelKind, parsePictureChoices, savePictureChoice, withPictureChoice
} from '@shared/machine-picture'
import { settingScope } from '@shared/daemon-profiles'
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

  console.log('\n[smoke] === 5. a chosen picture: what is saved, and what is not ===')
  {
    const phone = deviceKey('d-1')
    const box = homeMachineKey('gpu_box')
    let raw = withPictureChoice(null, box, { picture: 'gpu-tower', gpus: 2 })
    assert(raw === '{"machine:gpu_box":{"picture":"gpu-tower","gpus":2}}', 'saved: the picture and the number of GPUs, under the name Prometheus uses, and nothing else', raw)
    raw = withPictureChoice(raw, phone, { picture: 'ipad', gpus: 3 })
    const both = parsePictureChoices(raw)
    assert(both.get(phone)?.picture === 'ipad' && both.get(phone)?.gpus === 0, 'a picture that holds no GPUs saves none')
    assert(both.get(box)?.gpus === 2, 'changing one machine leaves the others')
    assert(devicePicture({ platform: 'ios' }, null, both.get(phone)).label === 'iPad' && devicePicture({ platform: 'macos', is_self: true }, 'mac-mini', { picture: 'mac-studio', gpus: 0 }).kind === 'mac-studio', "the person's choice wins, over this Mac's own picture too")
    assert(homeMachinePicture(both.get(box)).label === 'GPU tower' && homeMachinePicture().kind === 'box', 'a home machine: the choice, else the plain box')
    assert(withPictureChoice(raw, phone, null) === '{"machine:gpu_box":{"picture":"gpu-tower","gpus":2}}', 'Automatic removes the entry')
    const odd = '{"device:a":{"picture":"hoverboard","gpus":9},"device:b":{"picture":"gpu-tower","gpus":9},"device:c":{"picture":"gpu-tower","gpus":-1},"device:d":{"picture":"gpu-tower","gpus":1.5},"device:e":null,"device:f":7,"device:g":{"gpus":3},"device:h":{},"device:i":[]}'
    const p = parsePictureChoices(odd)
    assert(p.get('device:a')?.picture === 'box' && p.get('device:b')?.gpus === MAX_GPUS && p.get('device:c')?.gpus === 0 && p.get('device:d')?.gpus === 0 && p.size === 4, 'an unknown picture is the plain box, a count outside 0 to 4 is brought inside, and an entry with no picture is no choice')
    assert(withPictureChoice(odd, 'device:b', null).includes('"device:a":{"picture":"hoverboard","gpus":9}'), 'one a newer Beacon saved is kept as it was')
    for (const bad of ['', 'not json', '[]', 'null', '7', '"x"']) assert(parsePictureChoices(bad).size === 0 && withPictureChoice(bad, box, { picture: 'box', gpus: 0 }) === '{"machine:gpu_box":{"picture":"box","gpus":0}}', `a damaged setting (${JSON.stringify(bad)}) reads as nothing chosen, and can be written again`)
    assert(withPictureChoice(withPictureChoice(null, '__proto__', { picture: 'box', gpus: 1 }), 'constructor', { picture: 'box', gpus: 0 }) === '{"__proto__":{"picture":"box","gpus":1},"constructor":{"picture":"box","gpus":0}}', 'an awkward key is only a key')
    assert(MACHINE_KINDS.filter(holdsGpus).join(' ') === 'mac-pro dgx-spark gpu-tower gpu-card cloud-gpu rack-server mini-pc windows-laptop box', 'GPUs are asked about only for machines that hold them')
    assert(settingScope(MACHINE_PICTURES_KEY) === 'prometheus', 'kept with the Prometheus it is about')
    // Saving, against a store as slow and as faulty as we like.
    let stored: string | null = null
    let broken = false
    const keys = new Set<string>()
    const store = {
      get: async (k: string) => {
        keys.add(k)
        const asked = stored // what it was when asked, not when the answer arrives
        await new Promise((r) => setTimeout(r, 20))
        return asked
      },
      set: async (k: string, v: string) => {
        keys.add(k)
        if (broken) throw new Error('disk full')
        stored = v
      }
    }
    await Promise.all([savePictureChoice(store, box, { picture: 'gpu-tower', gpus: 2 }), savePictureChoice(store, phone, { picture: 'ipad', gpus: 0 })])
    assert(stored === '{"machine:gpu_box":{"picture":"gpu-tower","gpus":2},"device:d-1":{"picture":"ipad","gpus":0}}', 'two saves at once: both stay', String(stored))
    broken = true
    const refused = await savePictureChoice(store, box, null).then(() => false, () => true)
    broken = false
    assert(refused && (await savePictureChoice(store, phone, null)) === '{"machine:gpu_box":{"picture":"gpu-tower","gpus":2}}', 'a save that fails says so, and the next one works')
    assert([...keys].join() === MACHINE_PICTURES_KEY, 'and one setting is all it touches', [...keys].join())
    // What is saved is under a name or an id, never an address: each page hands over exactly this.
    const handed = (file: string): string => [...code(file).matchAll(/(?:deviceKey|homeMachineKey)\([^)]*\)/g)].map((m) => m[0]).join(' ')
    const machinesPage = code('src/renderer/src/components/HomeMachinesPanel.tsx')
    assert(handed('src/renderer/src/components/HomeMachinesPanel.tsx') === 'homeMachineKey(picking) homeMachineKey(picking) homeMachineKey(row.name)' && [...machinesPage.matchAll(/setPicking\(([^)]*)\)/g)].map((m) => m[1]).join(' ') === 'null row.name', "a home machine's choice is saved under its name", handed('src/renderer/src/components/HomeMachinesPanel.tsx'))
    assert(/^(deviceKey\((d|picking)\.id\) ?)+$/.test(handed('src/renderer/src/components/DevicesPanel.tsx')), "a device's under the id Prometheus gave it", handed('src/renderer/src/components/DevicesPanel.tsx'))
    const saving = ['src/shared/machine-picture.ts', 'src/renderer/src/picture-choices.ts', 'src/renderer/src/components/PicturePicker.tsx'].map(code).join('\n')
    assert(!/console\.|localStorage/.test(saving), 'and it is written nowhere else, a log included')
    assert(/\.filter\(\(e\) => e\.tabIndex >= 0 && /.test(code('src/renderer/src/components/useDialogFocus.ts')), 'Tab goes past a control that is not a Tab stop (the pictures not chosen)')
    assert(using(/savePictureChoice/) === 'src/renderer/src/picture-choices.ts src/shared/machine-picture.ts' && using(/withPictureChoice/) === 'src/shared/machine-picture.ts' && !/daemon\.|fetch|homeMachines\./.test(code('src/renderer/src/picture-choices.ts') + code('src/renderer/src/components/PicturePicker.tsx')), 'one place writes it, and neither it nor the picker talks to Prometheus')
  }

  const MIN_CHECKS = 68
  if (checks < MIN_CHECKS) assert(false, `only ${checks} checks ran, expected at least ${MIN_CHECKS}`)
  console.log(`\n[smoke] outcome: ${failures === 0 ? 'PASS ✓' : `FAIL ✗ (${failures})`} (${checks} checks)`)
  process.exit(failures === 0 ? 0 : 1)
}

void main().catch((e) => {
  console.log(`[smoke] FAIL  crashed: ${e instanceof Error ? e.stack : String(e)}`)
  process.exit(1)
})
