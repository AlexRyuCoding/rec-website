// The Appointments tab's route, against the in-memory database, with
// Practice Better replaced. Nothing here may reach the real one.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { readStages } from "./staged-reply";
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
// appointments-server.ts imports "./practice-better"; this is the same
// file, so the mock replaces it there too. The "never the real module"
// test below fails if it does not.
vi.mock("@/lib/practice-better", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/practice-better")>()),
  getPbToken: vi.fn(),
  fetchClientRecord: vi.fn(),
  fetchDaySessionItems: vi.fn(),
  fetchActivePackageItems: vi.fn(async () => ({ items: [], complete: true })),
  fetchPackageInstance: vi.fn(),
}));

import { GET } from "@/app/api/admin/appointments/route";
import {
  fetchClientRecord,
  fetchDaySessionItems,
  getPbToken,
} from "@/lib/practice-better";

// 7 December 2026, 10:00 in the clinic (UTC-8).
const NOW = Date.parse("2026-12-07T10:00:00-08:00");
const local = (time: string, day = "2026-12-07") => `${day}T${time}:00-08:00`;

const session_ = (
  id: string,
  pbClientId: string,
  time: string,
  extra: Record<string, unknown> = {}
) => ({
  id,
  sessionDate: local(time),
  cancelled: false,
  clientRecord: {
    id: pbClientId,
    profile: { firstName: "Pb", lastName: "Name" },
  },
  service: { name: "Acupuncture" },
  ...extra,
});

const day = (items: unknown[]) => async () => ({ items, complete: true });

const patient = (n: number) => ({
  id: `p${n}`,
  first_name: `First${n}`,
  last_name: `Last${n}`,
  pb_client_id: `pb-${n}`,
});

type Db = ReturnType<typeof fakeSupabase>;
const database = () => db.current as Db;
const auditRows = () =>
  (database().tables.staff_audit_log ?? []) as Record<string, unknown>[];

async function ask(query = "") {
  const res = await GET(
    new NextRequest(`http://localhost/api/admin/appointments${query}`),
    { params: Promise.resolve({}) }
  );
  const stages: Record<string, unknown>[] = [];
  await readStages(res, (v) => stages.push(v as Record<string, unknown>));
  return {
    status: res.status,
    cache: res.headers.get("cache-control"),
    // The whole answer is the last line; `stages` holds every line.
    body: stages[stages.length - 1],
    stages,
  };
}

// What a test makes the "database" refuse: a query in, an error code out.
let refuse: (q: FakeQuery) => string | undefined = () => undefined;

let realFetch: unknown;
let logged: ReturnType<typeof vi.spyOn>[];
const LOG_METHODS = ["log", "info", "warn", "error", "debug"] as const;
// Every console call made, as [method, ...arguments].
const logCalls = () =>
  logged.flatMap((spy, i) =>
    spy.mock.calls.map((args) => [LOG_METHODS[i], ...args])
  );

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  session.dashAt = NOW;
  vi.mocked(fetchDaySessionItems).mockReset();
  vi.mocked(fetchClientRecord).mockReset();
  vi.mocked(getPbToken).mockReset();
  refuse = () => undefined;
  db.current = fakeSupabase(
    { patients: [patient(1), patient(2)], staff_audit_log: [] },
    {
      onQuery: (q) => refuse(q),
      // What the real table fills in itself.
      onInsert: (_table, row) => {
        row.at = new Date(Date.now()).toISOString();
      },
    }
  );
  realFetch = vi.spyOn(globalThis, "fetch");
  logged = LOG_METHODS.map((m) =>
    vi.spyOn(console, m).mockImplementation(() => {})
  );
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("GET /api/admin/appointments", () => {
  it("answers the day's rows, never cached", async () => {
    vi.mocked(fetchDaySessionItems).mockImplementation(
      day([session_("s1", "pb-1", "09:00"), session_("s2", "pb-2", "11:00")])
    );
    const { status, cache, body } = await ask("?day=2026-12-07");
    expect(status).toBe(200);
    expect(cache).toMatch(/\bno-store\b/);
    expect(body.day).toBe("2026-12-07");
    expect(body.today).toBe("2026-12-07");
    const rows = body.rows as { name: string }[];
    expect(rows).toHaveLength(2);
    expect(JSON.stringify(rows)).toContain("First1");
    expect(JSON.stringify(rows)).toContain("First2");
    expect(body).not.toHaveProperty("patientIds");
  });

  it("never lets a request out to the real Practice Better", async () => {
    vi.mocked(fetchDaySessionItems).mockImplementation(
      day([
        session_("s1", "pb-1", "09:00", {
          service: { name: "Insurance Acupuncture" },
        }),
      ])
    );
    vi.mocked(getPbToken).mockResolvedValue("token");
    vi.mocked(fetchClientRecord).mockResolvedValue({ profile: {} } as never);
    await ask();
    // The loader's own look-up went through the mocks, once each...
    expect(getPbToken).toHaveBeenCalledTimes(1);
    expect(fetchClientRecord).toHaveBeenCalledWith("pb-1", "token");
    // ...and no network request was made at all.
    expect(realFetch).not.toHaveBeenCalled();
  });

  it("without ?day it is the clinic's today", async () => {
    vi.mocked(fetchDaySessionItems).mockImplementation(day([]));
    const { status, body } = await ask();
    expect(status).toBe(200);
    expect(body.day).toBe("2026-12-07");
  });

  it("a day that is not a date is refused", async () => {
    const { status, body } = await ask("?day=12/07/2026");
    expect(status).toBe(400);
    expect(body).toEqual({ error: "day must be a date (YYYY-MM-DD)" });
    expect(fetchDaySessionItems).not.toHaveBeenCalled();
  });

  it("Practice Better down → 502", async () => {
    vi.mocked(fetchDaySessionItems).mockRejectedValue(new Error("SECRET-DOWN"));
    const { status, cache, body } = await ask();
    expect(status).toBe(502);
    expect(cache).toMatch(/\bno-store\b/);
    expect(body).toEqual({ error: "Practice Better could not be reached." });
    expect(auditRows()).toHaveLength(0);
    // Only the loader's own fixed line; the route adds nothing.
    expect(logCalls()).toEqual([["error", "PB appointments fetch failed"]]);
  });

  it("patients unreadable → 500, with one fixed line in the log", async () => {
    vi.mocked(fetchDaySessionItems).mockImplementation(
      day([session_("s1", "pb-1", "09:00")])
    );
    refuse = (q) => (q.table === "patients" ? "XX000" : undefined);
    const { status, body } = await ask();
    expect(status).toBe(500);
    expect(body).toEqual({ error: "Database error" });
    expect(auditRows()).toHaveLength(0);
    expect(logCalls()).toEqual([["error", "appointments load failed"]]);
  });

  it("a locked dashboard gets 423 and Practice Better is not asked", async () => {
    session.dashAt = NOW - 31 * 60_000;
    const { status } = await ask();
    expect(status).toBe(423);
    expect(fetchDaySessionItems).not.toHaveBeenCalled();
    expect(getPbToken).not.toHaveBeenCalled();
  });

  it("a view is written once per 15 minutes for the same person and day", async () => {
    vi.mocked(fetchDaySessionItems).mockImplementation(
      day([session_("s1", "pb-1", "09:00"), session_("s2", "pb-2", "11:00")])
    );
    await ask("?day=2026-12-07");
    await ask("?day=2026-12-07");
    expect(auditRows()).toHaveLength(1);
    expect(auditRows()[0]).toMatchObject({
      action: "appointments_view",
      detail: "2026-12-07",
    });
    expect([...(auditRows()[0].patient_ids as string[])].sort()).toEqual([
      "p1",
      "p2",
    ]);

    await ask("?day=2026-12-08");
    expect(auditRows()).toHaveLength(2);
    expect(auditRows()[1]).toMatchObject({ detail: "2026-12-08" });
  });

  it("the audit row and the logs carry no fee, note or insurer", async () => {
    vi.mocked(fetchDaySessionItems).mockImplementation(
      day([
        session_("s1", "pb-1", "09:00", {
          service: { name: "Insurance Acupuncture" },
          fee: { amount: 0 },
          internalNotesHistory: [{ notes: "SENTINEL COPAY $77" }],
        }),
      ])
    );
    vi.mocked(getPbToken).mockResolvedValue("token");
    vi.mocked(fetchClientRecord).mockResolvedValue({
      profile: {
        healthInsuranceProfile: {
          policies: [{ payer: { name: "SENTINEL-PAYER" } }],
        },
      },
    } as never);
    const { status, body } = await ask();
    expect(status).toBe(200);
    // It did reach the reply, so the checks below mean something: the
    // note, the fee read from it, and the insurer.
    const row = (body.rows as Record<string, unknown>[])[0];
    expect(row.internalNotes).toEqual(["SENTINEL COPAY $77"]);
    expect(row.fee).toEqual({ cents: 7700, fromNote: true });
    expect(JSON.stringify(body)).toContain("SENTINEL-PAYER");
    expect(auditRows()).toHaveLength(1);
    expect(JSON.stringify(auditRows())).not.toMatch(/SENTINEL/);
    for (const spy of logged) {
      expect(JSON.stringify(spy.mock.calls)).not.toMatch(/SENTINEL/);
    }
  });

  it("the list still shows when the audit row cannot be written", async () => {
    vi.mocked(fetchDaySessionItems).mockImplementation(
      day([session_("s1", "pb-1", "09:00")])
    );
    refuse = (q) =>
      q.table === "staff_audit_log" && q.kind === "insert"
        ? "XX000"
        : undefined;
    const { status, body } = await ask();
    expect(status).toBe(200);
    expect(body.rows as unknown[]).toHaveLength(1);
    expect(auditRows()).toHaveLength(0);
  });
});
