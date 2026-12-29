import { isNewerGoogleKey, keyStepFrom, pastedKeyLooksRight, type CloudChoice, type KeyStep, type LocalDetectedOption, type ModelSetupView } from '@shared/model-setup'
import type { ModelSetup } from './model-setup'

/** The AI picked in setup, from the step that accepts it to the finish (A5). It is held here, in main: the page gets only "on" or a card,
 *  never the key back. Apart from the IPC (model-setup-ipc.ts), so smoke:model-setup runs it. */
export class SetupChoice {
  private held: { kind: 'cloud'; choice: CloudChoice; key: string } | { kind: 'local'; local: LocalDetectedOption } | null = null
  private detected: LocalDetectedOption[] = []
  /** Counts the picks. A check can take half a minute, and the person may have gone back and picked something else by then. */
  private picks = 0

  constructor(private readonly o: { setup: Pick<ModelSetup, 'check' | 'detectLocal' | 'finish' | 'finishLocal' | 'resumeTrade'>; tradeOwed: () => boolean }) {}

  /** A key: checked, and held when it is good. The last one picked is the one that counts: one that is refused leaves nothing held, and an
   *  answer that comes after another pick, or after the person left the step, changes nothing. */
  async key(choice: CloudChoice, key: string): Promise<KeyStep> {
    const mine = ++this.picks
    const step = keyStepFrom(await this.o.setup.check(choice, key))
    if (mine !== this.picks) return { ok: false, card: 'not-finished', details: 'the step was left before the answer came' }
    this.held = step.ok ? { kind: 'cloud', choice, key } : null
    return step
  }

  /** A pasted key, from the page. One of the wrong shape, or of a kind that can't be used, goes nowhere. */
  async pasted(company: unknown, key: unknown): Promise<KeyStep> {
    if (company !== 'anthropic' && company !== 'openai' && company !== 'gemini') return { ok: false, card: 'shape', details: 'not a company Beacon knows' }
    if (typeof key === 'string' && isNewerGoogleKey(company, key)) return { ok: false, card: 'newer-key', details: 'a newer Google key (AQ.), not sent anywhere' }
    if (typeof key !== 'string' || !pastedKeyLooksRight(company, key)) return { ok: false, card: 'shape', details: 'not shaped like a key' }
    return this.key(company, key.trim())
  }

  /** The person left the step (Back, or on to the finish): an answer still to come is not waited for. */
  leave(): void {
    this.picks++
  }

  async detect(): Promise<LocalDetectedOption[]> {
    this.detected = await this.o.setup.detectLocal()
    return this.detected
  }

  /** An AI app on this Mac: only one that `detect` found. */
  local(raw: unknown): boolean {
    if (typeof raw !== 'object' || raw === null) return false
    const { provider, baseUrl, model } = raw as Record<string, unknown>
    const match = this.detected.find((opt) => opt.provider === provider && opt.baseUrl === baseUrl && opt.model === model)
    if (!match) return false
    this.picks++
    this.held = { kind: 'local', local: match }
    return true
  }

  async finish(): Promise<ModelSetupView> {
    const held = this.held
    // No choice in hand: a relaunch part-way through the owner trade (A5 reopened at launch). The trade is all that is left.
    if (!held) return this.o.tradeOwed() ? this.o.setup.resumeTrade() : { phase: 'failed', step: 'check', failure: { kind: 'not-started', details: 'no checked key to set up with' } }
    const v = held.kind === 'local' ? await this.o.setup.finishLocal(held.local) : await this.o.setup.finish(held.choice, held.key)
    // Done: the key (or local config) is Prometheus's now, and Beacon keeps no copy.
    if (v.phase === 'done') this.held = null
    return v
  }
}
