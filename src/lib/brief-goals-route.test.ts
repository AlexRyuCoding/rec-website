// The Daily Brief's goals: the route against the in-memory database.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { errorLabel } from "./error-label";
import { fakeSupabase, type FakeQuery } from "./testing/fake-supabase";

const db = vi.hoisted(() => ({ current: null as unknown }));
const session = vi.hoisted(() => ({ dashAt: 0 }));
vi.mock("@/lib/supabase", () => ({
  createServiceClient: () => (db.current as { client: unknown }).client,
}));
vi.mock("@/lib/admin-auth", () => ({
  getAdminEmail: async () => "Desk@Example.com",
  getStaffSession: async () => ({
    email: "Desk@Example.com",
    dashAt: session.dashAt,
  }),
  isAdminAuthorized: async () => true,
}));

import { GET, PUT } from "@/app/api/admin/brief/goals/route";

const NOW = Date.parse("2026-12-07T10:00:00-08:00");
type Db = ReturnType<typeof fakeSupabase>;
const database = () => db.current as Db;
const rows = () =>
  (database().tables.brief_goals ?? []) as Record<string, unknown>[];

const ctx = { params: Promise.resolve({}) };
async function get() {
  const res = await GET(
    new NextRequest("http://localhost/api/admin/brief/goals"),
    ctx
  );
  return {
    status: res.status,
    cache: res.headers.get("cache-control"),
    text: await res.text(),
  };
}
async function put(body: unknown, raw = false) {
  const res = await PUT(
    new NextRequest("http://localhost/api/admin/brief/goals", {
      method: "PUT",
      body: raw ? (body as string) : JSON.stringify(body),
    }),
    ctx
  );
  return {
    status: res.status,
    cache: res.headers.get("cache-control"),
    text: await res.text(),
  };
}
const json = (t: string) =>
  JSON.parse(t) as {
    goals: Record<string, unknown>[];
    goal: Record<string, unknown>;
    error: string;
  };

let refuse: (q: FakeQuery) => string | undefined = () => undefined;
let logged: ReturnType<typeof vi.spyOn>[];
const LOG = ["log", "info", "warn", "error", "debug"] as const;
const logCalls = () =>
  logged.flatMap((spy, i) => spy.mock.calls.map((a) => [LOG[i], ...a]));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  session.dashAt = NOW;
  refuse = () => undefined;
  db.current = fakeSupabase({ brief_goals: [] }, { onQuery: (q) => refuse(q) });
  logged = LOG.map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("GET /api/admin/brief/goals", () => {
  it("an empty table gives three empty goals, in order, never cached", async () => {
    const r = await get();
    expect(r.status).toBe(200);
    expect(r.cache).toBe("no-store");
    expect(json(r.text).goals).toEqual([
      { period: "month", text: "", updatedAt: null, stale: false },
      { period: "week", text: "", updatedAt: null, stale: false },
      { period: "day", text: "", updatedAt: null, stale: false },
    ]);
  });

  it("a database error is 500 and logs no more than a label", async () => {
    refuse = () => "XX000";
    const r = await get();
    expect(r.status).toBe(500);
    expect(json(r.text)).toEqual({ error: "Database error" });
    // Exactly the fixed line and the label of the error the database gave.
    expect(logCalls()).toEqual([
      ["error", "brief goals failed", errorLabel({ code: "XX000" })],
    ]);
  });

  it("a goal from yesterday is stale", async () => {
    rows().push({
      period: "day",
      body: "Old",
      updated_at: "2026-12-06T10:00:00-08:00",
      updated_by: "a@b.c",
    });
    const goals = json((await get()).text).goals;
    expect(goals[2]).toMatchObject({ period: "day", text: "Old", stale: true });
  });
});

describe("PUT /api/admin/brief/goals", () => {
  it("saves, trimmed, and reads back", async () => {
    const r = await put({ period: "week", text: "  Call back recalls \n" });
    expect(r.status).toBe(200);
    expect(r.cache).toBe("no-store");
    expect(json(r.text).goal).toEqual({
      period: "week",
      text: "Call back recalls",
      updatedAt: new Date(NOW).toISOString(),
      stale: false,
    });
    const goals = json((await get()).text).goals;
    expect(goals[1]).toEqual(json(r.text).goal);
    expect(rows()[0].updated_by).toBe("desk@example.com");
  });

  it("saving empty text clears the goal but keeps the row", async () => {
    await put({ period: "day", text: "Something" });
    const r = await put({ period: "day", text: "   " });
    expect(r.status).toBe(200);
    expect(json(r.text).goal).toMatchObject({ period: "day", text: "" });
    expect(rows()).toHaveLength(1);
    expect(json((await get()).text).goals[2].text).toBe("");
  });

  it("a second save replaces the first: one row per period", async () => {
    await put({ period: "month", text: "One" });
    await put({ period: "month", text: "Two" });
    expect(rows()).toHaveLength(1);
    expect(json((await get()).text).goals[0].text).toBe("Two");
  });

  it("the 400s write nothing", async () => {
    const bad = await put("not json", true);
    expect(bad.status).toBe(400);
    expect(json(bad.text)).toEqual({ error: "Bad request" });
    const arr = await put([1]);
    expect(arr.status).toBe(400);
    expect(json(arr.text)).toEqual({ error: "Bad request" });
    const unk = await put({ period: "year", text: "x" });
    expect(unk.status).toBe(400);
    expect(json(unk.text)).toEqual({ error: "Unknown goal" });
    const notText = await put({ period: "day", text: 5 });
    expect(notText.status).toBe(400);
    expect(json(notText.text)).toEqual({
      error: "A goal is at most 500 characters.",
    });
    const long = await put({ period: "day", text: "x".repeat(501) });
    expect(long.status).toBe(400);
    expect(json(long.text)).toEqual({
      error: "A goal is at most 500 characters.",
    });
    expect(rows()).toHaveLength(0);
  });

  it("exactly 500 characters is accepted", async () => {
    expect((await put({ period: "day", text: "x".repeat(500) })).status).toBe(
      200
    );
  });

  it("a database error is 500 with only a label logged, never the text", async () => {
    refuse = () => "XX000";
    const r = await put({ period: "day", text: "PRIVATE-GOAL-TEXT" });
    expect(r.status).toBe(500);
    expect(json(r.text)).toEqual({ error: "Database error" });
    expect(logCalls()).toEqual([
      ["error", "brief goals failed", errorLabel({ code: "XX000" })],
    ]);
  });
});

describe("a locked dashboard", () => {
  it("gets 423 on GET and PUT, and nothing is written", async () => {
    session.dashAt = NOW - 31 * 60_000;
    expect((await get()).status).toBe(423);
    expect((await put({ period: "day", text: "x" })).status).toBe(423);
    expect(rows()).toHaveLength(0);
    expect(database().queries).toHaveLength(0);
  });
});

describe("what a reply holds", () => {
  it("never carries the staff email", async () => {
    const a = await put({ period: "day", text: "Hello" });
    const b = await get();
    for (const t of [a.text, b.text]) {
      expect(t.toLowerCase()).not.toContain("desk@example.com");
      expect(t).not.toContain("updated_by");
    }
  });
});
