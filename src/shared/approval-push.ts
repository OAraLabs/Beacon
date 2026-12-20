/**
 * Approval push (feat/approval-push-ws) — the pure core of the WS approval path.
 *
 * WHY THIS EXISTS. Approvals reached Beacon only by a 3s REST poll; the agent
 * could sit blocked up to a full poll interval with no signal. The daemon now
 * pushes `approval_pending` / `approval_resolved` frames (PR #280). Beacon's
 * job: upsert/remove rows as frames arrive, and fire a native notification
 * WITH ACTION BUTTONS for the pending one (spec beacon-approvals-push-spec.md).
 *
 * THE POLL IS NOT REDUNDANT — do not remove it later. A WS-only client that
 * missed a frame would show a ghost approval forever: the request resolved
 * elsewhere (Telegram, another client, timeout) but nothing ever tells this
 * client. Poll reconciles state the client missed while not listening. Push
 * makes poll latency-free; poll makes push safe. Keep both.
 *
 * Everything here is pure and smoke-tested (approval-push-smoke). The Electron
 * Notification itself lives in main — it cannot be constructed headless.
 */

import type { ApprovalRequest, ExtensionClaim } from './ipc'
import { argumentsIncomplete, coerceArguments, type ApprovalArguments } from './approval-arguments'
import { coerceHome, isHomeToolName } from './home-approval'

/**
 * The daemon's snake_case pending shape — the SAME dict `serialize_pending()` serves over BOTH
 * transports (the `approval_pending` WS frame and GET /api/approvals).
 *
 * ONE MAPPER, BY WIRING — NOT BY ASSERTION. This comment used to claim drift was "impossible by
 * construction" while `rest.ts` mapped these same fields inline, a second time, with different
 * rules. The claim was false for as long as it stood: the two mappers disagreed about a missing
 * `tool_name`, a missing `description`, and a missing `request_id`. What makes it true now is that
 * `RestClient.listApprovals()` CALLS `rawToApproval` — nothing else. If a future poll path maps
 * this dict itself again, this sentence goes back to being a lie, so check the call site before
 * trusting it.
 *
 * Every field is `unknown` on purpose. A typed wire interface (`request_id: string`) is a claim
 * about a remote process that this one cannot enforce — that is exactly what let the REST path
 * emit `requestId: undefined` while its own interface swore the field was a string.
 */
export interface RawApprovalPush {
  request_id?: unknown
  tool_name?: unknown
  description?: unknown
  /** epoch SECONDS (`PendingAction.created_at = time.time()`); ×1000 → ms. */
  created_at?: unknown
  /**
   * epoch SECONDS, float — same unit and origin as created_at, so the same ×1000.
   *
   * Read off a real pending request rather than assumed (daemon fb73b28):
   *   "created_at": 1786913676.553194
   *   "expires_at": 1786915476.553194
   * delta exactly 1800.0. The daemon computes it as created_at + the window in force on THAT
   * queue instance, so Beacon must not reconstruct it from a timeout of its own — see expiresAt
   * in ipc.ts.
   */
  expires_at?: unknown
  /** dict[str, str] from prospective_extents() — verb → prose. OBJECT, not array; `{}` is valid. */
  extents?: unknown
  /** `true`: answer in the app, never from a notification (`answeredInApp`). Absent on an older daemon. */
  critical?: unknown
  /** `true` where a daemon says it cut the arguments itself. No daemon sends it yet; the card reads it when one does. */
  arguments_cut?: unknown
  /**
   * dict[str, str] | None from `redact_arguments()` — the arguments being approved, scrubbed and
   * truncated daemon-side. `null` (its only empty form) means nothing worth showing.
   *
   * This doc used to live on rest.ts's own RawApproval interface. There is one wire description
   * now, because there is one mapper.
   */
  arguments?: unknown
  /** Home Assistant calls only (docs/HA-UI-DATA-CONTRACT.md §3.1); coerceHome decides whether it is usable. */
  home?: unknown
  /** Prometheus's structured approval card (PendingAction.card): built by Prometheus from the call, naming the extension whose
   *  tool it is, with that extension's own preview nested under `extension_preview`, marked untrusted. See readCard. */
  card?: unknown
  /** A worker's request (Prometheus #720): the worker's task id, its conversation, once-only. */
  worker_task_id?: unknown
  /** A Bot run's request (WP-X.48): which bot asked, so NEEDS YOU labels it clearly. */
  bot_id?: unknown
  session_id?: unknown
  once_only?: unknown
  always_ask?: unknown
  unattended?: unknown
}

/**
 * snake→camel for BOTH transports: the WS frame path (main/index.ts) and the REST poll path
 * (connection/rest.ts) call this same function. A malformed field degrades to the honest empty
 * case, never a fabricated value (extents `{}`, expiresAt undefined → no countdown).
 *
 * RETURNING null IS A DROP, AND CALLERS MUST TREAT IT AS ONE. A request with no usable
 * `request_id` is not a row with a missing label — it is a row that can never be ANSWERED:
 * every resolve POSTs to /api/approvals/<id>/approve, so an absent id yields a 404 forever while
 * the 3s poll re-renders the card each time. It also inflates the OS dock badge with a number the
 * operator cannot clear, and collides in React's reconciler (the card is keyed by requestId).
 * Dropping it is the lesser harm — but a silent drop is its own hazard, so the poll path LOGS
 * what it dropped rather than merely filtering it away.
 */
export function rawToApproval(raw: RawApprovalPush): ApprovalRequest | null {
  if (typeof raw.request_id !== 'string' || raw.request_id.length === 0) return null
  const card = readCard(raw.card)
  const home = card ? card.home : coerceHome(raw.home)
  return {
    requestId: raw.request_id,
    toolName: typeof raw.tool_name === 'string' ? raw.tool_name : 'tool',
    description: typeof raw.description === 'string' ? raw.description : '',
    createdAt: typeof raw.created_at === 'number' && Number.isFinite(raw.created_at)
      ? raw.created_at * 1000
      : 0,
    extents: raw.extents && typeof raw.extents === 'object' && !Array.isArray(raw.extents)
      ? (raw.extents as Record<string, string>)
      : {},
    expiresAt: typeof raw.expires_at === 'number' && Number.isFinite(raw.expires_at)
      ? raw.expires_at * 1000
      : undefined,
    // THE PUSH PATH IS THE ONE THAT MATTERS HERE. A frame arrives ahead of the poll, so this is
    // the version of the card the operator sees FIRST and may answer before any poll replaces it.
    // An `arguments` carried on the REST mapper alone would render a card whose decisive value
    // appears seconds late — and `A` is a one-key approve.
    arguments: coerceArguments(raw.arguments),
    // Only a plain true is a claim; anything else is the same as not saying.
    argumentsCut: raw.arguments_cut === true ? true : undefined,
    // Undefined unless present and well-formed: an ordinary request stays byte-identical.
    workerTaskId: typeof raw.worker_task_id === 'string' && raw.worker_task_id ? raw.worker_task_id : undefined,
    sessionId: typeof raw.session_id === 'string' && raw.session_id ? raw.session_id : undefined,
    onceOnly: raw.once_only === true ? true : undefined,
    // Exactly what the daemon said, or nothing: `true`, `false`, or undefined for a daemon that does
    // not say (and for a value that is neither). What that means is `answeredInApp`'s to decide.
    critical: raw.critical === true ? true : raw.critical === false ? false : undefined,
    // Present only when usable, so every other request stays byte-identical.
    ...(typeof raw.bot_id === 'string' && raw.bot_id.trim() ? { botId: raw.bot_id.trim() } : {}),
    ...(raw.always_ask === true ? { alwaysAsk: true } : {}),
    ...(raw.unattended === true ? { unattended: true } : {}),
    ...(home ? { home } : {}),
    ...(card ? { extensionClaim: card.claim } : {})
  }
}

/**
 * Prometheus's approval card (Prometheus feat/extension-primitives): `{built_by: "prometheus", tool, targets, extension,
 * extension_preview?: {untrusted, label, preview}, preview_matches_call?}`. Prometheus builds it from the call itself and names the
 * extension; only `extension_preview.preview` is the extension's own word. So:
 *   - a card not built by Prometheus, or naming no extension, is ignored (the request gets the generic card);
 *   - Home details come from the preview ONLY when Prometheus says it describes the very targets the call names
 *     (`preview_matches_call: true`), and are still shown as the extension's claim, with Prometheus's label;
 *   - otherwise there are no Home details, and the generic card shows the call's own arguments (and says the preview differed).
 * Whether `extension` is the Home one is showHomeCard's to decide, against the name GET /api/extensions gave. A card wins over the
 * older `home` field: when Prometheus sends a card, it is the one that says which extension the call belongs to.
 */
function readCard(raw: unknown): { home: ReturnType<typeof coerceHome>; claim: ExtensionClaim } | undefined {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return undefined
  const c = raw as Record<string, unknown>
  if (c.built_by !== 'prometheus' || typeof c.extension !== 'string' || c.extension.length === 0) return undefined
  const hasTargetsField = c.targets !== undefined
  let invalidTargets = hasTargetsField && !Array.isArray(c.targets)
  const parsedTargets: string[] = []
  if (Array.isArray(c.targets)) {
    const seenTargets = new Set<string>()
    for (let i = 0; i < c.targets.length; i++) {
      const t = c.targets[i]
      if (typeof t !== 'string' || t.trim().length === 0) {
        invalidTargets = true
        break
      }
      const key = t.trim()
      if (seenTargets.has(key)) {
        invalidTargets = true
        break
      }
      seenTargets.add(key)
      parsedTargets.push(t)
    }
  }
  const targets = !invalidTargets && parsedTargets.length > 0 ? parsedTargets : undefined
  const ep = typeof c.extension_preview === 'object' && c.extension_preview !== null && !Array.isArray(c.extension_preview)
    ? (c.extension_preview as Record<string, unknown>)
    : null
  const hasPreview = ep !== null
  const matchesCall = hasPreview ? c.preview_matches_call === true : null
  const label = ep && typeof ep.label === 'string' && ep.label ? ep.label : `From the ${c.extension} extension, not checked by Prometheus`
  const coerced = matchesCall === true && ep && !invalidTargets ? coerceHome(ep.preview) : undefined
  // Refuse the preview if targets are malformed or the call's target count disagrees with the preview devices.
  const home =
    coerced && (!hasTargetsField || coerced.devices.length === parsedTargets.length)
      ? coerced
      : undefined
  return { home, claim: { extension: c.extension, label, matchesCall, ...(targets ? { targets } : {}) } }
}

/**
 * The name a daemon lists in the `subscribed` reply's `server_capabilities` when EVERY approval
 * request it serializes says `critical`: whether it must be answered in the app, never from a
 * notification. The daemon decides which requests those are; Beacon never classifies one itself.
 */
export const APPROVAL_CRITICAL_CAPABILITY = 'approval_critical'

/** Whether a `subscribed` reply's payload lists that capability. Anything malformed is "no". */
export function advertisesApprovalCritical(subscribedPayload: unknown): boolean {
  if (!subscribedPayload || typeof subscribedPayload !== 'object') return false
  const caps = (subscribedPayload as { server_capabilities?: unknown }).server_capabilities
  return Array.isArray(caps) && caps.includes(APPROVAL_CRITICAL_CAPABILITY)
}

/**
 * Whether a request's notification must offer no answer, so it is answered in Beacon.
 *
 * - `critical: true` always is. Only a daemon that knows the flag ever sends it.
 * - A request that does not say (or says something that is neither true nor false) is one only
 *   when the daemon ADVERTISES the flag: such a daemon promised a value on every request, so a
 *   missing one is something gone wrong, and the daemon's own rule is that doubt is critical.
 * - From a daemon that does not advertise it, a request that does not say is an ordinary one,
 *   exactly as before the flag existed: an older Prometheus behaves as it always did.
 * - Before a daemon has said either way, a request that does not say is treated as critical.
 */
export function answeredInApp(critical: boolean | undefined, advertised: boolean | undefined): boolean {
  if (critical === true) return true
  if (critical === false) return false
  // The request does not say. `advertised` undefined: this Prometheus has not yet said what it does
  // (the first moments of a connection, before its `subscribed` reply). Until it has, doubt is
  // critical; the connection settles it within seconds either way (ConnectionManager).
  return advertised !== false
}

/**
 * Whether a pending request may be approved ONLY from its full card: not from a short row on
 * Mission or Today, not inline in the desktop-prompt pane, not with the `A` key. The same rule as
 * the notification's (`answeredInApp`), asked by request id for the surfaces that hold only an id.
 * An id that is not in the list is judged like a request that does not say: card-only when this
 * Prometheus advertises the flag, ordinary when it does not.
 */
export function isCardOnly(requestId: string, approvals: readonly ApprovalRequest[], advertised: boolean | undefined): boolean {
  const a = approvals.find((x) => x.requestId === requestId)
  return answeredInApp(a?.critical, advertised)
}

/**
 * Whether a SHORT row (Mission, Today, the desktop-prompt pane) must lead to the full card instead of approving: the request is card-only
 * (above), or the person would not be seeing the whole call (the daemon said it cut the arguments, or its own markers say a value was cut,
 * masked or left out). The card says plainly what; a row shows a tool name. The card itself is not
 * told it is critical for this: it shows its own notice.
 */
export function isRowCardOnly(requestId: string, approvals: readonly ApprovalRequest[], advertised: boolean | undefined): boolean {
  const a = approvals.find((x) => x.requestId === requestId)
  return answeredInApp(a?.critical, advertised) || (a !== undefined && argumentsIncomplete(a.arguments, a.argumentsCut))
}

/** The resolved frame's payload: request_id + resolution (approved|denied|expired). */
export interface ApprovalResolvedPayload {
  request_id?: unknown
  resolution?: unknown
}

/**
 * Decision-grade notification body. The button is a side-effectful control with
 * NO confirmation step, so the body must show the TARGET of what runs — a
 * `bash` approval truncated to its tool name is an informed-look mis-tap
 * waiting to happen. Full description up to BUDGET chars, cut on a word
 * boundary + "…" only past the budget.
 */
export const BODY_BUDGET = 200

/**
 * A CUT NEVER HAPPENS SILENTLY. This used to end at a bare "…", which states that
 * something was removed but not how much — so a body stopping mid-clause looked the
 * same whether it hid three words or three paragraphs. The daemon settled this rule
 * for argument values ("… (+391 more chars)") and it holds harder here, where the
 * notification may carry a button. Same vocabulary, because it is the same rule.
 *
 * The marker is sized against `full.length`, an upper bound on the hidden count, so
 * the result is ALWAYS within budget without iterating to a fixpoint: `hidden` can
 * never have more digits than the length it is subtracted from.
 */
export function decisionGradeBody(toolName: string, description: string, budget = BODY_BUDGET): string {
  const full = `${toolName}: ${description}`.trim()
  if (full.length <= budget) return full
  const room = Math.max(0, budget - `… (+${full.length} more chars)`.length)
  // Cut on a word boundary so the ellipsis never splits a token mid-word.
  let cut = full.slice(0, room)
  const lastSpace = cut.lastIndexOf(' ')
  if (lastSpace > room * 0.6) cut = cut.slice(0, lastSpace)
  cut = cut.trimEnd()
  return `${cut}… (+${full.length - cut.length} more chars)`
}

/**
 * ── THE NOTIFICATION CANNOT CARRY AN ARGUMENT, SO IT MUST NOT CARRY A BUTTON ──
 *
 * On darwin the notification renders an "Approve" button whose handler resolves the
 * request IMMEDIATELY — no confirmation step, no second surface. `decisionGradeBody`
 * above states the condition that makes such a control defensible: the body must show
 * the TARGET of what runs. For a payload-bearing request it provably cannot. The body
 * is 200 characters, a `computer_type_text` description fills them on its own, and the
 * text that would be typed is not in the description at all.
 *
 * Measured on the captured Prometheus bf4e1fe request, the old body read:
 *
 *   computer_type_text: computer_type_text acts on the desktop: Prometheus may type
 *   text in firefox, in the background (without raising the window) — no lasting
 *   grant is offered: the value of text cannot…
 *
 * It truncated at exactly the clause that mattered and never reached "transfer 500 to
 * account 9". One tap approved a keystroke nobody had read.
 *
 * WHY NOT FIT THE ARGUMENTS IN. Because something would have to be dropped, and
 * choosing WHICH argument survives a 200-character budget is Beacon deciding which
 * argument matters — the one thing @shared/approval-arguments forbids it to do, since
 * only the daemon knows which parameter carries the payload (`ComputerExtent.
 * payload_params`, which is not on the wire). A body showing `text: "transfer 500 to
 * acc…"` next to a live Approve button is WORSE than one showing nothing: it reads as
 * complete, and it invites the tap it should have prevented.
 *
 * So the buttons come off instead, and the notification does what it already does on
 * every non-darwin platform — click, focus the window, decide on the card where the
 * arguments render in full above the buttons. That is not a new fallback; it is the
 * existing one, which this file already describes as the premise degrading rather
 * than breaking.
 *
 * THE PREDICATE IS "CARRIES ARGUMENTS", NOT "IS A DESKTOP ACTION". Beacon holds no
 * tool list and classifies nothing: it reads the field the daemon sent. If the daemon
 * thought an argument worth showing (it drops opaque plumbing before serializing),
 * then it is worth showing, and a body that cannot show it has no business offering a
 * one-tap answer.
 *
 * ONE CALL DECIDES BOTH. Body and buttons come back together so the two can never
 * disagree — a body that omits the arguments while the buttons stay live is precisely
 * the defect, and it is unreachable if nothing computes them separately.
 */
export interface NotificationPlan {
  /** The notification body, already within BODY_BUDGET. */
  body: string
  /** Whether the darwin action buttons may be offered. */
  offersActions: boolean
}

/** Stated, not implied: the operator is told the arguments exist and were left out. */
function omissionNote(count: number): string {
  return ` — ${count} argument${count === 1 ? '' : 's'} not shown; approve in Beacon`
}

/** Said in a notification that offers no answer because the daemon wants this one answered in the app. */
const IN_APP_NOTE = ' — answer it in Beacon'

/** Said when the daemon reports it cut the arguments and none came with the request to count. */
const CUT_NOTE = ' — part of this was cut; approve in Beacon'

export function notificationPlan(
  toolName: string,
  description: string,
  args?: ApprovalArguments,
  /** `answeredInApp(...)` for this request: no buttons, whatever else is true of it. */
  inAppOnly = false,
  /** The daemon said it cut the arguments (`arguments_cut`): there is something the notification cannot show, so no buttons. */
  argumentsCut = false
): NotificationPlan {
  // The daemon marked this request critical: it is answered in Beacon, where all of it can be
  // read. Checked FIRST, so no later branch can hand the buttons back.
  if (inAppOnly) {
    return { body: `${decisionGradeBody(toolName, description, Math.max(0, BODY_BUDGET - IN_APP_NOTE.length))}${IN_APP_NOTE}`, offersActions: false }
  }
  // A Home control call is answered on its card, never from a notification: the card shows the tier and each device's change, says a
  // Critical call can only be denied, and offers a lasting option only when the daemon does. A one-tap Approve shows none of that.
  if (isHomeToolName(toolName)) {
    return { body: `${decisionGradeBody(toolName, description, Math.max(0, BODY_BUDGET - IN_APP_NOTE.length))}${IN_APP_NOTE}`, offersActions: false }
  }
  const count = args ? Object.keys(args).length : 0
  if (count === 0 && !argumentsCut) return { body: decisionGradeBody(toolName, description), offersActions: true }
  // The note is RESERVED out of the budget, never appended past it — a body that
  // overran would be cut by the OS, and the first thing lost would be the sentence
  // explaining why there is nothing to tap.
  const note = count === 0 ? CUT_NOTE : omissionNote(count)
  return {
    body: `${decisionGradeBody(toolName, description, Math.max(0, BODY_BUDGET - note.length))}${note}`,
    offersActions: false
  }
}

/**
 * Reducer: apply one push frame to the pending list. Pending UPSERTS by
 * requestId (a poll and its frame WILL race — upsert is idempotent); resolved
 * REMOVES whatever the resolution. Pure — returns the next list.
 */
export function applyApprovalFrame(
  list: ApprovalRequest[],
  frame: { type: string; payload: Record<string, unknown> }
): ApprovalRequest[] {
  if (frame.type !== 'approval_pending' && frame.type !== 'approval_resolved') return list
  if (frame.type === 'approval_pending') {
    const a = rawToApproval(frame.payload as RawApprovalPush)
    if (!a) return list
    return [a, ...list.filter((x) => x.requestId !== a.requestId)]
  }
  const rid = (frame.payload as ApprovalResolvedPayload).request_id
  if (typeof rid !== 'string') return list
  return list.filter((x) => x.requestId !== rid)
}

/**
 * Which link an approval notification's Approve/Deny goes out on (docs/MULTI-PROMETHEUS.md §1, bug 3): `raisedBy` is the
 * connection whose Prometheus asked, `current` the one that is live when the button is pressed.
 *
 * The one that asked, and only while it is still the live one. Once Beacon has brought up another link (another Prometheus, or
 * the same one re-joined), the button sends nothing: the decision is not carried to a Prometheus that never asked, and the old
 * link's key is not used after Beacon let it go. The request is still waiting on that Prometheus, in the app, when it is back.
 */
export function approvalActionTarget<T>(raisedBy: T, current: T | null): T | null {
  return current !== null && current === raisedBy ? current : null
}
