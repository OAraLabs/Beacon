// Which drawing stands for which machine — shared by the renderer (MachinePicture.tsx draws them), main (which reads this Mac's model)
// and the smoke. No DOM, no Node.
//
// The words under a picture are a claim about someone's hardware, so they say only what is known. Prometheus keeps one word per device
// (ios, macos, acp, other) and no model: "macos" is drawn as the commonest Mac and labelled "Mac", never "MacBook"; "ios" is drawn as a
// phone and labelled "iPhone or iPad"; anything else is the plain box. The one model Beacon knows is that of the Mac it runs on, read
// there and used there: main turns it into a MachineKind and only the kind reaches the page.

export const MACHINE_KINDS = [
  'mac-mini',
  'mac-studio',
  'mac-pro',
  'macbook',
  'imac',
  'dgx-spark',
  'gpu-tower',
  'gpu-card',
  'cloud-gpu',
  'rack-server',
  'mini-pc',
  'storage-box',
  'raspberry-pi',
  'iphone',
  'ipad',
  'android-phone',
  'windows-laptop',
  'smart-glasses',
  'box'
] as const

export type MachineKind = (typeof MACHINE_KINDS)[number]

export const MACHINE_LABEL: Record<MachineKind, string> = {
  'mac-mini': 'Mac mini',
  'mac-studio': 'Mac Studio',
  'mac-pro': 'Mac Pro',
  macbook: 'MacBook',
  imac: 'iMac',
  'dgx-spark': 'DGX Spark',
  'gpu-tower': 'GPU tower',
  'gpu-card': 'GPU card',
  'cloud-gpu': 'Cloud GPU',
  'rack-server': 'Rack server',
  'mini-pc': 'Mini PC',
  'storage-box': 'Storage box',
  'raspberry-pi': 'Raspberry Pi',
  iphone: 'iPhone',
  ipad: 'iPad',
  'android-phone': 'Android phone',
  'windows-laptop': 'Windows laptop',
  'smart-glasses': 'Smart glasses',
  box: 'Computer'
}

/** `Mac16,10` says nothing about its family, so each one is listed, from Apple's "Identify your Mac" pages (read 2026-12-28). One that
 *  is not here is a Mac newer than this list, and reads as a plain "Mac". */
const MAC_MODELS: Partial<Record<MachineKind, string>> = {
  'mac-mini': '14,3 14,12 16,10 16,11 17,16 18,5',
  'mac-studio': '13,1 13,2 14,13 14,14 15,14 16,9 17,14 17,15',
  'mac-pro': '14,8',
  imac: '15,4 15,5 16,2 16,3 18,3 18,4',
  macbook:
    '14,2 14,5 14,6 14,7 14,9 14,10 14,15 15,3 15,6 15,7 15,8 15,9 15,10 15,11 15,12 15,13 16,1 16,5 16,6 16,7 16,8 16,12 16,13 ' +
    '17,2 17,3 17,4 17,6 17,7 17,8 17,9 17,10 17,11 17,12 17,13 18,1'
}
const BY_MODEL = new Map<string, MachineKind>(Object.entries(MAC_MODELS).flatMap(([kind, list]) => list.split(' ').map((n) => [`Mac${n}`, kind as MachineKind] as const)))

/** Macs up to 2021 carry the family in the identifier (`Macmini9,1`). */
const BY_FAMILY: Array<[RegExp, MachineKind]> = [
  [/^MacBook(Pro|Air)?\d+,\d+$/, 'macbook'],
  [/^Macmini\d+,\d+$/, 'mac-mini'],
  [/^iMac(Pro)?\d+,\d+$/, 'imac'],
  [/^MacPro\d+,\d+$/, 'mac-pro']
]

/** The drawing for `sysctl hw.model`, or null for one this list does not know (a virtual machine, a newer Mac). */
export function macModelKind(model: string): MachineKind | null {
  const m = model.trim()
  return BY_MODEL.get(m) ?? BY_FAMILY.find(([re]) => re.test(m))?.[1] ?? null
}

/** What to draw for one machine, and the words under it. */
export interface MachineLook {
  kind: MachineKind
  /** What is known, in words: may say less than the drawing shows ("Mac" under a MacBook). */
  label: string
  gpus: number
}

/** The picture for one enrolled device: the person's choice, else what is known. `thisComputer` is the drawing for the Mac Beacon runs
 *  on, and counts only for the row that is this Beacon. */
export function devicePicture(d: { platform: string; is_self?: boolean }, thisComputer: MachineKind | null, choice?: PictureChoice): MachineLook {
  if (choice) return chosenLook(choice)
  if (d.is_self === true && thisComputer) return { kind: thisComputer, label: MACHINE_LABEL[thisComputer], gpus: 0 }
  switch (d.platform) {
    case 'ios':
      return { kind: 'iphone', label: 'iPhone or iPad', gpus: 0 }
    case 'macos':
      return { kind: 'macbook', label: 'Mac', gpus: 0 }
    case 'acp':
      return { kind: 'box', label: 'Code editor', gpus: 0 }
    default:
      return { kind: 'box', label: 'Other device', gpus: 0 }
  }
}

/** The picture for one home machine. Prometheus knows its server and model, not its hardware, so without a choice it is the plain box. */
export function homeMachinePicture(choice?: PictureChoice): MachineLook {
  return choice ? chosenLook(choice) : { kind: 'box', label: MACHINE_LABEL.box, gpus: 0 }
}

const chosenLook = (c: PictureChoice): MachineLook => ({ kind: c.picture, label: MACHINE_LABEL[c.picture], gpus: c.gpus })

// ── A picture somebody chose ────────────────────────────────────────────────────────────────────────────────────────────────────────
//
// One setting, kept with the Prometheus it is about (@shared/daemon-profiles) and never sent to it: `{ "<key>": { picture, gpus } }`. The
// key is the id Prometheus gave the device, or the name the home machine has on the Models page. That name is the person's own, but the one
// Beacon suggests is the first part of the machine's address, so it can be a hostname's first word. No address, domain or Mac model is saved.

export const MACHINE_PICTURES_KEY = 'machine:pictures'
export const MAX_GPUS = 4

export interface PictureChoice {
  picture: MachineKind
  /** 0 to MAX_GPUS; always 0 for a picture that holds none. */
  gpus: number
}

export const deviceKey = (id: string): string => `device:${id}`
export const homeMachineKey = (name: string): string => `machine:${name}`

const HOLDS_GPUS: ReadonlySet<string> = new Set<MachineKind>(['mac-pro', 'dgx-spark', 'gpu-tower', 'gpu-card', 'cloud-gpu', 'rack-server', 'mini-pc', 'windows-laptop', 'box'])
export const holdsGpus = (kind: MachineKind): boolean => HOLDS_GPUS.has(kind)

export const gpuWords = (n: number): string => (n === 1 ? '1 GPU' : `${n} GPUs`)

/** The stored object as it is, or {} for anything that is not one. */
function storedPictures(raw: string | null): Record<string, unknown> {
  try {
    const v: unknown = JSON.parse(raw ?? '{}')
    return v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

/** Every choice, by key. A picture this Beacon does not know (a newer one saved it) is the plain box; an entry with none is no choice. */
export function parsePictureChoices(raw: string | null): Map<string, PictureChoice> {
  const out = new Map<string, PictureChoice>()
  for (const [key, v] of Object.entries(storedPictures(raw))) {
    if (v === null || typeof v !== 'object') continue
    const { picture, gpus } = v as { picture?: unknown; gpus?: unknown }
    if (typeof picture !== 'string') continue
    const kind = MACHINE_KINDS.find((k) => k === picture) ?? 'box'
    out.set(key, { picture: kind, gpus: clampGpus(kind, gpus) })
  }
  return out
}

/** The setting with one machine's choice changed (null: back to Beacon's own pick). The others are kept exactly as stored. */
export function withPictureChoice(raw: string | null, key: string, choice: PictureChoice | null): string {
  const kept = Object.entries(storedPictures(raw)).filter(([k]) => k !== key)
  if (choice) kept.push([key, { picture: choice.picture, gpus: clampGpus(choice.picture, choice.gpus) }])
  return JSON.stringify(Object.fromEntries(kept))
}

let lastSave: Promise<unknown> = Promise.resolve()

/** Saves one machine's choice and answers with the whole setting as it is now. One save at a time: each reads what the one before it wrote,
 *  so two in quick succession both stay. */
export function savePictureChoice(store: { get(key: string): Promise<string | null>; set(key: string, value: string): Promise<unknown> }, key: string, choice: PictureChoice | null): Promise<string> {
  const save = lastSave.then(async () => {
    const next = withPictureChoice(await store.get(MACHINE_PICTURES_KEY), key, choice)
    await store.set(MACHINE_PICTURES_KEY, next)
    return next
  })
  lastSave = save.catch(() => undefined)
  return save
}

function clampGpus(kind: MachineKind, gpus: unknown): number {
  return holdsGpus(kind) && typeof gpus === 'number' && Number.isInteger(gpus) ? Math.min(MAX_GPUS, Math.max(0, gpus)) : 0
}
