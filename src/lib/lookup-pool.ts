// One limiter for every look-up the dashboard makes against Practice
// Better. Practice Better allows 5 requests a second for everything the
// clinic does (the kiosk's check-ins and the rooms board's schedule share
// it), so look-ups are paced here, in one place, and a page that needs
// several kinds of them runs them together in ONE budget.
//
// This file knows nothing about what a job asks for. It does not log.

export const LOOKUPS_AT_ONCE = 4;
// Past this no look-up starts and the page is shown with what is known.
export const LOOKUP_BUDGET_MS = 8_000;
// Look-ups START at least this far apart (still at most LOOKUPS_AT_ONCE
// running): four quick answers in a row would otherwise be four requests in
// a few milliseconds. The first starts at once.
export const LOOKUP_SPACING_MS = 150;

// `open` is false once the budget is spent: an answer that arrives then
// must not be used.
export type LookupJob = (open: () => boolean) => Promise<void>;

// Runs the jobs in order: at most `atOnce` running, starts at least
// `spacingMs` apart (the first at once), none started after `budgetMs`.
// Resolves when all are done or the budget is spent; leaves no timer
// behind. A job that throws is that job's loss only.
export async function runLookups(
  jobs: LookupJob[],
  opts: { atOnce?: number; spacingMs?: number; budgetMs?: number } = {}
): Promise<void> {
  const atOnce = opts.atOnce ?? LOOKUPS_AT_ONCE;
  const spacingMs = opts.spacingMs ?? LOOKUP_SPACING_MS;
  const budgetMs = opts.budgetMs ?? LOOKUP_BUDGET_MS;
  const queue = [...jobs];
  if (queue.length === 0) return;

  // Set once the budget is spent: no new look-ups start, and answers that
  // arrive later must not be used.
  let closed = false;
  const open = () => !closed;
  // Each start takes the next free slot, `spacingMs` after the one before;
  // the first is now. Measured on the monotonic clock, so a change of the
  // wall clock cannot stretch a wait. The waits are kept so that none is
  // left running once this returns.
  let nextStart = performance.now();
  const waits = new Set<{
    timer: ReturnType<typeof setTimeout>;
    done: () => void;
  }>();
  const takeTurn = async () => {
    const now = performance.now();
    const at = Math.max(now, nextStart);
    nextStart = at + spacingMs;
    if (at <= now) return;
    await new Promise<void>((resolve) => {
      const wait = {
        done: resolve,
        timer: setTimeout(() => {
          waits.delete(wait);
          resolve();
        }, at - now),
      };
      waits.add(wait);
    });
  };
  const worker = async () => {
    for (let job = queue.shift(); job !== undefined; job = queue.shift()) {
      if (closed) return;
      await takeTurn();
      if (closed) return;
      try {
        await job(open);
      } catch {
        // That job's loss only.
      }
    }
  };

  let timer: ReturnType<typeof setTimeout> | undefined;
  const budget = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, budgetMs);
  });
  try {
    const workers = Array.from(
      { length: Math.min(atOnce, queue.length) },
      worker
    );
    await Promise.race([Promise.all(workers), budget]);
  } finally {
    closed = true;
    clearTimeout(timer);
    // A worker waiting for its turn is let go; it sees `closed` and stops.
    for (const wait of waits) {
      clearTimeout(wait.timer);
      wait.done();
    }
    waits.clear();
  }
}
