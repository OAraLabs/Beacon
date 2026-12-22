import { Fragment } from 'react'
import { NAV_VIEWS, subNavBreaksAfter, subNavForView, type ViewId } from '@shared/views'
import { navTreeFor } from '@shared/ui-mode'
import type { PromotedEmbedWorkspace } from '@shared/integrations'
import { useUiMode } from '../ui-mode-store'

// Second-level navigation (design handoff 2026-09-03, R2): lives at the top of the surface it
// belongs to, as ONE horizontally scrollable row of pills with counts, under the page title and
// over a 1px rule — never as an expanded tree in the rail. Counts are shown only where the owner
// passed one (a count is meaningless for Live or Status, so those pills carry none). The active
// pill is the region's one accent (R6): sang-soft fill, sang text; the rest are a faint brass fill
// with ink2 text. Renders nothing for a surface with no second level.

const LABEL = Object.fromEntries(NAV_VIEWS.map((v) => [v.id, v.label])) as Record<ViewId, string>

const SUBNAV_HINT: Partial<Record<ViewId, string>> = {
  files: 'Browse files in the daemon workspace',
  artifacts: 'Interactive offline mini-apps, reports, and files Prometheus created',
  board: 'Shared kanban you and Prometheus work together — dispatch stories to chat',
  documents: 'Editable markdown notes, plans, and specs on disk',
  wiki: 'Compiled agent knowledge base and durable memory',
  checkpoints: 'Inspect per-turn file diffs and restore any change with one click',
  skills: 'Show Prometheus a workflow once — turn recordings into reusable skills',
  integrations: 'Connected services, voice health, and MCP connectors'
}

export function SubNav({
  view,
  onSelect,
  counts,
  embeddedWorkspaces,
  activeEmbedId,
  onSelectEmbed
}: {
  view: ViewId
  onSelect: (v: ViewId) => void
  /** Per-view counts, where a count means something. Absent → the pill shows its label alone. */
  counts?: Partial<Record<ViewId, number | string>>
  /** Connected, healthy extensions that advertise an embedded workspace (promoted in Workspace). */
  embeddedWorkspaces?: readonly PromotedEmbedWorkspace[]
  /** Active promoted extension id when viewing its full-bleed workspace directly. */
  activeEmbedId?: string | null
  onSelectEmbed?: (id: string) => void
}) {
  // The pills are the mode's (@shared/ui-mode): everyday mode's Workspace has four, not eight.
  const group = subNavForView(view, navTreeFor(useUiMode()))
  if (!group) return null
  const showEmbeds =
    group.id === 'grp:workspace' &&
    group.children.includes('integrations') &&
    Boolean(embeddedWorkspaces && embeddedWorkspaces.length > 0 && onSelectEmbed)
  const activeEmbed = showEmbeds && activeEmbedId ? embeddedWorkspaces?.find((w) => w.id === activeEmbedId) ?? null : null
  const hint = activeEmbed ? activeEmbed.viewTitle : SUBNAV_HINT[view]
  const breaksAfter = subNavBreaksAfter(group.id, group.children)
  return (
    <header className="subnav" data-testid="subnav">
      <div className="subnav-top">
        <h1 className="subnav-title">{group.label}</h1>
        {hint ? <span className="subnav-hint">{hint}</span> : null}
      </div>
      <nav className="subnav-pills" aria-label={`${group.label} sections`}>
        {group.children.map((id) => {
          const active = id === view && !activeEmbedId
          const n = counts?.[id]
          return (
            <Fragment key={id}>
              <button
                className={`pill${active ? ' is-active' : ''}`}
                onClick={() => onSelect(id)}
                aria-current={active ? 'page' : undefined}
              >
                {LABEL[id]}
                {n !== undefined && n !== '' ? <span className="pill-n">{n}</span> : null}
              </button>
              {breaksAfter.has(id) ? <span className="subnav-sep" aria-hidden="true" data-testid={`subnav-sep-${id}`} /> : null}
            </Fragment>
          )
        })}
        {showEmbeds ? (
          <>
            <span className="subnav-sep" aria-hidden="true" />
            {embeddedWorkspaces!.map((w) => {
              const active = activeEmbedId === w.id
              return (
                <button
                  key={`embed:${w.id}`}
                  className={`pill${active ? ' is-active' : ''}`}
                  onClick={() => onSelectEmbed!(w.id)}
                  aria-current={active ? 'page' : undefined}
                  data-testid={`subnav-embed-${w.id}`}
                  title={w.viewTitle}
                >
                  {w.name}
                  <span
                    className="pill-dot"
                    style={{ background: w.healthState === 'ok' ? 'var(--online)' : 'var(--c-warn)' }}
                    aria-hidden="true"
                  />
                </button>
              )
            })}
          </>
        ) : null}
      </nav>
    </header>
  )
}
