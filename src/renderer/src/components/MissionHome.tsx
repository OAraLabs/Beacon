import type { ApprovalDecision, ApprovalRequest } from '@shared/ipc'
import type { ViewId } from '@shared/views'
import type { ArmillaVoicePhase } from '@shared/armilla-model'
import { MissionControl } from './MissionControl'
import { FirstFlightCard } from './FirstFlightCard'
import { Armilla } from './Armilla'
import { MissionTopBar } from './MissionTopBar'

const LEGEND: { key: string; what: string }[] = [
  { key: 'CORE', what: 'click for Voice · rate = live heat' },
  { key: 'ORBITS', what: 'mini-armillas = live bots · click to open' },
  { key: 'DIAL', what: 'cadence loops + 24h circadian arc' },
  { key: 'FROZEN', what: 'sky brakes cleanly when link drops or paused' }
]

export function MissionHome({
  approvals,
  approvalCardOnly,
  onShowApproval,
  onResolveApproval,
  onNewChat,
  onOpenView,
  onOpenSession,
  onOpenBot,
  voicePhase,
  micLevel,
  onVoiceToggle
}: {
  approvals: ApprovalRequest[]
  /** Whether a request may be approved only from its full card (Prometheus marked it critical). */
  approvalCardOnly?: (requestId: string) => boolean
  /** Put focus on the approval cards, with this request's in view. */
  onShowApproval?: (requestId: string) => void
  onResolveApproval: (id: string, decision: ApprovalDecision) => void
  onNewChat: () => void
  onOpenView: (v: ViewId) => void
  onOpenSession?: (sessionId: string) => void
  onOpenBot?: (botId: string) => void
  voicePhase?: ArmillaVoicePhase
  micLevel?: number
  onVoiceToggle?: () => void
}) {
  return (
    <div className="mission-home" style={{ minHeight: 0, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
      <MissionTopBar />
      <div className="mission-body hud-grid">
        {/* LEFT — the armilla and how to read it */}
        <div className="mission-left">
          <Armilla
            pendingApprovals={approvals.length}
            voicePhase={voicePhase}
            micLevel={micLevel}
            onVoiceToggle={onVoiceToggle}
            onOpenApprovals={
              approvals.length > 0 && onShowApproval ? () => onShowApproval(approvals[0].requestId) : undefined
            }
            onOpenSession={onOpenSession}
            onOpenBot={onOpenBot}
            onOpenView={onOpenView}
          />
          <dl className="armilla-legend" aria-label="How to read the armilla">
            {LEGEND.map((l) => (
              <div key={l.key} className="armilla-legend-row">
                <dt>{l.key}</dt>
                <dd>{l.what}</dd>
              </div>
            ))}
          </dl>
        </div>
        {/* RIGHT — the HUD */}
        <div className="mission-right">
          {/* Onboarding Phase 2: dismissible first-flight checklist — additive; HUD untouched. */}
          <FirstFlightCard onOpenView={onOpenView} />
          <MissionControl approvals={approvals} approvalCardOnly={approvalCardOnly} onShowApproval={onShowApproval} onResolveApproval={onResolveApproval} onNewChat={onNewChat} onOpenView={onOpenView} />
        </div>
      </div>
    </div>
  )
}
