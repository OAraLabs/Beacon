// One more session-list refresh after each finished turn, to pick up the title the daemon writes then.
//
// WHY. Titles are made daemon-side after a turn ends (a model call, seconds later), so the refresh a
// `done` schedules at once can land before the title exists. MainView refreshes once more ~12 s
// after `done`. ONE shared timer missed titles: a second session finishing while it was armed was
// ignored, and if its title came later than the first one's, nothing picked it up. So it is a timer
// PER SESSION: each `done` re-arms its own session's timer, and every session gets its pass.
//
// Pure (the clock is injected) so title-refresh-smoke drives it with a fake clock.

export interface TitleRefreshClock {
  setTimeout: (cb: () => void, ms: number) => unknown
  clearTimeout: (handle: unknown) => void
}

export const TITLE_REFRESH_MS = 12_000

export class TitleRefreshTimers {
  private readonly timers = new Map<string, unknown>()

  constructor(
    private readonly clock: TitleRefreshClock,
    private readonly fire: (sessionId: string) => void,
    private readonly delayMs: number = TITLE_REFRESH_MS
  ) {}

  /** A turn in `sessionId` finished: refresh `delayMs` from now (a later `done` there re-arms it). */
  arm(sessionId: string): void {
    const prev = this.timers.get(sessionId)
    if (prev !== undefined) this.clock.clearTimeout(prev)
    this.timers.set(
      sessionId,
      this.clock.setTimeout(() => {
        this.timers.delete(sessionId)
        this.fire(sessionId)
      }, this.delayMs)
    )
  }

  /** How many sessions are waiting for their pass. */
  get pending(): number {
    return this.timers.size
  }

  dispose(): void {
    for (const h of this.timers.values()) this.clock.clearTimeout(h)
    this.timers.clear()
  }
}
