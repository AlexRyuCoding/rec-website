import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createInsuranceMemo } from "./appointments-server";
import { createBriefMemo, loadBrief, type BriefReply } from "./brief-server";
import {
  fetchClientRecord,
  fetchFormRequestItems,
  getPbToken,
} from "./practice-better";
import { fakeSupabase } from "./testing/fake-supabase";

// 8 December 2026, 10:00 in the clinic (UTC-8).
vi.mock("./practice-better", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./practice-better")>()),
  getPbToken: vi.fn(),
  fetchClientRecord: vi.fn(),
  fetchFormRequestItems: vi.fn(),
}));

const DAY = "2026-12-08";
const local = (time: string, day = DAY) => `${day}T${time}:00-08:00`;
const NOW = Date.parse(local("10:00"));
const DAY_MS = 86_400_000;

const session = (
  id: string,
  pbClientId: string,
  time: string,
  service: string,
  extra: Record<string, unknown> = {},
  day = DAY
) => ({
  id,
  sessionDate: local(time, day),
  cancelled: false,
  clientRecord: {
    id: pbClientId,
    profile: { firstName: "Pb", lastName: "Name" },
  },
  service: { name: service },
  ...extra,
});

const task = (
  id: string,
  pbClientId: string | null,
  extra: Record<string, unknown> = {}
) => ({
  id,
  title: `🌿🍵Herbal Med Person ${id}`,
  notes: "<p>Date Ordered: TUE 12/01/26</p><p>Due: MON 12/14/26</p>",
  dateCreated: "2026-12-01T17:00:00Z",
  completed: false,
  clientRecord: pbClientId
    ? { id: pbClientId, profile: { firstName: "Pb", lastName: "Task" } }
    : undefined,
  ...extra,
});

const request = (name: string, completed: boolean, done?: string) => ({
  form: { name },
  completed,
  dateCompleted: done,
});
const receipt = (completed: boolean) =>
  request(
    "Herbal Medicine Receipt",
    completed,
    completed ? "2026-12-05T20:00:00Z" : undefined
  );

const patient = (n: number) => ({
  id: `p${n}`,
  first_name: `First${n}`,
  last_name: `Last${n}`,
  pb_client_id: `pb-${n}`,
});

const list =
  (items: unknown[], complete = true) =>
  async () => ({
    items,
    complete,
  });
const forms = (table: Record<string, unknown[]>) => async (id: string) => ({
  items: table[id] ?? [],
  complete: true,
});

const withPolicy = {
  profile: {
    healthInsuranceProfile: { policies: [{ payer: { name: "Aetna" } }] },
  },
};
const withNone = { profile: {} };

const INITIAL = "Acupuncture Initial Visit";
const INS_INITIAL = "Insurance 🟢🏥 Initial Visit";
const INS_FOLLOW = "Insurance 🏥 Follow Up Visit";

const quiet = () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
};

beforeEach(() => {
  // The load's one sign-in; the injected fetchers below ignore the token.
  vi.mocked(getPbToken).mockReset().mockResolvedValue("tok");
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const base = () => ({
  memo: createBriefMemo(),
  insuranceMemo: createInsuranceMemo(),
});

describe("loadBrief", () => {
  it("a full day", async () => {
    const db = fakeSupabase({
      patients: [1, 2, 3, 4, 5].map(patient),
    });
    const { reply, patientIds } = await loadBrief(db.client, NOW, {
      ...base(),
      fetchDay: list([
        session("s3", "pb-3", "11:00", INS_FOLLOW, {
          internalNotesHistory: [{ notes: "COPAY $10, Visit 4/5" }],
        }),
        session("s2", "pb-2", "10:00", INITIAL),
        session("s1", "pb-1", "09:00", INS_INITIAL),
        session("s9", "pb-9", "12:00", "Acupuncture", { cancelled: true }),
      ]),
      fetchTasks: list([
        task("t4", "pb-4"),
        task("t5", "pb-5"),
        task("t6", "pb-6"),
      ]),
      fetchForms: forms({
        "pb-1": [request("Intake", true, "2026-12-07T20:00:00Z")],
        "pb-2": [request("Intake", false), request("Consent", false)],
        "pb-4": [receipt(true)],
        "pb-5": [receipt(false)],
        "pb-6": [receipt(true)],
      }),
      fetchRecord: async (id) => (id === "pb-1" ? withPolicy : withNone),
    });

    expect(reply.day).toBe(DAY);
    expect(reply.fetchedAt).toBe(new Date(NOW).toISOString());
    expect(reply.today).not.toBeNull();
    const today = reply.today!;
    expect(today.complete).toBe(true);
    expect(today.cancelled).toBe(1);
    expect(today.glance.count).toBe(3);
    expect(today.newPatients.map((p) => [p.name, p.forms])).toEqual([
      ["First1 Last1", { status: "complete" }],
      ["First2 Last2", { status: "missing", forms: ["Intake", "Consent"] }],
    ]);
    expect(today.newPatients[0]).toMatchObject({
      id: "s1",
      patientId: "p1",
      service: INS_INITIAL,
    });
    expect(today.visits).toHaveLength(1);
    expect(today.visits[0]).toMatchObject({
      id: "s3",
      name: "First3 Last3",
      flags: [{ scope: "approval", kind: "one_left", used: 4, approved: 5 }],
      internalNotes: ["COPAY $10, Visit 4/5"],
    });
    expect(today.insurance).toEqual({ total: 2, none: 1, unknown: 0 });

    expect(reply.herbal!.complete).toBe(true);
    expect(reply.herbal!.orders.map((o) => [o.id, o.receiptSigned])).toEqual([
      ["t4", true],
      ["t5", false],
      ["t6", true],
    ]);
    expect(reply.herbal!.orders[2].patientId).toBeNull();
    expect(patientIds.sort()).toEqual(["p1", "p2", "p3", "p4", "p5"]);
  });

  it("sessions down -> today is null, herbal still shows", async () => {
    quiet();
    const db = fakeSupabase({ patients: [patient(4)] });
    const { reply } = await loadBrief(db.client, NOW, {
      ...base(),
      fetchDay: async () => {
        throw new Error("PB down");
      },
      fetchTasks: list([task("t4", "pb-4")]),
      fetchForms: forms({ "pb-4": [receipt(true)] }),
    });
    expect(reply.today).toBeNull();
    expect(reply.herbal!.orders.map((o) => o.id)).toEqual(["t4"]);
  });

  it("tasks down -> herbal is null, today still shows", async () => {
    quiet();
    const db = fakeSupabase({ patients: [patient(1)] });
    const { reply } = await loadBrief(db.client, NOW, {
      ...base(),
      fetchDay: list([session("s1", "pb-1", "09:00", "Acupuncture")]),
      fetchTasks: async () => {
        throw new Error("PB down");
      },
    });
    expect(reply.herbal).toBeNull();
    expect(reply.today!.glance.count).toBe(1);
  });

  it("patients unreadable -> throws", async () => {
    const db = fakeSupabase(
      { patients: [patient(1)] },
      { onQuery: () => "XX000" }
    );
    await expect(
      loadBrief(db.client, NOW, {
        ...base(),
        fetchDay: list([session("s1", "pb-1", "09:00", INITIAL)]),
        fetchTasks: list([]),
        fetchForms: forms({}),
      })
    ).rejects.toThrow();
  });

  it("a visit row carries one flag per limit that is running out", async () => {
    const db = fakeSupabase({ patients: [patient(1), patient(2)] });
    const { reply } = await loadBrief(db.client, NOW, {
      ...base(),
      fetchDay: list([
        session("s1", "pb-1", "09:00", INS_FOLLOW, {
          internalNotesHistory: [{ notes: "Annual 23/24 | Dec Visit 2/2" }],
        }),
        session("s2", "pb-2", "10:00", INS_FOLLOW, {
          internalNotesHistory: [{ notes: "Annual 2/24 | Dec Visit 1/2" }],
        }),
      ]),
      fetchTasks: list([]),
      fetchForms: forms({}),
      fetchRecord: async () => withNone,
    });
    expect(reply.today!.visits.map((v) => v.id)).toEqual(["s1"]);
    expect(reply.today!.visits[0].flags).toEqual([
      { scope: "year", kind: "one_left", used: 23, approved: 24 },
      { scope: "month", kind: "last", used: 2, approved: 2 },
    ]);
  });

  it("two Initial Visits for one patient are one row", async () => {
    const db = fakeSupabase({ patients: [patient(1)] });
    const { reply } = await loadBrief(db.client, NOW, {
      ...base(),
      fetchDay: list([
        session("late", "pb-1", "11:00", INITIAL),
        session("early", "pb-1", "09:00", INITIAL),
      ]),
      fetchTasks: list([]),
      fetchForms: forms({ "pb-1": [request("Intake", true)] }),
    });
    expect(reply.today!.newPatients.map((p) => p.id)).toEqual(["early"]);
  });

  it("hands over the brief first, forms and insurance still checking, no receipt yet", async () => {
    const db = fakeSupabase({ patients: [1, 2].map(patient) });
    const first: BriefReply[] = [];
    const { reply } = await loadBrief(db.client, NOW, {
      ...base(),
      fetchDay: list([
        session("s1", "pb-1", "09:00", INS_INITIAL),
        session("s2", "pb-2", "10:00", INS_FOLLOW),
      ]),
      fetchTasks: list([task("t1", "pb-2")]),
      fetchForms: forms({
        "pb-1": [request("Intake", true)],
        "pb-2": [receipt(true)],
      }),
      fetchRecord: async () => withNone,
      onPartial: (r) => first.push(structuredClone(r)),
    });
    expect(first).toHaveLength(1);
    expect(first[0].checking).toBe(true);
    expect(first[0].today!.newPatients[0].forms).toEqual({
      status: "checking",
    });
    expect(first[0].today!.insurance).toEqual({
      total: 2,
      none: 0,
      unknown: 0,
      checking: 2,
    });
    expect(first[0].herbal!.orders[0].receiptSigned).toBe(false);

    expect(reply.checking).toBeUndefined();
    expect(reply.today!.newPatients[0].forms).toEqual({ status: "complete" });
    expect(reply.today!.insurance).toEqual({ total: 2, none: 2, unknown: 0 });
    expect(reply.herbal!.orders[0].receiptSigned).toBe(true);
  });

  it("a new patient who also has a herbal order is asked about once", async () => {
    const db = fakeSupabase({ patients: [patient(1)] });
    const fetchForms = vi.fn(
      forms({ "pb-1": [request("Intake", true), receipt(true)] })
    );
    const { reply } = await loadBrief(db.client, NOW, {
      ...base(),
      fetchDay: list([session("s1", "pb-1", "09:00", INITIAL)]),
      fetchTasks: list([task("t1", "pb-1")]),
      fetchForms,
    });
    expect(fetchForms.mock.calls.map((c) => c[0])).toEqual(["pb-1"]);
    expect(reply.today!.newPatients[0].forms).toEqual({ status: "complete" });
    expect(reply.herbal!.orders[0].receiptSigned).toBe(true);
  });

  it("two open orders for one patient: neither is signed and no receipt is asked for", async () => {
    const db = fakeSupabase({ patients: [patient(4)] });
    const fetchForms = vi.fn(forms({ "pb-4": [receipt(true)] }));
    const { reply } = await loadBrief(db.client, NOW, {
      ...base(),
      fetchDay: list([]),
      fetchTasks: list([task("t1", "pb-4"), task("t2", "pb-4")]),
      fetchForms,
    });
    expect(fetchForms).not.toHaveBeenCalled();
    expect(reply.herbal!.orders.map((o) => o.receiptSigned)).toEqual([
      false,
      false,
    ]);
  });

  it("forms that could not be fetched are unknown, never none_sent", async () => {
    quiet();
    const db = fakeSupabase({ patients: [patient(1)] });
    const { reply } = await loadBrief(db.client, NOW, {
      ...base(),
      fetchDay: list([session("s1", "pb-1", "09:00", INITIAL)]),
      fetchTasks: list([]),
      fetchForms: async () => {
        throw new Error("PB down");
      },
    });
    expect(reply.today!.newPatients[0].forms).toEqual({ status: "unknown" });
  });

  it("more than 100 requests -> unknown", async () => {
    const db = fakeSupabase({ patients: [patient(1)] });
    const { reply } = await loadBrief(db.client, NOW, {
      ...base(),
      fetchDay: list([session("s1", "pb-1", "09:00", INITIAL)]),
      fetchTasks: list([]),
      fetchForms: async () => ({
        items: [request("Intake", true)],
        complete: false,
      }),
    });
    expect(reply.today!.newPatients[0].forms).toEqual({ status: "unknown" });
  });

  it("the budget: a look-up that never answers leaves its patient unknown and the reply arrives", async () => {
    vi.useFakeTimers();
    quiet();
    const db = fakeSupabase({ patients: [patient(1), patient(2)] });
    const load = loadBrief(db.client, NOW, {
      ...base(),
      fetchDay: list([
        session("s1", "pb-1", "09:00", INITIAL),
        session("s2", "pb-2", "10:00", INITIAL),
      ]),
      fetchTasks: list([]),
      fetchForms: (id) =>
        id === "pb-1"
          ? new Promise(() => {})
          : Promise.resolve({
              items: [request("Intake", true)],
              complete: true,
            }),
    });
    await vi.advanceTimersByTimeAsync(8_000);
    const { reply } = await load;
    expect(reply.today!.newPatients.map((p) => p.forms.status)).toEqual([
      "unknown",
      "complete",
    ]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("a day with nothing", async () => {
    const db = fakeSupabase({ patients: [] });
    const fetchForms = vi.fn(forms({}));
    const fetchRecord = vi.fn(async () => withNone);
    const { reply, patientIds } = await loadBrief(db.client, NOW, {
      ...base(),
      fetchDay: list([]),
      fetchTasks: list([]),
      fetchForms,
      fetchRecord,
    });
    expect(reply.today).toMatchObject({
      glance: { count: 0 },
      newPatients: [],
      visits: [],
      insurance: { total: 0, none: 0, unknown: 0 },
    });
    expect(reply.herbal).toEqual({ orders: [], complete: true });
    expect(patientIds).toEqual([]);
    expect(fetchForms).not.toHaveBeenCalled();
    expect(fetchRecord).not.toHaveBeenCalled();
  });

  it("forms are asked on every load: a form can be sent after the brief said complete", async () => {
    const db = fakeSupabase({ patients: [patient(1), patient(2), patient(4)] });
    const memo = createBriefMemo();
    const insuranceMemo = createInsuranceMemo();
    const fetchForms = vi.fn(
      forms({
        "pb-1": [request("Intake", true)],
        "pb-2": [request("Intake", false)],
        "pb-4": [receipt(true)],
      })
    );
    const run = () =>
      loadBrief(db.client, NOW, {
        memo,
        insuranceMemo,
        fetchDay: list([
          session("s1", "pb-1", "09:00", INITIAL),
          session("s2", "pb-2", "10:00", INITIAL),
        ]),
        fetchTasks: list([task("t4", "pb-4")]),
        fetchForms,
      });
    await run();
    expect(fetchForms.mock.calls.map((c) => c[0]).sort()).toEqual([
      "pb-1",
      "pb-2",
      "pb-4",
    ]);
    fetchForms.mockClear();
    const second = await run();
    // Every new patient again; the signed receipt is remembered.
    expect(fetchForms.mock.calls.map((c) => c[0]).sort()).toEqual([
      "pb-1",
      "pb-2",
    ]);
    expect(second.reply.today!.newPatients.map((p) => p.forms.status)).toEqual([
      "complete",
      "missing",
    ]);
    expect(second.reply.herbal!.orders[0].receiptSigned).toBe(true);
  });

  it("a remembered receipt is forgotten on the next clinic day", async () => {
    const db = fakeSupabase({ patients: [patient(4)] });
    const memo = createBriefMemo();
    const fetchForms = vi.fn(forms({ "pb-4": [receipt(true)] }));
    const run = (ms: number) =>
      loadBrief(db.client, ms, {
        memo,
        insuranceMemo: createInsuranceMemo(),
        fetchDay: list([]),
        fetchTasks: list([task("t4", "pb-4")]),
        fetchForms,
      });
    await run(NOW);
    await run(NOW);
    expect(fetchForms).toHaveBeenCalledTimes(1);
    await run(NOW + DAY_MS);
    expect(fetchForms).toHaveBeenCalledTimes(2);
  });

  it("a signed receipt is remembered by task id", async () => {
    const db = fakeSupabase({ patients: [patient(4)] });
    const memo = createBriefMemo();
    const fetchForms = vi.fn(forms({ "pb-4": [receipt(true)] }));
    const run = () =>
      loadBrief(db.client, NOW, {
        memo,
        insuranceMemo: createInsuranceMemo(),
        fetchDay: list([]),
        fetchTasks: list([task("t4", "pb-4")]),
        fetchForms,
      });
    await run();
    const second = await run();
    expect(fetchForms).toHaveBeenCalledTimes(1);
    expect(second.reply.herbal!.orders[0].receiptSigned).toBe(true);
  });

  it("nothing but named fields leaves", async () => {
    const spies = (["error", "warn", "log", "info", "debug"] as const).map(
      (m) => vi.spyOn(console, m).mockImplementation(() => {})
    );
    const db = fakeSupabase({ patients: [patient(1), patient(4)] });
    const { reply } = await loadBrief(db.client, NOW, {
      ...base(),
      fetchDay: list([
        session("s1", "pb-1", "09:00", INS_INITIAL, {
          sessionNotes: "SENTINEL",
        }),
      ]),
      fetchTasks: list([task("t4", "pb-4", { clientNotes: "SENTINEL" })]),
      fetchForms: async (id) => {
        if (id === "pb-4") throw new Error("SENTINEL");
        return {
          items: [{ ...request("Intake", true), completedForm: "SENTINEL" }],
          complete: true,
        };
      },
      fetchRecord: async () => {
        throw new Error("SENTINEL");
      },
    });
    expect(JSON.stringify(reply)).not.toMatch(/SENTINEL/);
    const logged = spies.flatMap((s) => s.mock.calls).flat();
    expect(logged.length).toBeGreaterThan(0);
    expect(JSON.stringify(logged)).not.toMatch(/SENTINEL/);
    expect(logged.every((a) => typeof a === "string")).toBe(true);
  });

  it("insurance rows with no answer are unknown", async () => {
    quiet();
    const db = fakeSupabase({ patients: [patient(1), patient(2)] });
    const { reply } = await loadBrief(db.client, NOW, {
      ...base(),
      fetchDay: list([
        session("s1", "pb-1", "09:00", INS_FOLLOW),
        session("s2", "pb-2", "10:00", INS_FOLLOW),
        session("s3", "pb-2", "11:00", INS_FOLLOW),
      ]),
      fetchTasks: list([]),
      fetchRecord: async (id) => {
        if (id === "pb-2") throw new Error("down");
        return withPolicy;
      },
    });
    expect(reply.today!.insurance).toEqual({ total: 3, none: 0, unknown: 2 });
  });

  it("an incomplete task list: no receipt is asked for, none is signed", async () => {
    const db = fakeSupabase({ patients: [patient(4)] });
    const fetchForms = vi.fn(forms({ "pb-4": [receipt(true)] }));
    const { reply } = await loadBrief(db.client, NOW, {
      ...base(),
      fetchDay: list([]),
      fetchTasks: list([task("t4", "pb-4")], false),
      fetchForms,
    });
    expect(fetchForms).not.toHaveBeenCalled();
    expect(reply.herbal!.complete).toBe(false);
    expect(reply.herbal!.orders.map((o) => o.receiptSigned)).toEqual([false]);
  });

  it("an open herbal order with no linked patient: no receipt is asked about for anyone", async () => {
    const db = fakeSupabase({ patients: [patient(4)] });
    const memo = createBriefMemo();
    const fetchForms = vi.fn(forms({ "pb-4": [receipt(true)] }));
    const run = (tasks: unknown[]) =>
      loadBrief(db.client, NOW, {
        memo,
        insuranceMemo: createInsuranceMemo(),
        fetchDay: list([]),
        fetchTasks: list(tasks),
        fetchForms,
      });
    // Signed and remembered while the patient's order is the only one...
    expect(
      (await run([task("t4", "pb-4")])).reply.herbal!.orders[0]
    ).toMatchObject({ id: "t4", receiptSigned: true });
    fetchForms.mockClear();
    // ...but with an unlinked order beside it (it may be this patient's
    // refill), nobody is signed — not even from the memory.
    const { reply } = await run([task("t4", "pb-4"), task("t9", null)]);
    expect(fetchForms).not.toHaveBeenCalled();
    expect(reply.herbal!.orders.map((o) => [o.id, o.receiptSigned])).toEqual([
      ["t4", false],
      ["t9", false],
    ]);
  });

  it("a receipt signed the same day as the order does not count; the next day does", async () => {
    const db = fakeSupabase({ patients: [patient(4)] });
    const signedOn = (day: string) =>
      loadBrief(db.client, NOW, {
        ...base(),
        fetchDay: list([]),
        fetchTasks: list([task("t4", "pb-4")]),
        fetchForms: forms({
          "pb-4": [request("Herbal Medicine Receipt", true, day)],
        }),
      });
    // The order's Date Ordered line is 12/01/26 (clinic time).
    const same = await signedOn("2026-12-01T20:00:00Z");
    expect(same.reply.herbal!.orders[0].receiptSigned).toBe(false);
    const next = await signedOn("2026-12-02T20:00:00Z");
    expect(next.reply.herbal!.orders[0].receiptSigned).toBe(true);
  });

  it("the clinic's day, late in the evening when UTC is already tomorrow", async () => {
    // 6:30 pm on Tue Dec 8 in Los Angeles.
    const late = Date.parse("2026-12-09T02:30:00Z");
    const db = fakeSupabase({ patients: [patient(1), patient(4)] });
    const { reply } = await loadBrief(db.client, late, {
      ...base(),
      fetchDay: list([
        session("s1", "pb-1", "09:00", "Acupuncture", {
          // 5 pm that clinic day.
          sessionDate: "2026-12-09T01:00:00Z",
        }),
      ]),
      fetchTasks: list([task("t4", "pb-4", { notes: "<p>Due: 12/08/26</p>" })]),
      fetchForms: forms({}),
    });
    expect(reply.day).toBe("2026-12-08");
    expect(reply.today!.glance.count).toBe(1);
    expect(reply.herbal!.orders[0].dueInDays).toBe(0);
  });

  it("a herbal task with no client, or no order day, is not asked about", async () => {
    const db = fakeSupabase({ patients: [patient(5)] });
    const fetchForms = vi.fn(forms({ "pb-5": [receipt(true)] }));
    const { reply } = await loadBrief(db.client, NOW, {
      ...base(),
      fetchDay: list([]),
      fetchTasks: list([
        task("t1", null),
        task("t2", "pb-5", { notes: null, dateCreated: null }),
      ]),
      fetchForms,
    });
    expect(fetchForms).not.toHaveBeenCalled();
    expect(reply.herbal!.orders.map((o) => o.receiptSigned)).toEqual([
      false,
      false,
    ]);
  });

  it("a receipt look-up that throws leaves the order not signed", async () => {
    quiet();
    const db = fakeSupabase({ patients: [patient(4)] });
    const { reply } = await loadBrief(db.client, NOW, {
      ...base(),
      fetchDay: list([]),
      fetchTasks: list([task("t4", "pb-4")]),
      fetchForms: async () => {
        throw new Error("down");
      },
    });
    expect(reply.herbal!.orders[0].receiptSigned).toBe(false);
  });

  it("jobs run in the order forms, insurance, receipts", async () => {
    const db = fakeSupabase({ patients: [1, 2, 4].map(patient) });
    const order: string[] = [];
    await loadBrief(db.client, NOW, {
      ...base(),
      fetchDay: list([
        session("s2", "pb-2", "09:00", INS_FOLLOW),
        session("s1", "pb-1", "10:00", INITIAL),
      ]),
      fetchTasks: list([task("t4", "pb-4")]),
      fetchForms: async (id) => {
        order.push(`forms ${id}`);
        return { items: [], complete: true };
      },
      fetchRecord: async (id) => {
        order.push(`record ${id}`);
        return withNone;
      },
    });
    expect(order).toEqual(["forms pb-1", "record pb-2", "forms pb-4"]);
  });

  describe("the default fetchers", () => {
    const wire = () => {
      vi.mocked(getPbToken).mockReset().mockResolvedValue("tok");
      vi.mocked(fetchFormRequestItems)
        .mockReset()
        .mockResolvedValue({
          items: [request("Intake", true)],
          complete: true,
        });
      vi.mocked(fetchClientRecord)
        .mockReset()
        .mockResolvedValue(withNone as never);
    };

    it("one new patient and one insurance appointment: the whole load signs in exactly once", async () => {
      wire();
      const db = fakeSupabase({ patients: [patient(1), patient(2)] });
      const fetchDay = vi.fn(
        list([
          session("s1", "pb-1", "09:00", INITIAL),
          session("s2", "pb-2", "10:00", INS_FOLLOW),
        ])
      );
      const fetchTasks = vi.fn(list([]));
      const { reply } = await loadBrief(db.client, NOW, {
        ...base(),
        fetchDay,
        fetchTasks,
      });
      expect(getPbToken).toHaveBeenCalledTimes(1);
      expect(fetchDay).toHaveBeenCalledWith(new Date(NOW), "tok");
      expect(fetchTasks).toHaveBeenCalledWith("tok");
      expect(fetchFormRequestItems).toHaveBeenCalledWith("pb-1", "tok");
      expect(fetchClientRecord).toHaveBeenCalledWith("pb-2", "tok");
      expect(reply.today!.newPatients[0].forms).toEqual({ status: "complete" });
      expect(reply.today!.insurance).toEqual({ total: 1, none: 1, unknown: 0 });
    });

    it("a day with no sessions and no tasks signs in once, for the two list reads", async () => {
      wire();
      const db = fakeSupabase({ patients: [] });
      await loadBrief(db.client, NOW, {
        ...base(),
        fetchDay: list([]),
        fetchTasks: list([]),
      });
      expect(getPbToken).toHaveBeenCalledTimes(1);
      expect(fetchFormRequestItems).not.toHaveBeenCalled();
      expect(fetchClientRecord).not.toHaveBeenCalled();
    });

    it("the sign-in failing: both parts null, nothing else asked", async () => {
      wire();
      quiet();
      vi.mocked(getPbToken).mockRejectedValue(new Error("SENTINEL"));
      const db = fakeSupabase({ patients: [patient(1)] });
      const fetchDay = vi.fn(list([session("s1", "pb-1", "09:00", INITIAL)]));
      const fetchTasks = vi.fn(list([task("t1", "pb-1")]));
      const { reply, patientIds } = await loadBrief(db.client, NOW, {
        ...base(),
        fetchDay,
        fetchTasks,
      });
      expect(reply).toEqual({
        day: DAY,
        fetchedAt: new Date(NOW).toISOString(),
        today: null,
        herbal: null,
      });
      expect(patientIds).toEqual([]);
      expect(fetchDay).not.toHaveBeenCalled();
      expect(fetchTasks).not.toHaveBeenCalled();
      expect(fetchFormRequestItems).not.toHaveBeenCalled();
      expect(fetchClientRecord).not.toHaveBeenCalled();
      expect(db.queries).toHaveLength(0);
      expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toMatch(
        /SENTINEL/
      );
    });
  });
});
