// Which card setup shows when a step doesn't work. The words are COPY's; the choice is here, not in a component, so a smoke with no
// window can check that every way a step fails gets the right one.
//
// No Node/Electron imports (same rule as the rest of src/shared).
import type { KeyCard, PastedKeyCompany } from './model-setup'
import { COPY } from './onboarding-strings'

export interface Card {
  title: string
  body: string
}

/** A3c-2: a pasted key that wasn't taken. */
export function pastedKeyCard(company: PastedKeyCompany, card: KeyCard): Card {
  const t = COPY.main.a3c2
  if (card === 'shape') return t.shape
  if (card === 'newer-key') return t.newer
  // Google hands out only the newer kind now, and setup turns those away: "make a new one" would lead to the next refusal.
  if (card === 'bad_key') return company === 'gemini' ? { title: t.bad.title, body: t.bad.bodyOlder } : t.bad
  return card === 'no_credit' ? t.noCredit : t.unreachable
}
