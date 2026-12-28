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

export interface MachinePictureChoice {
  kind: MachineKind
  /** What is known, in words: may say less than the drawing shows ("Mac" under a MacBook). */
  label: string
}

/** The picture for one enrolled device. `thisComputer` is the drawing for the Mac Beacon runs on, and counts only for the row that is
 *  this Beacon. */
export function devicePicture(d: { platform: string; is_self?: boolean }, thisComputer: MachineKind | null): MachinePictureChoice {
  if (d.is_self === true && thisComputer) return { kind: thisComputer, label: MACHINE_LABEL[thisComputer] }
  switch (d.platform) {
    case 'ios':
      return { kind: 'iphone', label: 'iPhone or iPad' }
    case 'macos':
      return { kind: 'macbook', label: 'Mac' }
    case 'acp':
      return { kind: 'box', label: 'Code editor' }
    default:
      return { kind: 'box', label: 'Other device' }
  }
}
