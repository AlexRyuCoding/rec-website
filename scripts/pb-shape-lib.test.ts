import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

// The library is plain CommonJS (the script that uses it runs under node
// with no build step), so it is loaded the way node loads it.
const require = createRequire(import.meta.url);
const lib = require("./pb-shape-lib.js") as {
  summarizeShape: (input: {
    sessions: unknown[];
    singleSession: unknown;
    records: { ok: boolean; record: unknown }[];
  }) => string[];
  COPAY_PATTERN: RegExp;
  isInsuranceServiceName: (name: unknown) => boolean;
};
const { summarizeShape, COPAY_PATTERN, isInsuranceServiceName } = lib;

const SENTINEL_RECORD = {
  name: "SENTINEL-NAME",
  profile: {
    healthInsuranceProfile: {
      policies: [
        { payer: { name: "SENTINEL-PAYER" }, memberId: "SENTINEL-MEMBER" },
      ],
    },
  },
};

const sessions: Record<string, unknown>[] = [
  {
    id: "SENTINEL-ID-1",
    sessionDate: "SENTINEL-DATE",
    service: { name: "Insurance SENTINEL-SVC" },
    consultant: { name: "SENTINEL-NAME" },
    clientRecord: SENTINEL_RECORD,
    fee: { amount: 987654, currency: "USD" },
    paymentStatus: "SENTINEL-PAID",
    internalNotesHistory: [{ text: "SENTINEL COPAY $987654" }],
    notes: "SENTINEL-BOOKING <b>",
    confirmationStatus: "SENTINEL-CONF",
    sessionNotes: { name: "SENTINEL-CHART" },
  },
  {
    id: "SENTINEL-ID-2",
    sessionDate: "SENTINEL-DATE",
    service: { name: "Insurance SENTINEL-SVC" },
    clientRecord: { name: "SENTINEL-NAME" },
    fee: { amount: 0, currency: "USD" },
    internalNotesHistory: [{ text: "a" }, { text: "b" }],
    notes: "SENTINEL COPAY $987654",
  },
  {
    id: "SENTINEL-ID-3",
    sessionDate: "SENTINEL-DATE",
    service: { name: "Regular SENTINEL-SVC" },
    notes: null,
  },
];

const records = [
  { ok: true, record: SENTINEL_RECORD },
  {
    ok: true,
    record: {
      name: "SENTINEL-NAME",
      profile: { healthInsuranceProfile: null },
    },
  },
  // Only at the top level, where the design does not expect it.
  { ok: true, record: { name: "SENTINEL-NAME", healthInsuranceProfile: {} } },
  { ok: false, record: null },
];

const text = (input: Parameters<typeof summarizeShape>[0]) =>
  summarizeShape(input).join("\n");

describe("summarizeShape", () => {
  it("prints counts and type names only, never a value", () => {
    const out = text({ sessions, singleSession: sessions[0], records });
    expect(out).not.toMatch(/SENTINEL/);
    expect(out).not.toMatch(/987654/);
    expect(summarizeShape({ sessions, singleSession: null, records })[0]).toBe(
      "Practice Better shape check — counts only, no values"
    );
  });

  it("counts presence and type per field", () => {
    const lines = summarizeShape({
      sessions,
      singleSession: null,
      records: [],
    });
    for (const f of [
      "fee",
      "paymentStatus",
      "internalNotesHistory",
      "notes",
      "confirmationStatus",
      "clientRecord",
      "service",
      "consultant",
      "sessionDate",
    ]) {
      expect(lines.some((l) => l.startsWith(`${f}  `))).toBe(true);
    }
    const fee = lines.find((l) => l.startsWith("fee  "))!;
    expect(fee).toContain("2/3");
    expect(fee).toContain("object");
    expect(lines.find((l) => l.startsWith("notes  "))).toMatch(/null/);
  });

  it("counts fee kinds, split by insurance service and by a co-pay in a note", () => {
    const out = text({ sessions, singleSession: null, records: [] });
    expect(out).toContain("fee kinds, all: absent 1 | zero 1 | above zero 1");
    expect(out).toContain(
      "fee kinds, insurance services: absent 0 | zero 1 | above zero 1"
    );
    // The sentinel amount above has six digits, so it is not a co-pay.
    expect(out).toContain("co-pay found in a note: 0");
    const withCopay = [
      { ...sessions[0], internalNotesHistory: [{ text: "copay $10" }] },
      { ...sessions[1], notes: "CoPay: 20" },
      sessions[2],
    ];
    const split = text({
      sessions: withCopay,
      singleSession: null,
      records: [],
    });
    expect(split).toContain("co-pay found in a note: 2");
    expect(split).toContain(
      "fee kinds, sessions with a co-pay in a note: absent 0 | zero 1 | above zero 1"
    );
  });

  it("counts internal notes per session", () => {
    const html = [...sessions];
    html[2] = { ...sessions[2], internalNotesHistory: [] };
    const out = text({ sessions: html, singleSession: null, records: [] });
    expect(out).toContain(
      "internal notes per session: none 1 | one 1 | several 1"
    );
    expect(out).toContain('notes containing "<": 1');
  });

  it("says whether the client record inside a session carries insurance", () => {
    const out = text({ sessions, singleSession: null, records: [] });
    expect(out).toContain("client record inside a session: 2 of 3 sessions");
    expect(out).toContain(
      "  profile.healthInsuranceProfile: absent 1 | null 0 | present 1"
    );
    expect(out).toContain(
      "  healthInsuranceProfile at the record's top level: absent 2 | null 0 | present 0"
    );
    expect(out).toContain("  policies: none 1 | one 1 | several 0");
    expect(out).toContain("  policy has payer name: 1/1");
    // A null profile is not "present".
    const nullProfile = text({
      sessions: [
        { clientRecord: { profile: { healthInsuranceProfile: null } } },
      ],
      singleSession: null,
      records: [],
    });
    expect(nullProfile).toContain(
      "  profile.healthInsuranceProfile: absent 0 | null 1 | present 0"
    );
  });

  it("counts fetched records", () => {
    const out = text({ sessions, singleSession: null, records });
    expect(out).toContain(
      "  profile.healthInsuranceProfile: absent 1 | null 1 | present 1"
    );
    expect(out).toContain(
      "  healthInsuranceProfile at the record's top level: absent 2 | null 0 | present 1"
    );
    expect(out).toContain("policies: none 2 | one 1 | several 0");
    expect(out).toContain("could not be fetched 1");
    expect(out).toContain("policy has payer name: 1/1");
    expect(out).toContain("could not be fetched 1");
  });

  it("compares the single session with the list", () => {
    const out = text({ sessions, singleSession: sessions[0], records: [] });
    for (const f of ["fee", "paymentStatus", "internalNotesHistory", "notes"]) {
      expect(out).toMatch(new RegExp(`single session has ${f}: yes`));
    }
    const thin = text({ sessions, singleSession: { id: "x" }, records: [] });
    expect(thin).toMatch(/single session has fee: no/);
    expect(text({ sessions, singleSession: null, records: [] })).toContain(
      "single session: not fetched"
    );
  });

  it("counts cancelled sessions and leaves them out of the rest", () => {
    const out = text({
      sessions: [
        ...sessions,
        { cancelled: true, fee: { amount: 5 } },
        { cancelled: true },
      ],
      singleSession: null,
      records: [],
    });
    expect(out).toContain(
      "sessions: 5 (cancelled 2, without a client record 1)"
    );
    expect(out).toContain("fee kinds, all: absent 1 | zero 1 | above zero 1");
  });

  it("survives junk", () => {
    expect(() =>
      summarizeShape({
        sessions: [null, 7, "x", {}],
        singleSession: 5,
        records: [{ ok: true, record: 3 }, null as never],
      })
    ).not.toThrow();
  });

  it("never lets a field name from the data into the output", () => {
    const out = text({
      sessions: [{ "SENTINEL-KEY": 1, fee: { "SENTINEL-FEEKEY": 1 } }],
      singleSession: { "SENTINEL-KEY": 1 },
      records: [
        {
          ok: true,
          record: {
            "SENTINEL-KEY": 1,
            profile: { healthInsuranceProfile: { "SENTINEL-KEY": [] } },
            healthInsuranceProfile: { "SENTINEL-KEY": [] },
          },
        },
      ],
    });
    expect(out).not.toMatch(/SENTINEL/);
  });
});

describe("COPAY_PATTERN", () => {
  const first = (s: string) => s.match(COPAY_PATTERN)?.[1];
  it("captures the first amount after copay", () => {
    expect(
      first("Dr. Bob XX | COPAY $10 | Visit 4/5 | Expires 12/10/2026")
    ).toBe("10");
    expect(first("Copay: 10.50")).toBe("10.50");
    expect(first("co-pay $0")).toBe("0");
    expect(first("co pay 25")).toBe("25");
  });
  it("does not match without an amount", () => {
    for (const s of ["copay waived", "No copay", "Visit 4/5", "COPAY: N/A"]) {
      expect(COPAY_PATTERN.test(s)).toBe(false);
    }
  });
});

describe("isInsuranceServiceName", () => {
  it("is true when the name begins with Insurance", () => {
    for (const n of [
      "Insurance 🏥 Follow Up Visit",
      "Insurance 🟢🏥 Initial Visit",
      "insurance follow up",
    ]) {
      expect(isInsuranceServiceName(n)).toBe(true);
    }
  });
  it("is false otherwise", () => {
    for (const n of [
      "Worker's Compensation 👷⚠️ Initial Visit",
      "Personal Injury 🚗💥 Follow Up Visit",
      "Regular 🚪 Follow Up Visit",
      "Uninsured visit",
      null,
    ]) {
      expect(isInsuranceServiceName(n)).toBe(false);
    }
  });
});
