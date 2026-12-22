import type { CSSProperties } from 'react'
import { RAIL_MAX, groupDestination, railEntryActive, type NavEntry, type NavGroupId, type ViewId } from '@shared/views'
import { homeLabel, navTreeFor } from '@shared/ui-mode'
import { useUiMode } from '../ui-mode-store'
import { ConnectionIndicator } from './ConnectionIndicator'
import { Icon, type IconName } from './Icon'

// The navigation rail (design handoff 2026-09-03, R1): WHERE YOU ARE. Six entries or fewer, each a
// destination — Mission · Chats · Coding · Workspace · Activity · Config — and it never expands. A
// surface's second-level views are a pill row at the top of the surface (SubNav.tsx, R2), not a
// tree in here. The dock's panes (inspector, browser, terminal) are NOT here either (R3): a
// trigger at the far-left edge that opens a pane at the far-right edge was the defect the thread
// header's dock group replaces. The foot keeps the health dot, visible from every view; the
// context meter moved to the sessions panel's footer (screen 3), beside the conversation it
// describes.

const ENTRY_ICON: Record<string, IconName> = {
  // A RETICLE, not a bolt: the bolt is the autonomy chip's glyph, and one symbol used for two
  // unrelated things made the header's `full · auto` read as if it belonged to Mission.
  mission: 'reticle',
  bots: 'bot',
  config: 'config',
  'grp:conversations': 'chat',
  'grp:coding': 'code',
  'grp:workspace': 'files',
  'grp:activity': 'activity'
}

function entryKey(entry: NavEntry): string {
  return entry.kind === 'view' ? entry.id : entry.group.id
}
function entryLabel(entry: NavEntry, labels: Record<ViewId, string>): string {
  return entry.kind === 'view' ? labels[entry.id] : entry.group.label
}

const rail: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 2,
  width: 60,
  padding: '10px 4px',
  background: 'var(--rail)',
  borderRight: '1px solid var(--line2)',
  flexShrink: 0
}

// Rail labels use mono at 9px so tiny vertical destinations stay razor-sharp on dark and light plates.
function rowStyle(active: boolean, foot = false): CSSProperties {
  return {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    height: 44,
    padding: '0 2px',
    borderRadius: 8,
    border: 'none',
    background: active ? 'var(--rail-active-bg)' : 'transparent',
    boxShadow: active ? 'var(--rail-active-shadow)' : undefined,
    color: active ? 'var(--c-arc)' : 'var(--ink3)',
    cursor: 'pointer',
    font: 'inherit',
    fontFamily: 'var(--font-mono)',
    fontSize: 9,
    letterSpacing: '0.02em',
    marginTop: foot ? 'auto' : undefined,
    transition: 'background var(--t-fast) var(--ease)'
  }
}

export function NavRail({
  view,
  onSelect,
  lastInGroup
}: {
  view: ViewId
  onSelect: (v: ViewId) => void
  /** Optional in-session remembered sub-view per rail group (e.g. last visited Workspace tab). */
  lastInGroup?: Partial<Record<NavGroupId, ViewId>>
}) {
  // Labels come from NAV_VIEWS via the tree's own view entries; groups carry their own label.
  // The rail is the mode's tree (@shared/ui-mode): everything, or the everyday views, where the
  // home is called Today.
  const mode = useUiMode()
  const tree = navTreeFor(mode)
  const labels = { mission: homeLabel(mode), bots: 'Bots', config: 'Config' } as Record<ViewId, string>
  // R1 is a contract, not a hope: anything past RAIL_MAX is a bug, so it truncates visibly.
  const entries = tree.length > RAIL_MAX ? tree.slice(0, RAIL_MAX) : tree
  return (
    <nav className="rail-scroll" style={rail} aria-label="Views" data-rail-entries={tree.length} data-ui-mode={mode}>
      {entries.map((entry) => {
        const active = railEntryActive(entry, view)
        const label = entryLabel(entry, labels)
        // Config is PINNED TO THE FOOT, not the sixth item in the run: it is a utility, not a peer
        // destination, and sitting flush against Activity it read as one more place to go. The
        // `margin-top: auto` is what separates it; the hairline below it is what separates the
        // machine identity from navigation entirely.
        const foot = entryKey(entry) === 'config'
        return (
          <button
            key={entryKey(entry)}
            style={rowStyle(active, foot)}
            // A group's entry lands on its remembered in-session sub-view (or children[0] on a
            // fresh session); when you are already inside the group, the click is a no-op.
            onClick={() => {
              if (!active) onSelect(groupDestination(entry, lastInGroup))
            }}
            title={label}
            aria-current={active ? 'page' : undefined}
          >
            <Icon name={ENTRY_ICON[entryKey(entry)]} size={17} strokeWidth={1.4} />
            <span>{label}</span>
          </button>
        )
      })}
      {/* Below Config: the 34px hairline and then the host chip — both rendered by
          ConnectionIndicator, which owns that pair. The RULE is what says the chip is machine
          identity rather than a seventh nav item. Config's own `margin-top: auto` is what pushes
          the whole foot down, so this no longer needs a spacer of its own. */}
      <ConnectionIndicator />
    </nav>
  )
}
