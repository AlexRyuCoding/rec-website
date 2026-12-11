import { afterEach, describe, expect, it, vi } from "vitest";
import {
  fetchActivePackageItems,
  fetchClientRecord,
  getPbToken,
} from "./practice-better";
import {
  createInsuranceMemo,
  INSURANCE_LOOKUP_BUDGET_MS,
  INSURANCE_LOOKUP_SPACING_MS,
  INSURANCE_LOOKUPS_AT_ONCE,
  loadAppointments,
  PracticeBetterUnavailable,
  type AppointmentsReply,
} from "./appointments-server";
import { fakeSupabase } from "./testing/fake-supabase";

// 7 December 2026, 10:00 in the clinic (UTC-8).
vi.mock("./practice-better", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./practice-better")>()),
  getPbToken: vi.fn(),
  fetchClientRecord: vi.fn(),
  fetchActivePackageItems: vi.fn(async () => ({ items: [], complete: true })),
  fetchPackageInstance: vi.fn(),
}));

const DAY = "2026-12-07";
const local = (time: string, day = DAY) => `${day}T${time}:00-08:00`;
const NOW = Date.parse(local("10:00"));
const DAY_MS = 86_400_000;
const iso = (ms: number) => new Date(ms).toISOString();

const pbItem = (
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
const insurance = (id: string, pbClientId: string, time: string) =>
  pbItem(id, pbClientId, time, { service: { name: "Insurance Acupuncture" } });

const patient = (n: number) => ({
  id: `p${n}`,
  first_name: `First${n}`,
  last_name: `Last${n}`,
  pb_client_id: `pb-${n}`,
});

const withPolicy = {
  profile: {
    healthInsuranceProfile: { policies: [{ payer: { name: "Aetna" } }] },
  },
};
const withNone = { profile: {} };

const day =
  (items: unknown[], complete = true) =>
  async () => ({
    items,
    complete,
  });

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("loadAppointments", () => {
  it("lists the day in time order with names from our table", async () => {
    const db = fakeSupabase({ patients: [patient(1), patient(2)] });
    const { reply, patientIds } = await loadAppointments(db.client, DAY, NOW, {
      fetchDay: day([
        pbItem("s2", "pb-2", "11:00"),
        pbItem("s1", "pb-1", "09:00"),
      ]),
      memo: createInsuranceMemo(),
    });
    expect(reply.rows.map((r) => r.name)).toEqual([
      "First1 Last1",
      "First2 Last2",
    ]);
    expect(patientIds.sort()).toEqual(["p1", "p2"]);
    expect(reply.day).toBe(DAY);
    expect(reply.today).toBe(DAY);
    expect(reply.fetchedAt).toBe(iso(NOW));
  });

  it("a patient not in our table keeps the name Practice Better sent", async () => {
    const db = fakeSupabase({ patients: [] });
    const { reply, patientIds } = await loadAppointments(db.client, DAY, NOW, {
      fetchDay: day([pbItem("s1", "pb-9", "09:00")]),
      memo: createInsuranceMemo(),
    });
    expect(reply.rows[0].name).toBe("Pb Name");
    expect(reply.rows[0].patientId).toBeNull();
    expect(patientIds).toEqual([]);
  });

  it("asks Practice Better for the day asked, not for today", async () => {
    const db = fakeSupabase({ patients: [] });
    let asked: Date | null = null;
    await loadAppointments(db.client, "2026-12-05", NOW, {
      fetchDay: async (at: Date) => {
        asked = at;
        return { items: [], complete: true };
      },
      memo: createInsuranceMemo(),
    });
    expect(
      asked!.toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" })
    ).toBe("2026-12-05");
  });

  it("Practice Better down -> PracticeBetterUnavailable", async () => {
    const db = fakeSupabase({ patients: [] });
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(
      loadAppointments(db.client, DAY, NOW, {
        fetchDay: async () => {
          throw new Error("PB down");
        },
        memo: createInsuranceMemo(),
      })
    ).rejects.toBeInstanceOf(PracticeBetterUnavailable);
    expect(spy.mock.calls).toEqual([["PB appointments fetch failed"]]);
  });

  it("patients cannot be read -> throws", async () => {
    const db = fakeSupabase(
      { patients: [patient(1)] },
      { onQuery: () => "XX000" }
    );
    await expect(
      loadAppointments(db.client, DAY, NOW, {
        fetchDay: day([pbItem("s1", "pb-1", "09:00")]),
        memo: createInsuranceMemo(),
      })
    ).rejects.toThrow("patients fetch failed");
  });

  it("an incomplete day says so", async () => {
    const db = fakeSupabase({ patients: [] });
    const { reply } = await loadAppointments(db.client, DAY, NOW, {
      fetchDay: day([], false),
      memo: createInsuranceMemo(),
    });
    expect(reply.complete).toBe(false);
  });

  it("looks up insurance only for insurance services", async () => {
    const db = fakeSupabase({ patients: [patient(1), patient(2)] });
    const asked: string[] = [];
    const { reply } = await loadAppointments(db.client, DAY, NOW, {
      fetchDay: day([
        insurance("s1", "pb-1", "09:00"),
        pbItem("s2", "pb-2", "10:00"),
      ]),
      fetchRecord: async (id) => {
        asked.push(id);
        return withPolicy;
      },
      memo: createInsuranceMemo(),
    });
    expect(asked).toEqual(["pb-1"]);
    expect(reply.rows[1].insurance).toBeNull();
  });

  it("one look-up per patient with two insurance appointments", async () => {
    const db = fakeSupabase({ patients: [patient(1)] });
    const asked: string[] = [];
    await loadAppointments(db.client, DAY, NOW, {
      fetchDay: day([
        insurance("s1", "pb-1", "09:00"),
        insurance("s2", "pb-1", "15:00"),
      ]),
      fetchRecord: async (id) => {
        asked.push(id);
        return withPolicy;
      },
      memo: createInsuranceMemo(),
    });
    expect(asked).toEqual(["pb-1"]);
  });

  it("on file / none / could not check", async () => {
    const db = fakeSupabase({ patients: [patient(1), patient(2), patient(3)] });
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { reply } = await loadAppointments(db.client, DAY, NOW, {
      fetchDay: day([
        insurance("s1", "pb-1", "09:00"),
        insurance("s2", "pb-2", "10:00"),
        insurance("s3", "pb-3", "11:00"),
      ]),
      fetchRecord: async (id) => {
        if (id === "pb-1") return withPolicy;
        if (id === "pb-2") return withNone;
        throw new Error("boom");
      },
      memo: createInsuranceMemo(),
    });
    expect(reply.rows.map((r) => r.insurance)).toEqual([
      { status: "on_file", payer: "Aetna" },
      { status: "none", payer: null },
      { status: "unknown", payer: null },
    ]);
    expect(spy).toHaveBeenCalledWith("PB insurance lookup failed");
  });

  it("hands over the list first, insurance still checking, then answers whole", async () => {
    const db = fakeSupabase({ patients: [patient(1), patient(2)] });
    const memo = createInsuranceMemo();
    // pb-1's yes is remembered: known in the first stage already.
    await loadAppointments(db.client, DAY, NOW, {
      fetchDay: day([insurance("s1", "pb-1", "09:00")]),
      fetchRecord: async () => withPolicy,
      memo,
    });
    const first: AppointmentsReply[] = [];
    const { reply } = await loadAppointments(db.client, DAY, NOW, {
      fetchDay: day([
        insurance("s1", "pb-1", "09:00"),
        insurance("s2", "pb-2", "10:00"),
      ]),
      fetchRecord: async () => withNone,
      memo,
      onList: (r) => first.push(structuredClone(r)),
    });
    expect(first).toHaveLength(1);
    expect(first[0].checking).toBe(true);
    expect(first[0].rows.map((r) => r.insurance)).toEqual([
      { status: "on_file", payer: "Aetna" },
      { status: "checking", payer: null },
    ]);
    expect(reply.checking).toBeUndefined();
    expect(reply.rows.map((r) => r.insurance?.status)).toEqual([
      "on_file",
      "none",
    ]);
  });

  it("no first stage when there is nothing to look up", async () => {
    const db = fakeSupabase({ patients: [patient(1)] });
    const onList = vi.fn();
    await loadAppointments(db.client, DAY, NOW, {
      // A group session: no insurance, no package to look for.
      fetchDay: day([{ ...pbItem("s1", "pb-1", "09:00"), clientRecord: null }]),
      fetchRecord: async () => withPolicy,
      memo: createInsuranceMemo(),
      onList,
    });
    expect(onList).not.toHaveBeenCalled();
  });

  it("a record that says nothing is unknown, not none", async () => {
    const db = fakeSupabase({ patients: [patient(1), patient(2)] });
    const { reply } = await loadAppointments(db.client, DAY, NOW, {
      fetchDay: day([
        insurance("s1", "pb-1", "09:00"),
        insurance("s2", "pb-2", "10:00"),
      ]),
      fetchRecord: async (id) => (id === "pb-1" ? null : {}),
      memo: createInsuranceMemo(),
    });
    expect(reply.rows.map((r) => r.insurance?.status)).toEqual([
      "unknown",
      "unknown",
    ]);
  });

  it("remembers yes, asks no again", async () => {
    const db = fakeSupabase({ patients: [patient(1), patient(2)] });
    const memo = createInsuranceMemo();
    const asked: string[] = [];
    let twoHasPolicy = false;
    const deps = {
      fetchDay: day([
        insurance("s1", "pb-1", "09:00"),
        insurance("s2", "pb-2", "10:00"),
      ]),
      fetchRecord: async (id: string) => {
        asked.push(id);
        return id === "pb-1" || twoHasPolicy ? withPolicy : withNone;
      },
      memo,
    };
    const first = await loadAppointments(db.client, DAY, NOW, deps);
    expect(first.reply.rows[1].insurance?.status).toBe("none");
    twoHasPolicy = true;
    const second = await loadAppointments(db.client, DAY, NOW + 1000, deps);
    expect(asked.filter((id) => id === "pb-1")).toHaveLength(1);
    expect(asked.filter((id) => id === "pb-2")).toHaveLength(2);
    expect(second.reply.rows.map((r) => r.insurance)).toEqual([
      { status: "on_file", payer: "Aetna" },
      { status: "on_file", payer: "Aetna" },
    ]);
  });

  it("a remembered yes is not used on another clinic day", async () => {
    const db = fakeSupabase({ patients: [patient(1)] });
    const memo = createInsuranceMemo();
    let count = 0;
    const deps = {
      fetchDay: day([insurance("s1", "pb-1", "09:00")]),
      fetchRecord: async () => {
        count++;
        return withPolicy;
      },
      memo,
    };
    await loadAppointments(db.client, DAY, NOW, deps);
    await loadAppointments(db.client, DAY, NOW + DAY_MS, deps);
    expect(count).toBe(2);
  });

  // Ten insurance patients whose look-ups each take a second: starts are
  // spaced, and never more than four run at once.
  const tenInsurance = () => {
    const patients = Array.from({ length: 10 }, (_, i) => patient(i + 1));
    return {
      db: fakeSupabase({ patients }),
      fetchDay: day(
        patients.map((p, i) =>
          insurance(
            `s${i}`,
            p.pb_client_id,
            `${String(8 + i).padStart(2, "0")}:00`
          )
        )
      ),
    };
  };

  it("never more than four look-ups at once, each started at least 150 ms after the last", async () => {
    expect(INSURANCE_LOOKUPS_AT_ONCE).toBe(4);
    expect(INSURANCE_LOOKUP_SPACING_MS).toBe(150);
    vi.useFakeTimers();
    const { db, fetchDay } = tenInsurance();
    const t0 = Date.now();
    const starts: number[] = [];
    let running = 0;
    let max = 0;
    const load = loadAppointments(db.client, DAY, NOW, {
      fetchDay,
      fetchRecord: () => {
        starts.push(Date.now() - t0);
        running++;
        max = Math.max(max, running);
        return new Promise((resolve) =>
          setTimeout(() => {
            running--;
            resolve(withNone);
          }, 1000)
        );
      },
      memo: createInsuranceMemo(),
    });
    await vi.advanceTimersByTimeAsync(INSURANCE_LOOKUP_BUDGET_MS);
    const { reply } = await load;
    expect(starts).toHaveLength(10);
    // The first starts at once.
    expect(starts[0]).toBe(0);
    for (let i = 1; i < starts.length; i++) {
      expect(starts[i] - starts[i - 1], `start ${i}`).toBeGreaterThanOrEqual(
        INSURANCE_LOOKUP_SPACING_MS
      );
    }
    expect(max).toBe(4);
    expect(reply.rows.map((r) => r.insurance?.status)).toEqual(
      Array(10).fill("none")
    );
    expect(vi.getTimerCount()).toBe(0);
  });

  it("spaces look-ups that answer at once", async () => {
    vi.useFakeTimers();
    const { db, fetchDay } = tenInsurance();
    const t0 = Date.now();
    const starts: number[] = [];
    const load = loadAppointments(db.client, DAY, NOW, {
      fetchDay,
      fetchRecord: async () => {
        starts.push(Date.now() - t0);
        return withPolicy;
      },
      memo: createInsuranceMemo(),
    });
    await vi.advanceTimersByTimeAsync(INSURANCE_LOOKUP_BUDGET_MS);
    await load;
    expect(starts).toEqual(
      Array.from({ length: 10 }, (_, i) => i * INSURANCE_LOOKUP_SPACING_MS)
    );
    expect(vi.getTimerCount()).toBe(0);
  });

  it("starts nothing once the budget is spent, and leaves no wait behind", async () => {
    vi.useFakeTimers();
    const patients = Array.from({ length: 80 }, (_, i) => patient(i + 1));
    const db = fakeSupabase({ patients });
    let started = 0;
    const load = loadAppointments(db.client, DAY, NOW, {
      fetchDay: day(
        patients.map((p, i) =>
          insurance(
            `s${i}`,
            p.pb_client_id,
            `08:${String(i % 60).padStart(2, "0")}`
          )
        )
      ),
      fetchRecord: async () => {
        started++;
        return withPolicy;
      },
      memo: createInsuranceMemo(),
    });
    await vi.advanceTimersByTimeAsync(INSURANCE_LOOKUP_BUDGET_MS);
    const { reply } = await load;
    // 0, 150, ..., 7950 ms: 54 starts inside the budget, then none.
    const inBudget =
      Math.floor(
        (INSURANCE_LOOKUP_BUDGET_MS - 1) / INSURANCE_LOOKUP_SPACING_MS
      ) + 1;
    expect(started).toBe(inBudget);
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(started).toBe(inBudget);
    expect(
      reply.rows.filter((r) => r.insurance?.status === "unknown")
    ).toHaveLength(80 - inBudget);
  });

  it("a look-up that never answers leaves that row unknown and the list still arrives", async () => {
    vi.useFakeTimers();
    const db = fakeSupabase({ patients: [patient(1), patient(2), patient(3)] });
    const load = loadAppointments(db.client, DAY, NOW, {
      fetchDay: day([
        insurance("s1", "pb-1", "09:00"),
        insurance("s2", "pb-2", "10:00"),
        insurance("s3", "pb-3", "11:00"),
      ]),
      fetchRecord: (id) =>
        id === "pb-2" ? new Promise(() => {}) : Promise.resolve(withPolicy),
      memo: createInsuranceMemo(),
    });
    await vi.advanceTimersByTimeAsync(INSURANCE_LOOKUP_BUDGET_MS);
    const { reply } = await load;
    expect(reply.rows.map((r) => r.insurance?.status)).toEqual([
      "on_file",
      "unknown",
      "on_file",
    ]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("leaves no timer behind when every look-up answers", async () => {
    vi.useFakeTimers();
    const db = fakeSupabase({ patients: [patient(1)] });
    await loadAppointments(db.client, DAY, NOW, {
      fetchDay: day([insurance("s1", "pb-1", "09:00")]),
      fetchRecord: async () => withPolicy,
      memo: createInsuranceMemo(),
    });
    expect(vi.getTimerCount()).toBe(0);
  });

  it("writes nothing", async () => {
    const db = fakeSupabase({
      patients: [patient(1)],
      day_schedule_cache: [],
      staff_audit_log: [],
    });
    await loadAppointments(db.client, DAY, NOW, {
      fetchDay: day([insurance("s1", "pb-1", "09:00")]),
      fetchRecord: async () => withPolicy,
      memo: createInsuranceMemo(),
    });
    expect(db.tables.day_schedule_cache).toEqual([]);
    expect(db.tables.staff_audit_log).toEqual([]);
    expect(db.tables.patients).toEqual([patient(1)]);
    expect(db.queries.every((q) => q.kind === "select")).toBe(true);
  });

  it("logs no patient data", async () => {
    const db = fakeSupabase({ patients: [patient(1)] });
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    await loadAppointments(db.client, DAY, NOW, {
      fetchDay: day([insurance("s1", "pb-1", "09:00")]),
      fetchRecord: async () => {
        throw new Error("secret pb-1 First1");
      },
      memo: createInsuranceMemo(),
    });
    expect(spy).toHaveBeenCalled();
    for (const call of spy.mock.calls) {
      expect(call).toHaveLength(1);
      expect([
        "PB appointments fetch failed",
        "PB insurance lookup failed",
      ]).toContain(call[0]);
    }
  });

  describe("the default look-up", () => {
    const five = Array.from({ length: 5 }, (_, i) => patient(i + 1));
    const items = five.map((p, i) =>
      insurance(`s${i}`, p.pb_client_id, `${String(8 + i).padStart(2, "0")}:00`)
    );

    it("one sign-in to Practice Better per load", async () => {
      vi.mocked(getPbToken).mockReset().mockResolvedValue("tok");
      vi.mocked(fetchClientRecord).mockReset().mockResolvedValue({ id: "rec" });
      const db = fakeSupabase({ patients: five });
      await loadAppointments(db.client, DAY, NOW, {
        fetchDay: day(items),
        memo: createInsuranceMemo(),
      });
      expect(getPbToken).toHaveBeenCalledTimes(1);
      expect(fetchClientRecord).toHaveBeenCalledTimes(5);
      expect(fetchActivePackageItems).toHaveBeenLastCalledWith("tok");
      for (const call of vi.mocked(fetchClientRecord).mock.calls) {
        expect(call[1]).toBe("tok");
      }
    });

    it("no patient's appointment, no sign-in", async () => {
      vi.mocked(getPbToken).mockReset();
      vi.mocked(fetchClientRecord).mockReset();
      const db = fakeSupabase({ patients: five });
      await loadAppointments(db.client, DAY, NOW, {
        fetchDay: day([
          { ...pbItem("s1", "pb-1", "09:00"), clientRecord: null },
        ]),
        memo: createInsuranceMemo(),
      });
      expect(getPbToken).not.toHaveBeenCalled();
      expect(fetchClientRecord).not.toHaveBeenCalled();
    });

    it("the sign-in fails", async () => {
      vi.mocked(getPbToken)
        .mockReset()
        .mockRejectedValue(new Error("secret pb-1 token"));
      vi.mocked(fetchClientRecord).mockReset();
      const spy = vi.spyOn(console, "error").mockImplementation(() => {});
      const db = fakeSupabase({ patients: five });
      const { reply } = await loadAppointments(db.client, DAY, NOW, {
        fetchDay: day(items),
        memo: createInsuranceMemo(),
      });
      expect(reply.rows.map((r) => r.insurance?.status)).toEqual(
        Array(5).fill("unknown")
      );
      expect(getPbToken).toHaveBeenCalledTimes(1);
      expect(fetchClientRecord).not.toHaveBeenCalled();
      for (const call of spy.mock.calls) {
        expect([
          ["PB insurance lookup failed"],
          ["PB packages fetch failed"],
        ]).toContainEqual(call);
      }
      expect(spy).toHaveBeenCalled();
    });
  });
});

describe("prepaid visits", () => {
  const pkg = (id: string, pbClientId: string, paid = true) => ({
    id,
    clientRecord: { id: pbClientId },
    paymentStatus: paid ? "paid" : "unpaid",
  });

  it("marks only the sessions a held package lists, and fetches only holders' packages", async () => {
    const db = fakeSupabase({ patients: [patient(1), patient(2)] });
    const asked: string[] = [];
    const { reply } = await loadAppointments(db.client, DAY, NOW, {
      fetchDay: day([
        pbItem("s1", "pb-1", "09:00"),
        pbItem("s2", "pb-1", "10:00"),
        pbItem("s3", "pb-2", "11:00"),
      ]),
      fetchPackages: async () => ({
        items: [pkg("k1", "pb-1"), pkg("k2", "pb-2", false), pkg("k9", "pb-9")],
      }),
      fetchPackage: async (id) => {
        asked.push(id);
        return {
          sessionHistory:
            id === "k1" ? [{ id: "s1" }, { id: "old" }] : [{ id: "s3" }],
        };
      },
      memo: createInsuranceMemo(),
    });
    expect(asked.sort()).toEqual(["k1", "k2"]);
    expect(reply.rows.map((r) => [r.id, r.prepaid])).toEqual([
      ["s1", "paid"],
      ["s2", null],
      ["s3", "unpaid"],
    ]);
  });

  it("a packages read that fails marks nothing and keeps the list", async () => {
    const db = fakeSupabase({ patients: [patient(1)] });
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { reply } = await loadAppointments(db.client, DAY, NOW, {
      fetchDay: day([pbItem("s1", "pb-1", "09:00")]),
      fetchPackages: async () => {
        throw new Error("down");
      },
      fetchPackage: async () => {
        throw new Error("never asked");
      },
      memo: createInsuranceMemo(),
    });
    expect(reply.rows[0].prepaid).toBeNull();
  });

  it("remembers a session's package for the day, but reads paid fresh", async () => {
    const db = fakeSupabase({ patients: [patient(1)] });
    const memo = createInsuranceMemo();
    let fetched = 0;
    const load = (paid: boolean) =>
      loadAppointments(db.client, DAY, NOW, {
        fetchDay: day([pbItem("s1", "pb-1", "09:00")]),
        fetchPackages: async () => ({ items: [pkg("k1", "pb-1", paid)] }),
        fetchPackage: async () => {
          fetched++;
          return { sessionHistory: [{ id: "s1" }] };
        },
        memo,
      });
    expect((await load(false)).reply.rows[0].prepaid).toBe("unpaid");
    expect((await load(true)).reply.rows[0].prepaid).toBe("paid");
    expect(fetched).toBe(1);
  });

  it("shows the list first while packages are being checked", async () => {
    const db = fakeSupabase({ patients: [patient(1)] });
    const stages: AppointmentsReply[] = [];
    await loadAppointments(db.client, DAY, NOW, {
      fetchDay: day([pbItem("s1", "pb-1", "09:00")]),
      fetchPackages: async () => ({ items: [pkg("k1", "pb-1")] }),
      fetchPackage: async () => ({ sessionHistory: [{ id: "s1" }] }),
      memo: createInsuranceMemo(),
      onList: (r) => stages.push(r),
    });
    expect(stages).toHaveLength(1);
    expect(stages[0].checking).toBe(true);
    expect(stages[0].rows[0].prepaid).toBeNull();
  });
});
