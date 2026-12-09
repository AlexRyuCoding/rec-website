import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  LOOKUP_BUDGET_MS,
  LOOKUP_SPACING_MS,
  LOOKUPS_AT_ONCE,
  runLookups,
  type LookupJob,
} from "./lookup-pool";

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("lookup-pool", () => {
  it("keeps the three values", () => {
    expect(LOOKUPS_AT_ONCE).toBe(4);
    expect(LOOKUP_SPACING_MS).toBe(150);
    expect(LOOKUP_BUDGET_MS).toBe(8_000);
  });

  it("resolves at once for an empty list", async () => {
    await runLookups([]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("never runs more than four at a time", async () => {
    let running = 0;
    let most = 0;
    const jobs: LookupJob[] = Array.from({ length: 12 }, () => async () => {
      running++;
      most = Math.max(most, running);
      await new Promise((r) => setTimeout(r, 1_000));
      running--;
    });
    const done = runLookups(jobs);
    await vi.advanceTimersByTimeAsync(LOOKUP_BUDGET_MS);
    await done;
    expect(most).toBe(4);
  });

  it("starts 150 ms apart even when answers are instant, the first at once", async () => {
    const starts: number[] = [];
    const t0 = performance.now();
    const jobs: LookupJob[] = Array.from({ length: 6 }, () => async () => {
      starts.push(Math.round(performance.now() - t0));
    });
    const done = runLookups(jobs);
    await vi.advanceTimersByTimeAsync(2_000);
    await done;
    expect(starts).toEqual([0, 150, 300, 450, 600, 750]);
  });

  it("starts none after the budget, and open() is false for those still running", async () => {
    const started: number[] = [];
    const opens: boolean[] = [];
    const jobs: LookupJob[] = Array.from(
      { length: 200 },
      (_, i) => async (open) => {
        started.push(i);
        await new Promise((r) => setTimeout(r, 20_000));
        opens.push(open());
      }
    );
    const done = runLookups(jobs);
    await vi.advanceTimersByTimeAsync(LOOKUP_BUDGET_MS);
    await done;
    const count = started.length;
    expect(count).toBe(4);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(started.length).toBe(count);
    expect(opens.length).toBe(count);
    expect(opens.every((o) => o === false)).toBe(true);
  });

  it("a worker parked for its turn when the budget runs out starts nothing and leaves no timer", async () => {
    // 60 instant jobs 150 ms apart need 9 s: the budget ends with workers
    // waiting for their next turn.
    const starts: number[] = [];
    const t0 = performance.now();
    const jobs: LookupJob[] = Array.from({ length: 60 }, () => async () => {
      starts.push(performance.now() - t0);
    });
    const done = runLookups(jobs);
    await vi.advanceTimersByTimeAsync(LOOKUP_BUDGET_MS);
    await done;
    expect(starts.length).toBeGreaterThan(0);
    expect(starts.length).toBeLessThan(60);
    expect(starts.every((at) => at < LOOKUP_BUDGET_MS)).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
    const count = starts.length;
    await vi.advanceTimersByTimeAsync(5_000);
    expect(starts.length).toBe(count);
  });

  it("open() is true while the budget lasts", async () => {
    let seen: boolean | undefined;
    const done = runLookups([async (open) => void (seen = open())]);
    await vi.advanceTimersByTimeAsync(10);
    await done;
    expect(seen).toBe(true);
  });

  it("a throwing job does not stop the rest", async () => {
    const ran: number[] = [];
    const jobs: LookupJob[] = [
      async () => {
        throw new Error("boom");
      },
      async () => void ran.push(1),
      async () => void ran.push(2),
    ];
    const done = runLookups(jobs);
    await vi.advanceTimersByTimeAsync(1_000);
    await done;
    expect(ran).toEqual([1, 2]);
  });

  it("leaves no timer behind", async () => {
    const jobs: LookupJob[] = Array.from({ length: 9 }, () => async () => {});
    const done = runLookups(jobs);
    await vi.advanceTimersByTimeAsync(5_000);
    await done;
    expect(vi.getTimerCount()).toBe(0);
  });
});
