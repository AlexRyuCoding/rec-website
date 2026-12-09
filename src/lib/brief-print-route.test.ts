// The Daily Brief's print route, against the in-memory database. A print
// asks Practice Better nothing, so nothing of it is replaced here.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { fakeSupabase, type FakeQuery } from "./testing/fake-supabase";

const db = vi.hoisted(() => ({ current: null as unknown }));
const session = vi.hoisted(() => ({ dashAt: 0 }));
vi.mock("@/lib/supabase", () => ({
  createServiceClient: () => (db.current as { client: unknown }).client,
}));
vi.mock("@/lib/admin-auth", () => ({
  getAdminEmail: async () => "desk@example.com",
  getStaffSession: async () => ({
    email: "desk@example.com",
    dashAt: session.dashAt,
  }),
  isAdminAuthorized: async () => true,
}));

let POST: typeof import("@/app/api/admin/brief/print/route").POST;

// 8 December 2026, 10:00 in the clinic (UTC-8).
const DAY = "2026-12-08";
const YESTERDAY = "2026-12-07";
const NOW = Date.parse(`${DAY}T10:00:00-08:00`);

const ID_A = "0b9f3c1e-5d2a-4e7b-9c1d-3a4b5c6d7e8f";
const ID_B = "11111111-2222-3333-4444-555555555555";

type Db = ReturnType<typeof fakeSupabase>;
const auditRows = () =>
  ((db.current as Db).tables.staff_audit_log ?? []) as Record<
    string,
    unknown
  >[];

async function print(body: unknown, raw = false) {
  const res = await POST(
    new NextRequest("http://localhost/api/admin/brief/print", {
      method: "POST",
      body: raw ? (body as string) : JSON.stringify(body),
    }),
    { params: Promise.resolve({}) }
  );
  return {
    status: res.status,
    body: (await res.json()) as Record<string, unknown>,
  };
}

let refuse: (q: FakeQuery) => string | undefined = () => undefined;
let logged: ReturnType<typeof vi.spyOn>[];
const LOG_METHODS = ["log", "info", "warn", "error", "debug"] as const;
const logCalls = () =>
  logged.flatMap((spy, i) =>
    spy.mock.calls.map((args) => [LOG_METHODS[i], ...args])
  );

beforeEach(async () => {
  vi.resetModules();
  ({ POST } = await import("@/app/api/admin/brief/print/route"));
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  session.dashAt = NOW;
  refuse = () => undefined;
  db.current = fakeSupabase(
    { staff_audit_log: [] },
    {
      onQuery: (q) => refuse(q),
      onInsert: (_table, row) => {
        row.at = new Date(Date.now()).toISOString();
      },
    }
  );
  logged = LOG_METHODS.map((m) =>
    vi.spyOn(console, m).mockImplementation(() => {})
  );
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("POST /api/admin/brief/print", () => {
  it("writes one row with the day and the ids, lower-cased, once each", async () => {
    const { status, body } = await print({
      day: DAY,
      patientIds: [ID_A.toUpperCase(), ID_B, ID_A],
    });
    expect(status).toBe(200);
    expect(body).toEqual({ ok: true });
    const rows = auditRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      staff_email: "desk@example.com",
      action: "brief_print",
      detail: DAY,
      patient_ids: [ID_A, ID_B],
    });
  });

  it("accepts a brief with nobody of ours on it", async () => {
    const { status } = await print({ day: DAY, patientIds: [] });
    expect(status).toBe(200);
    expect(auditRows()).toHaveLength(1);
    expect(auditRows()[0].patient_ids).toEqual([]);
  });

  it("writes a row for every print", async () => {
    await print({ day: DAY, patientIds: [ID_A] });
    await print({ day: DAY, patientIds: [ID_A] });
    expect(auditRows()).toHaveLength(2);
  });

  it.each([
    ["not JSON", "{nope", true],
    ["null", "null", true],
    ["an array", [], false],
    ["a string", "x", false],
  ])("a body that is %s → 400 and no row", async (_n, body, raw) => {
    const { status, body: reply } = await print(body, raw as boolean);
    expect(status).toBe(400);
    expect(reply).toEqual({ error: "Bad request" });
    expect(auditRows()).toHaveLength(0);
  });

  it.each([
    ["missing", {}],
    ["a number", { day: 20261208 }],
    ["tomorrow", { day: "2026-12-09" }],
    ["two days ago", { day: "2026-12-06" }],
    ["not a day", { day: "today" }],
  ])("a day that is %s → 400 and no row", async (_n, extra) => {
    const { status } = await print({ ...extra, patientIds: [] });
    expect(status).toBe(400);
    expect(auditRows()).toHaveLength(0);
  });

  it("yesterday is accepted (a brief left open past midnight)", async () => {
    const { status } = await print({ day: YESTERDAY, patientIds: [] });
    expect(status).toBe(200);
    expect(auditRows()[0].detail).toBe(YESTERDAY);
  });

  it("the day is the clinic's, not the server's: at 5 pm in the clinic, UTC is already tomorrow", async () => {
    // 2026-12-10T01:00Z is Wednesday, Dec 9, 5:00 pm in Los Angeles.
    vi.setSystemTime(Date.parse("2026-12-10T01:00:00Z"));
    session.dashAt = Date.now();
    expect((await print({ day: "2026-12-09", patientIds: [] })).status).toBe(
      200
    );
    expect(auditRows()).toHaveLength(1);
    expect(auditRows()[0].detail).toBe("2026-12-09");
    expect((await print({ day: "2026-12-10", patientIds: [] })).status).toBe(
      400
    );
    expect(auditRows()).toHaveLength(1);
  });

  it.each([
    ["missing", undefined],
    ["a string", ID_A],
    ["an object", {}],
    ["holding a number", [1]],
    ["holding a non-UUID", ["p1"]],
    ["holding a null", [null]],
  ])("patientIds that are %s → 400 and no row", async (_n, patientIds) => {
    const { status } = await print({ day: DAY, patientIds });
    expect(status).toBe(400);
    expect(auditRows()).toHaveLength(0);
  });

  it("301 ids → 400, 300 are fine", async () => {
    const ids = (n: number) =>
      Array.from(
        { length: n },
        (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`
      );
    expect((await print({ day: DAY, patientIds: ids(301) })).status).toBe(400);
    expect(auditRows()).toHaveLength(0);
    expect((await print({ day: DAY, patientIds: ids(300) })).status).toBe(200);
    expect(auditRows()).toHaveLength(1);
  });

  it("locked → 423 and no row", async () => {
    session.dashAt = NOW - 31 * 60_000;
    const { status } = await print({ day: DAY, patientIds: [ID_A] });
    expect(status).toBe(423);
    expect(auditRows()).toHaveLength(0);
  });

  it("answers 200 when the row cannot be written, with a fixed line only", async () => {
    refuse = (q) =>
      q.table === "staff_audit_log" && q.kind === "insert"
        ? "XX000"
        : undefined;
    const { status, body } = await print({ day: DAY, patientIds: [ID_A] });
    expect(status).toBe(200);
    expect(body).toEqual({ ok: true });
    expect(auditRows()).toHaveLength(0);
    const text = JSON.stringify(logCalls());
    expect(text).not.toContain(ID_A);
    expect(text).not.toContain("desk@example.com");
    // The failure IS logged (so the loop below checks something) — as the
    // fixed line alone.
    expect(logCalls().length).toBeGreaterThan(0);
    for (const call of logCalls()) {
      expect(call[1]).toBe("audit log write failed:");
    }
  });
});
