import { IPC } from '@shared/ipc'
import type { KeyStep, LocalDetectedOption, ModelSetupView } from '@shared/model-setup'
import type { ModelSetup } from './model-setup'
import type { OpenRouterSignIn } from './openrouter'
import { SetupChoice } from './setup-choice'
import { handleFromShell } from './shell-windows'

// O9 IPC (docs/ONBOARDING-v0.4.0-O9.md): the OpenRouter sign-in and its key check, a pasted key and its check, local detection,
// and the finish. What a step accepts is held in main (SetupChoice) for the finish; the page gets only "on" or a card. A pasted key is
// sent once and never returned; the setup credential never leaves main.
export function registerModelSetupHandlers(o: { setup: ModelSetup; newSignIn: () => Promise<OpenRouterSignIn>; tradeOwed: () => boolean }): void {
  let signIn: OpenRouterSignIn | null = null
  const choice = new SetupChoice(o)
  handleFromShell(IPC.MODEL_SIGNIN, async (): Promise<KeyStep> => {
    signIn?.cancel()
    const mine = await o.newSignIn()
    signIn = mine
    const r = await mine.start()
    if (signIn === mine) signIn = null
    switch (r.kind) {
      case 'key':
        return choice.key('openrouter', r.key)
      case 'declined':
        return { ok: false, card: 'declined', details: 'OpenRouter called back without a code (the person did not authorize)' }
      case 'unreachable':
        return { ok: false, card: 'unreachable', details: `sign-in: ${r.detail}` }
      case 'failed':
        return { ok: false, card: 'not-finished', details: `sign-in: ${r.detail}` }
      case 'timed-out':
        return { ok: false, card: 'not-finished', details: 'sign-in: no answer from the browser within 30 minutes' }
      case 'canceled':
        return { ok: false, card: 'not-finished', details: 'sign-in: stopped' }
    }
  })
  // The page left the step that signs in, or the one that takes a pasted key.
  handleFromShell(IPC.MODEL_SIGNIN_CANCEL, async (): Promise<void> => {
    choice.leave()
    signIn?.cancel()
    signIn = null
  })
  handleFromShell(IPC.MODEL_CHECK_KEY, async (_e, company: unknown, key: unknown): Promise<KeyStep> => choice.pasted(company, key))
  handleFromShell(IPC.MODEL_DETECT_LOCAL, async (): Promise<{ options: LocalDetectedOption[] }> => ({ options: await choice.detect() }))
  handleFromShell(IPC.MODEL_SELECT_LOCAL, async (_e, raw: unknown): Promise<{ ok: boolean }> => ({ ok: choice.local(raw) }))
  handleFromShell(IPC.MODEL_FINISH, async (): Promise<ModelSetupView> => choice.finish())
}
