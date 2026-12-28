// Which drawing stands for the computer Beacon runs on. The model identifier (`hw.model`, "Mac16,10") is read here, on this computer, and
// goes no further than this function: the page gets the drawing's name, and nothing is written down, logged or sent to a Prometheus
// (smoke:machine-picture holds this file to that).
import { execFile } from 'node:child_process'
import { macModelKind, type MachineKind } from '@shared/machine-picture'

const readModel = (): Promise<string | null> =>
  new Promise((resolve) => {
    execFile('/usr/sbin/sysctl', ['-n', 'hw.model'], { timeout: 1500 }, (err, out) => resolve(err ? null : String(out)))
  })

/** null off a Mac, when the model cannot be read, and for a model Beacon has no drawing for. */
export async function thisComputerPicture(platform: string = process.platform, read: () => Promise<string | null> = readModel): Promise<MachineKind | null> {
  if (platform !== 'darwin') return null
  const model = await read()
  return model === null ? null : macModelKind(model)
}
