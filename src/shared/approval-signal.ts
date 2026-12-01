// The AMBIENT sign that the agent is waiting on you: the tray glyph's attention dot, and on Windows a
// taskbar overlay. Not a notification: it never interrupts, it is simply there while an approval is.
//
// WHY IT TAKES NO PREFERENCES. Notification preferences decide who may INTERRUPT you; "Mute
// everything" and the Approvals switch are one click each. A pending approval means the agent is
// STOPPED on a ~300 s clock, and on Windows/Linux (no dock badge, a tray icon that never changed)
// muting left nothing at all to show it. So the indicator is a function of the pending count alone:
// muting stops interruptions, never the indicator (beacon-desktop PR 181 review). The signature is the guarantee —
// there is no parameter through which a preference could reach it.

import { badgeCount } from './badge'

export interface AmbientApprovalSignal {
  /** Wear the tray's attention glyph. */
  attention: boolean
  /** The Windows taskbar overlay's accessible description, or null for no overlay. */
  overlayDescription: string | null
}

export function ambientApprovalSignal(pendingApprovals: number): AmbientApprovalSignal {
  // The badge's clamp, so a NaN or negative count from the renderer shows nothing, as it does there.
  const n = badgeCount(pendingApprovals).count
  if (n === 0) return { attention: false, overlayDescription: null }
  return { attention: true, overlayDescription: n === 1 ? '1 approval waiting' : `${n} approvals waiting` }
}
