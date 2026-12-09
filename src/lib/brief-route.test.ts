// The Daily Brief's route, against the in-memory database, with Practice
// Better replaced. Nothing here may reach the real one.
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
vi.mock("@/lib/practice-better", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/practice-better")>()),
  getPbToken: vi.fn(),
  fetchClientRecord: vi.fn(),
  fetchDaySessionItems: vi.fn(),
  fetchOpenTaskItems: vi.fn(),
  fetchFormRequestItems: vi.fn(),
}));

// The route keeps a process-wide memo of settled answers (receipt signed,
// insurance on file) for the clinic day, and these tests
// share ids on one fake day. The modules are loaded afresh for every test
// (beforeEach), so no answer settled in one case can reach another.
let GET: typeof import("@/app/api/admin/brief/route").GET;
let fetchClientRecord: typeof import("@/lib/practice-better").fetchClientRecord;
let fetchDaySessionItems: typeof import("@/lib/practice-better").fetchDaySessionItems;
let fetchFormRequestItems: typeof import("@/lib/practice-better").fetchFormRequestItems;
let fetchOpenTaskItems: typeof import("@/lib/practice-better").fetchOpenTaskItems;
let getPbToken: typeof import("@/lib/practice-better").getPbToken;

// 8 December 2026, 10:00 in the clinic (UTC-8).
const DAY = "2026-12-08";
const NOW = Date.parse(`${DAY}T10:00:00-08:00`);

const sessionItem = (
  id: string,
  pbClientId: string,
  time: string,
  extra: Record<string, unknown> = {}
) => ({
  id,
  sessionDate: `${DAY}T${time}:00-08:00`,
  cancelled: false,
  clientRecord: {
    id: pbClientId,
    profile: { firstName: "Pb", lastName: "Name" },
  },
  service: { name: "Acupuncture Initial Visit" },
  ...extra,
});

const taskItem = (id: string, pbClientId: string) => ({
  id,
  title: `🌿🍵Herbal Med Person ${id}`,
  notes: "<p>Date Ordered: TUE 12/01/26</p><p>Due: MON 12/14/26</p>",
  dateCreated: "2026-12-01T17:00:00Z",
  completed: false,
  clientRecord: {
    id: pbClientId,
    profile: { firstName: "Pb", lastName: "Task" },
  },
});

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

async function ask() {
  const res = await GET(new NextRequest("http://localhost/api/admin/brief"), {
    params: Promise.resolve({}),
  });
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

const list = (items: unknown[]) => async () => ({ items, complete: true });

let refuse: (q: FakeQuery) => string | undefined = () => undefined;
let logged: ReturnType<typeof vi.spyOn>[];
const LOG_METHODS = ["log", "info", "warn", "error", "debug"] as const;
const logCalls = () =>
  logged.flatMap((spy, i) =>
    spy.mock.calls.map((args) => [LOG_METHODS[i], ...args])
  );

beforeEach(async () => {
  vi.resetModules();
  ({ GET } = await import("@/app/api/admin/brief/route"));
  ({
    fetchClientRecord,
    fetchDaySessionItems,
    fetchFormRequestItems,
    fetchOpenTaskItems,
    getPbToken,
  } = await import("@/lib/practice-better"));
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  session.dashAt = NOW;
  vi.mocked(fetchDaySessionItems).mockReset();
  vi.mocked(fetchOpenTaskItems).mockReset();
  vi.mocked(fetchFormRequestItems).mockReset();
  vi.mocked(fetchClientRecord).mockReset();
  vi.mocked(getPbToken).mockReset();
  vi.mocked(getPbToken).mockResolvedValue("token");
  vi.mocked(fetchFormRequestItems).mockResolvedValue({
    items: [],
    complete: true,
  });
  vi.mocked(fetchClientRecord).mockResolvedValue({ profile: {} } as never);
  refuse = () => undefined;
  db.current = fakeSupabase(
    { patients: [patient(1), patient(2)], staff_audit_log: [] },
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

describe("GET /api/admin/brief", () => {
  it("answers the brief, never cached", async () => {
    vi.mocked(fetchDaySessionItems).mockImplementation(
      list([sessionItem("s1", "pb-1", "09:00")])
    );
    vi.mocked(fetchOpenTaskItems).mockImplementation(
      list([taskItem("t2", "pb-2")])
    );
    const { status, cache, body } = await ask();
    expect(status).toBe(200);
    expect(cache).toMatch(/\bno-store\b/);
    expect(body.day).toBe(DAY);
    expect(body.today).not.toBeNull();
    expect(body.herbal).not.toBeNull();
    expect(body).not.toHaveProperty("patientIds");
  });

  it("both of Practice Better's reads down → 200 with both parts null, and no audit row", async () => {
    vi.mocked(fetchDaySessionItems).mockRejectedValue(new Error("DOWN"));
    vi.mocked(fetchOpenTaskItems).mockRejectedValue(new Error("DOWN"));
    const { status, body } = await ask();
    expect(status).toBe(200);
    expect(body.today).toBeNull();
    expect(body.herbal).toBeNull();
    expect(auditRows()).toHaveLength(0);
  });

  it("patients unreadable → 500, with one fixed line in the log", async () => {
    vi.mocked(fetchDaySessionItems).mockImplementation(
      list([sessionItem("s1", "pb-1", "09:00")])
    );
    vi.mocked(fetchOpenTaskItems).mockImplementation(list([]));
    refuse = (q) => (q.table === "patients" ? "XX000" : undefined);
    const { status, body } = await ask();
    expect(status).toBe(500);
    expect(body).toEqual({ error: "Database error" });
    expect(auditRows()).toHaveLength(0);
    expect(logCalls()).toEqual([["error", "brief load failed"]]);
  });

  it("locked → 423 and Practice Better is not asked", async () => {
    session.dashAt = NOW - 31 * 60_000;
    const { status } = await ask();
    expect(status).toBe(423);
    expect(fetchDaySessionItems).not.toHaveBeenCalled();
    expect(fetchOpenTaskItems).not.toHaveBeenCalled();
    expect(getPbToken).not.toHaveBeenCalled();
  });

  it("a view is written once per 15 minutes for the same person and day", async () => {
    vi.mocked(fetchDaySessionItems).mockImplementation(
      list([sessionItem("s1", "pb-1", "09:00")])
    );
    vi.mocked(fetchOpenTaskItems).mockImplementation(
      list([taskItem("t2", "pb-2")])
    );
    await ask();
    await ask();
    expect(auditRows()).toHaveLength(1);
    expect(auditRows()[0]).toMatchObject({
      action: "brief_view",
      detail: DAY,
    });
    expect([...(auditRows()[0].patient_ids as string[])].sort()).toEqual([
      "p1",
      "p2",
    ]);
  });

  it("the audit row and the logs carry no note, task text or form name", async () => {
    vi.mocked(fetchDaySessionItems).mockImplementation(
      list([
        // A new patient (initial visit) with an unfilled form...
        sessionItem("s1", "pb-1", "09:00"),
        // ...and a follow-up with a visit count running out.
        sessionItem("s2", "pb-2", "10:00", {
          service: { name: "Acupuncture Follow Up Visit" },
          internalNotesHistory: [
            { notes: "COPAY $10, Visit 4/5 SENTINEL-NOTE" },
          ],
        }),
      ])
    );
    vi.mocked(fetchOpenTaskItems).mockImplementation(
      list([
        {
          ...taskItem("t2", "pb-2"),
          notes:
            "<p>Date Ordered: TUE 12/01/26</p><p>Due: MON 12/14/26</p><p>SENTINEL-TASK</p>",
        },
      ])
    );
    vi.mocked(fetchFormRequestItems).mockImplementation(async (id: string) => ({
      items:
        id === "pb-1"
          ? [{ form: { name: "SENTINEL-FORM" }, completed: false }]
          : [],
      complete: true,
    }));
    const { status, body } = await ask();
    expect(status).toBe(200);
    // All three reached the reply, so the checks below mean something.
    const reply = JSON.stringify(body);
    expect(reply).toContain("SENTINEL-NOTE");
    expect(reply).toContain("SENTINEL-TASK");
    expect(reply).toContain("SENTINEL-FORM");
    expect(auditRows()).toHaveLength(1);
    expect(JSON.stringify(auditRows())).not.toMatch(/SENTINEL/);
    for (const spy of logged) {
      expect(JSON.stringify(spy.mock.calls)).not.toMatch(/SENTINEL/);
    }
  });

  it("the brief still shows when the audit row cannot be written", async () => {
    vi.mocked(fetchDaySessionItems).mockImplementation(
      list([sessionItem("s1", "pb-1", "09:00")])
    );
    vi.mocked(fetchOpenTaskItems).mockImplementation(list([]));
    refuse = (q) =>
      q.table === "staff_audit_log" && q.kind === "insert"
        ? "XX000"
        : undefined;
    const { status, body } = await ask();
    expect(status).toBe(200);
    expect(body.today).not.toBeNull();
    expect(auditRows()).toHaveLength(0);
  });
});
