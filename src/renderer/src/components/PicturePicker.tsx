import { useRef, useState, type CSSProperties } from 'react'
import { MACHINE_KINDS, MACHINE_LABEL, MAX_GPUS, gpuWords, holdsGpus, type MachineKind, type MachineLook, type PictureChoice } from '@shared/machine-picture'
import { MachinePicture } from './MachinePicture'
import { useDialogFocus } from './useDialogFocus'

// "Change picture", for a device (Config → Devices) or a home machine (Config → Models). What is chosen is a picture and a number of GPUs,
// kept on this computer; Prometheus is not told, and nothing about the machine itself changes.

const backdrop: CSSProperties = { position: 'fixed', inset: 0, zIndex: 72, background: 'var(--c-scrim)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }
const modal: CSSProperties = {
  width: 'min(640px, 94vw)',
  maxHeight: 'calc(100vh - 32px)',
  overflowY: 'auto',
  background: 'var(--c-raise)',
  border: '1px solid var(--c-line)',
  borderRadius: 12,
  padding: 18,
  display: 'flex',
  flexDirection: 'column',
  gap: 14
}
const btn = (disabled: boolean): CSSProperties => ({
  fontSize: 13, padding: '8px 16px', borderRadius: 6, border: '1px solid var(--c-line)', background: 'var(--c-inset)',
  color: disabled ? 'var(--c-text-faint)' : 'var(--c-text)', cursor: disabled ? 'not-allowed' : 'pointer', font: 'inherit'
})

export function PicturePicker({ name, automatic, current, onChoose, onClose }: {
  name: string
  /** What Beacon shows when nothing is chosen. */
  automatic: MachineLook
  current: PictureChoice | undefined
  onChoose: (choice: PictureChoice | null) => Promise<void>
  onClose: () => void
}) {
  const [kind, setKind] = useState<MachineKind | null>(current?.picture ?? null)
  const [gpus, setGpus] = useState(current?.gpus ?? 0)
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  const sheet = useRef<HTMLDivElement>(null)
  // Not while saving: a save that ends later would close whichever dialog is open by then.
  const close = (): void => {
    if (!saving) onClose()
  }
  useDialogFocus(sheet, close)

  const save = (): void => {
    if (saving) return
    setSaving(true)
    setFailed(false)
    onChoose(kind ? { picture: kind, gpus } : null).then(onClose, () => {
      setFailed(true)
      setSaving(false)
    })
  }

  // Real radio buttons, so the arrow keys move between pictures; Tab stops once, on the chosen one (tabIndex, read by useDialogFocus).
  const tile = (value: MachineKind | null, drawing: MachineKind, label: string) => (
    <label key={value ?? 'automatic'} className="picture-tile" data-testid={`picture-${value ?? 'automatic'}`}>
      <input type="radio" name="machine-picture" className="sr-only" checked={kind === value} tabIndex={kind === value ? 0 : -1} onChange={() => setKind(value)} />
      <MachinePicture kind={drawing} width={66} />
      <span>{label}</span>
    </label>
  )

  return (
    <div style={backdrop} onClick={close}>
      <div ref={sheet} style={modal} onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={`Change the picture for ${name}`} data-untrusted data-testid="picture-picker">
        <h2 style={{ fontSize: 15, fontWeight: 600, color: 'var(--c-text)', margin: 0, overflowWrap: 'anywhere' }}>Picture for {name}</h2>
        <div className="picture-tiles" role="radiogroup" aria-label="Picture">
          {tile(null, automatic.kind, 'Automatic')}
          {MACHINE_KINDS.map((k) => tile(k, k, MACHINE_LABEL[k]))}
        </div>
        {kind && holdsGpus(kind) ? (
          <div className="picture-gpus" role="radiogroup" aria-label="GPUs in it">
            <span aria-hidden>GPUs in it</span>
            {Array.from({ length: MAX_GPUS + 1 }, (_, n) => (
              <label key={n} className="picture-gpu" data-testid={`gpus-${n}`}>
                <input type="radio" name="machine-gpus" className="sr-only" checked={gpus === n} tabIndex={gpus === n ? 0 : -1} onChange={() => setGpus(n)} />
                {n}
              </label>
            ))}
          </div>
        ) : null}
        <div style={{ fontSize: 12, color: 'var(--c-text-dim)', lineHeight: 1.45 }}>Only a picture: saved on this computer, and not sent to Prometheus.</div>
        {failed ? <div role="alert" style={{ fontSize: 12, color: 'var(--c-err-text)' }}>Beacon could not save that. Try again.</div> : null}
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
          <button type="button" style={btn(saving)} aria-disabled={saving} onClick={close}>Cancel</button>
          <button type="button" style={btn(saving)} aria-disabled={saving} onClick={save} data-testid="picture-save">{saving ? 'Saving…' : 'Save'}</button>
        </div>
      </div>
    </div>
  )
}

/** A machine's picture as the button that changes it. The drawing itself is not read out, so the button says what it is. */
export function PictureButton({ name, look, width, onClick }: { name: string; look: MachineLook; width: number; onClick: () => void }) {
  return (
    <button type="button" className="picture-button" onClick={onClick} aria-label={`Change the picture for ${name} (${look.label}${look.gpus > 0 ? `, ${gpuWords(look.gpus)}` : ''})`} title="Change picture" data-testid="picture-button">
      <MachinePicture kind={look.kind} width={width} />
    </button>
  )
}
