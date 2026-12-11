import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { CLINIC_TZ } from "./clinic-time";
import {
  DAY_RANGE,
  appointmentRows,
  clinicNoon,
  copayFromNote,
  feeShown,
  formatMoney,
  insuranceFromRecord,
  isInsuranceService,
  noteText,
  packageSessionIds,
  parseDay,
  parsePbAppointments,
  parsePbPackages,
  shownName,
  stepDay,
  type DayAppointment,
  type InsuranceFound,
  type KnownPatient,
} from "./appointments";

// The shape check script is plain CommonJS; it is loaded the way node loads it.
const require = createRequire(import.meta.url);
const lib = require("../../scripts/pb-shape-lib.js") as {
  COPAY_PATTERN: RegExp;
  isInsuranceServiceName: (name: unknown) => boolean;
};

const DAY = "2026-12-07";
const clinicDay = (d: Date) =>
  d.toLocaleDateString("en-CA", { timeZone: CLINIC_TZ });

const session = (over: Record<string, unknown> = {}) => ({
  id: "s1",
  sessionDate: "2026-12-07T18:00:00Z",
  clientRecord: {
    id: "pb1",
    profile: { firstName: "Ann", lastName: "Licater" },
  },
  ...over,
});

describe("parsePbAppointments", () => {
  it("reads a full session", () => {
    const { appointments } = parsePbAppointments(
      [
        session({
          fee: { amount: 1000, currency: "USD" },
          paymentStatus: "unpaid",
          service: { name: "Insurance Follow Up" },
          consultant: { profile: { firstName: "Jay", lastName: "Ryu" } },
          notes: " hi ",
        }),
      ],
      DAY
    );
    expect(appointments).toEqual([
      {
        id: "s1",
        at: "2026-12-07T18:00:00.000Z",
        pbClientId: "pb1",
        pbName: "Ann Licater",
        service: "Insurance Follow Up",
        practitioner: "Jay Ryu",
        feeCents: 1000,
        paymentStatus: "unpaid",
        noShow: false,
        internalNotes: [],
        bookingNote: "hi",
      },
    ]);
  });

  it("lists internal notes newest first and drops blank or non-string entries", () => {
    const { appointments } = parsePbAppointments(
      [
        session({
          internalNotesHistory: [
            { notes: "old" },
            { notes: "  " },
            { notes: 5 },
            null,
            { notes: "new" },
          ],
        }),
      ],
      DAY
    );
    expect(appointments[0].internalNotes).toEqual(["new", "old"]);
  });

  it("reads notes as plain text, so the co-pay in a tagged note is found", () => {
    const { appointments } = parsePbAppointments(
      [
        session({
          internalNotesHistory: [
            { notes: "<p>old</p>" },
            { notes: "<p>COPAY&nbsp;$10</p><p>Visit 4/5</p>" },
            { notes: "<p></p>" },
          ],
          notes: "a<br>b",
          fee: { amount: 0 },
        }),
      ],
      DAY
    );
    expect(appointments[0].internalNotes).toEqual([
      "COPAY $10\nVisit 4/5",
      "old",
    ]);
    expect(appointments[0].bookingNote).toBe("a\nb");
    const row = appointmentRows(appointments, [], new Map())[0];
    expect(row.fee).toEqual({ cents: 1000, fromNote: true });

    const bold = parsePbAppointments(
      [
        session({
          internalNotesHistory: [{ notes: "<p>COPAY <b>$10</b></p>" }],
          fee: { amount: 0 },
        }),
      ],
      DAY
    ).appointments;
    expect(appointmentRows(bold, [], new Map())[0].fee).toEqual({
      cents: 1000,
      fromNote: true,
    });
  });

  it("loses the odd field, not the row", () => {
    for (const fee of ["ten", { amount: -5 }, { amount: "10" }]) {
      const { appointments } = parsePbAppointments([session({ fee })], DAY);
      expect(appointments).toHaveLength(1);
      expect(appointments[0].feeCents).toBeNull();
    }
    const odd = parsePbAppointments(
      [session({ paymentStatus: "comped", internalNotesHistory: "x" })],
      DAY
    ).appointments[0];
    expect(odd.paymentStatus).toBeNull();
    expect(odd.internalNotes).toEqual([]);
  });

  it("keeps a fee of zero: zero is a fee, absent is not", () => {
    const zero = parsePbAppointments([session({ fee: { amount: 0 } })], DAY);
    expect(zero.appointments[0].feeCents).toBe(0);
    const none = parsePbAppointments([session()], DAY);
    expect(none.appointments[0].feeCents).toBeNull();
  });

  it("leaves out cancelled sessions and counts them", () => {
    const out = parsePbAppointments(
      [
        session({ id: "a" }),
        session({ id: "b", cancelled: true }),
        session({ id: "c" }),
        session({ id: "d", cancelled: true }),
        session({ id: "e" }),
      ],
      DAY
    );
    expect(out.cancelled).toBe(2);
    expect(out.appointments).toHaveLength(3);
  });

  it("marks a no-show", () => {
    const { appointments } = parsePbAppointments(
      [session({ confirmationStatus: "noshow" })],
      DAY
    );
    expect(appointments[0].noShow).toBe(true);
  });

  it("reads a no-show however the status is written", () => {
    for (const status of [
      "noshow",
      "no-show",
      "No Show",
      "no_show",
      " NOSHOW ",
    ]) {
      const { appointments } = parsePbAppointments(
        [session({ confirmationStatus: status })],
        DAY
      );
      expect(appointments[0].noShow, status).toBe(true);
    }
    for (const status of ["confirmed", "show", "no", 5, null]) {
      const { appointments } = parsePbAppointments(
        [session({ confirmationStatus: status })],
        DAY
      );
      expect(appointments[0].noShow, String(status)).toBe(false);
    }
  });

  it("leaves out and counts a session whose status says cancelled", () => {
    const out = parsePbAppointments(
      [
        session({ id: "a", confirmationStatus: "cancelled" }),
        session({ id: "b", confirmationStatus: " Canceled " }),
        session({ id: "c", confirmationStatus: "CANCELLED", cancelled: false }),
        session({ id: "d", confirmationStatus: "confirmed" }),
        session({ id: "e", cancelled: true, confirmationStatus: "confirmed" }),
      ],
      DAY
    );
    expect(out.cancelled).toBe(4);
    expect(out.appointments.map((a) => a.id)).toEqual(["d"]);
  });

  it("reads the payment status trimmed and in any capitals", () => {
    const status = (value: unknown) =>
      parsePbAppointments([session({ paymentStatus: value })], DAY)
        .appointments[0].paymentStatus;
    expect(status("Paid")).toBe("paid");
    expect(status(" paid ")).toBe("paid");
    expect(status("UNPAID")).toBe("unpaid");
    expect(status(" Partial")).toBe("partial");
    for (const odd of ["comped", "paid in full", "", 1, null, undefined]) {
      expect(status(odd), String(odd)).toBeNull();
    }
  });

  it("keeps a session with no client record as a group session", () => {
    const { appointments } = parsePbAppointments(
      [session({ clientRecord: undefined })],
      DAY
    );
    expect(appointments).toHaveLength(1);
    expect(appointments[0].pbClientId).toBeNull();
    expect(appointments[0].pbName).toBeNull();
  });

  it("drops a session with no date, a bad date or another clinic day, without counting it as cancelled", () => {
    const out = parsePbAppointments(
      [
        session({ id: "a", sessionDate: undefined }),
        session({ id: "b", sessionDate: "not a date" }),
        session({ id: "c", sessionDate: "2026-12-09T18:00:00Z" }),
        session({
          id: "d",
          sessionDate: "2026-12-09T18:00:00Z",
          cancelled: true,
        }),
      ],
      DAY
    );
    expect(out).toEqual({ appointments: [], cancelled: 0 });
  });

  it("puts 11:30 pm clinic time on its own clinic day, not the UTC one", () => {
    const late = [session({ sessionDate: "2026-12-08T07:30:00Z" })];
    expect(parsePbAppointments(late, "2026-12-07").appointments).toHaveLength(
      1
    );
    expect(parsePbAppointments(late, "2026-12-08").appointments).toHaveLength(
      0
    );
  });

  it("sorts by time, then by id", () => {
    const { appointments } = parsePbAppointments(
      [
        session({ id: "b", sessionDate: "2026-12-07T18:00:00Z" }),
        session({ id: "c", sessionDate: "2026-12-07T17:00:00Z" }),
        session({ id: "a", sessionDate: "2026-12-07T18:00:00Z" }),
      ],
      DAY
    );
    expect(appointments.map((a) => a.id)).toEqual(["c", "a", "b"]);
  });

  it("never copies sessionNotes", () => {
    const out = parsePbAppointments(
      [session({ sessionNotes: { name: "CHART" } })],
      DAY
    );
    expect(JSON.stringify(out)).not.toContain("CHART");
  });

  it("survives junk", () => {
    for (const junk of [null, "x", [null, 3]]) {
      expect(parsePbAppointments(junk, DAY)).toEqual({
        appointments: [],
        cancelled: 0,
      });
    }
  });
});

describe("noteText", () => {
  it("turns paragraphs into lines", () => {
    expect(noteText("<p>COPAY $10</p><p>Visit 4/5</p>")).toBe(
      "COPAY $10\nVisit 4/5"
    );
  });
  it("turns a break into a line", () => {
    expect(noteText("a<br>b")).toBe("a\nb");
  });
  it("decodes entities after the tags are removed", () => {
    expect(noteText("Tom &amp; Ann &lt;3")).toBe("Tom & Ann <3");
  });
  it("squeezes blank runs to one blank line and trims each line", () => {
    expect(noteText("  a \n\n\n b  ")).toBe("a\n\nb");
  });
  it("answers null for nothing to read", () => {
    for (const raw of ["", "   ", "<p></p>", 7]) {
      expect(noteText(raw)).toBeNull();
    }
  });
  it("returns a long note whole", () => {
    const long = "x".repeat(5000);
    expect(noteText(long)).toBe(long);
  });
  it("keeps typed angle brackets that are not tags", () => {
    expect(noteText("BP <120, copay $20, weight >150")).toBe(
      "BP <120, copay $20, weight >150"
    );
    expect(copayFromNote(noteText("BP <120, copay $20, weight >150")!)).toBe(
      2000
    );
    expect(noteText("a -> b")).toBe("a -> b");
    expect(noteText("x < y and y > z")).toBe("x < y and y > z");
  });
  it("still removes real tags, opening block tags making no extra lines", () => {
    expect(noteText("<div>a</div><div>b</div>")).toBe("a\nb");
    expect(noteText("<li>a</li><li>b</li>")).toBe("a\nb");
    expect(noteText('<span class="x">a</span> <B>b</B>')).toBe("a b");
    expect(noteText("a<br/>b<BR />c")).toBe("a\nb\nc");
  });
  it("decodes the apostrophe and the numbered no-break space", () => {
    expect(noteText("it&apos;s")).toBe("it's");
    expect(noteText("it&#x27;s")).toBe("it's");
    expect(noteText("it&#39;s")).toBe("it's");
    expect(noteText("a&#160;b")).toBe("a b");
  });
});

const COPAY_CASES: [string, number | null][] = [
  ["Dr. Bob XX | COPAY $10 | Visit 4/5 | Expires 12/10/2026", 1000],
  ["Copay: 10.50", 1050],
  ["co-pay $0", 0],
  ["co pay 25", 2500],
  ["copay waived", null],
  ["No copay", null],
  ["Visit 4/5", null],
  ["COPAY: N/A", null],
  ["", null],
  ["COPAY $10, Visit 4/5", 1000],
  ["Copay $10.", 1000],
  ["COPAY $10 | Visit 4/5", 1000],
  ["copay 20%", null],
  ["copay 4/5 visits", null],
  ["COPAY 12/10/2026", null],
  ["COPAY $1,000", null],
  ["COPAY $ 20", 2000],
  ["copay 12.5%", null],
  ["copay 10.50%", null],
  ["COPAY 12.10.2026", null],
  ["COPAY $10.505", null],
  ["COPAY $10/visit", 1000],
  ["COPAY $10 - paid", 1000],
];
const INSURANCE_CASES: [string | null, boolean][] = [
  ["Insurance 🏥 Follow Up Visit", true],
  ["Insurance 🟢🏥 Initial Visit", true],
  ["insurance follow up", true],
  ["Worker's Compensation 👷⚠️ Initial Visit", false],
  ["Personal Injury 🚗💥 Follow Up Visit", false],
  ["Regular 🚪 Follow Up Visit", false],
  ["Uninsured visit", false],
  [null, false],
];

describe("copayFromNote", () => {
  it("reads the first amount after copay, in cents", () => {
    for (const [note, cents] of COPAY_CASES) {
      expect(copayFromNote(note), note).toBe(cents);
    }
  });
});

describe("isInsuranceService", () => {
  it("is true only for a name that begins with Insurance", () => {
    for (const [name, yes] of INSURANCE_CASES) {
      expect(isInsuranceService(name), String(name)).toBe(yes);
    }
  });
});

describe("agreement with the shape check script", () => {
  it("copies its co-pay pattern and its insurance rule", () => {
    for (const [note, cents] of COPAY_CASES) {
      const m = note.match(lib.COPAY_PATTERN);
      expect(m === null ? null : Math.round(Number(m[1]) * 100), note).toBe(
        cents
      );
    }
    for (const [name, yes] of INSURANCE_CASES) {
      expect(lib.isInsuranceServiceName(name), String(name)).toBe(yes);
      expect(isInsuranceService(name), String(name)).toBe(yes);
    }
  });

  it("holds the co-pay pattern character for character", () => {
    const literal = (file: string) => {
      const source = readFileSync(new URL(file, import.meta.url), "utf8");
      const m = /const COPAY_PATTERN =\s*(\/.+\/[a-z]*);/.exec(source);
      return m?.[1];
    };
    const ours = literal("./appointments.ts");
    expect(ours).toBeDefined();
    expect(literal("../../scripts/pb-shape-lib.js")).toBe(ours);
    expect(String(lib.COPAY_PATTERN)).toBe(ours);
  });
});

describe("feeShown", () => {
  it("shows the fee first when there is one", () => {
    expect(feeShown(1000, ["COPAY $25"])).toEqual({
      cents: 1000,
      fromNote: false,
    });
  });
  it("falls back to the note when the fee is zero", () => {
    expect(feeShown(0, ["COPAY $10"])).toEqual({ cents: 1000, fromNote: true });
  });
  it("falls back to the note when no fee was sent", () => {
    expect(feeShown(null, ["COPAY $10"])).toEqual({
      cents: 1000,
      fromNote: true,
    });
  });
  it("takes the newest note that has a co-pay", () => {
    expect(feeShown(0, ["running late", "COPAY $10"])).toEqual({
      cents: 1000,
      fromNote: true,
    });
  });
  it("lets the newest note win", () => {
    expect(feeShown(0, ["COPAY $15", "COPAY $10"]).cents).toBe(1500);
  });
  it("reads a co-pay of zero as zero", () => {
    expect(feeShown(0, ["COPAY $0"])).toEqual({ cents: 0, fromNote: true });
  });
  it("keeps zero as zero and unknown as unknown when no note helps", () => {
    expect(feeShown(0, [])).toEqual({ cents: 0, fromNote: false });
    expect(feeShown(null, [])).toEqual({ cents: null, fromNote: false });
  });
});

describe("formatMoney", () => {
  it("shows cents only when they are not zero", () => {
    expect(formatMoney(1000)).toBe("$10");
    expect(formatMoney(1050)).toBe("$10.50");
    expect(formatMoney(0)).toBe("$0");
    expect(formatMoney(11250)).toBe("$112.50");
    expect(formatMoney(100000)).toBe("$1,000");
  });
});

describe("insuranceFromRecord", () => {
  const withPolicies = (policies: unknown) => ({
    profile: { healthInsuranceProfile: { policies } },
  });
  it("names the payer of a policy", () => {
    expect(
      insuranceFromRecord(withPolicies([{ payer: { name: "Aetna" } }]))
    ).toEqual({ onFile: true, payer: "Aetna" });
  });
  it("joins several payers and allows a policy with no payer name", () => {
    expect(
      insuranceFromRecord(
        withPolicies([{ payer: { name: "Aetna" } }, { payer: { name: "VSP" } }])
      )
    ).toEqual({ onFile: true, payer: "Aetna, VSP" });
    expect(insuranceFromRecord(withPolicies([{}]))).toEqual({
      onFile: true,
      payer: null,
    });
  });
  it("says none on file when the record carries no policy", () => {
    const none = { onFile: false, payer: null };
    expect(insuranceFromRecord(withPolicies([]))).toEqual(none);
    expect(insuranceFromRecord(withPolicies(null))).toEqual(none);
    expect(
      insuranceFromRecord({ profile: { healthInsuranceProfile: null } })
    ).toEqual(none);
    expect(insuranceFromRecord({ profile: {} })).toEqual(none);
  });
  it("answers null when the record does not say", () => {
    for (const rec of [null, {}, { profile: "x" }]) {
      expect(insuranceFromRecord(rec)).toBeNull();
    }
  });
  it("answers null, not none, for a field of the wrong type", () => {
    for (const rec of [
      { profile: { healthInsuranceProfile: "x" } },
      { profile: { healthInsuranceProfile: 5 } },
      { profile: { healthInsuranceProfile: [] } },
      withPolicies("x"),
      withPolicies({}),
      withPolicies(3),
    ]) {
      expect(insuranceFromRecord(rec), JSON.stringify(rec)).toBeNull();
    }
  });
  it("counts only policies that are objects", () => {
    for (const policies of [[null], ["x", 4], [[]], [null, "Aetna"]]) {
      expect(
        insuranceFromRecord(withPolicies(policies)),
        JSON.stringify(policies)
      ).toBeNull();
    }
    expect(
      insuranceFromRecord(withPolicies([null, { payer: { name: "Aetna" } }]))
    ).toEqual({ onFile: true, payer: "Aetna" });
  });
  it("says none when the profile has no policies key", () => {
    expect(
      insuranceFromRecord({ profile: { healthInsuranceProfile: {} } })
    ).toEqual({ onFile: false, payer: null });
  });
  it("names each payer once", () => {
    expect(
      insuranceFromRecord(
        withPolicies([
          { payer: { name: "Aetna" } },
          { payer: { name: "Aetna" } },
          { payer: { name: "VSP" } },
        ])
      )
    ).toEqual({ onFile: true, payer: "Aetna, VSP" });
  });
});

describe("appointmentRows", () => {
  const appt = (over: Partial<DayAppointment> = {}): DayAppointment => ({
    id: "s1",
    at: "2026-12-07T18:00:00.000Z",
    pbClientId: "pb1",
    pbName: "Pb Name",
    service: null,
    practitioner: null,
    feeCents: null,
    paymentStatus: null,
    noShow: false,
    internalNotes: [],
    bookingNote: null,
    ...over,
  });
  const ann: KnownPatient = {
    id: "p1",
    first_name: "Ann",
    last_name: "Licater",
    pb_client_id: "pb1",
  };
  const none = new Map<string, InsuranceFound>();

  it("names the patient from our table, then Practice Better, then admits it has none", () => {
    expect(appointmentRows([appt()], [ann], none)[0]).toMatchObject({
      name: "Ann Licater",
      patientId: "p1",
      group: false,
    });
    expect(appointmentRows([appt()], [], none)[0]).toMatchObject({
      name: "Pb Name",
      patientId: null,
    });
    expect(appointmentRows([appt({ pbName: null })], [], none)[0].name).toBe(
      "Name not available"
    );
  });

  it("marks a session found in a package, never a group session", () => {
    const prepaid = new Map([
      ["s1", "paid" as const],
      ["g1", "paid" as const],
    ]);
    const rows = appointmentRows(
      [appt(), appt({ id: "g1", pbClientId: null }), appt({ id: "s2" })],
      [ann],
      none,
      new Set(),
      prepaid
    );
    expect(rows.map((r) => r.prepaid)).toEqual(["paid", null, null]);
  });

  it("calls a group session a group session", () => {
    expect(
      appointmentRows(
        [appt({ pbClientId: null, pbName: null })],
        [ann],
        none
      )[0]
    ).toMatchObject({ name: "Group session", group: true, patientId: null });
  });

  it("shows no fee for a group session, whatever Practice Better sent", () => {
    for (const over of [
      { feeCents: 2500 },
      { feeCents: 0, internalNotes: ["COPAY $10"] },
      { feeCents: null },
    ]) {
      expect(
        appointmentRows(
          [appt({ pbClientId: null, pbName: null, ...over })],
          [],
          none
        )[0].fee,
        JSON.stringify(over)
      ).toEqual({ cents: null, fromNote: false });
    }
  });

  it("has insurance only for an insurance service", () => {
    expect(
      appointmentRows([appt({ service: "Regular Visit" })], [ann], none)[0]
        .insurance
    ).toBeNull();
    const ins = (map: Map<string, InsuranceFound>) =>
      appointmentRows([appt({ service: "Insurance Visit" })], [ann], map)[0]
        .insurance;
    expect(ins(new Map([["pb1", { onFile: true, payer: "Aetna" }]]))).toEqual({
      status: "on_file",
      payer: "Aetna",
    });
    expect(ins(new Map([["pb1", { onFile: false, payer: null }]]))).toEqual({
      status: "none",
      payer: null,
    });
    expect(ins(none)).toEqual({ status: "unknown", payer: null });
  });

  it("gives a patient with two appointments two rows", () => {
    const rows = appointmentRows(
      [appt({ id: "a" }), appt({ id: "b" })],
      [ann],
      none
    );
    expect(rows.map((r) => r.id)).toEqual(["a", "b"]);
  });

  it("shows the fee of that appointment's own notes", () => {
    const rows = appointmentRows(
      [
        appt({ id: "a", feeCents: 0, internalNotes: ["COPAY $10"] }),
        appt({ id: "b", feeCents: 0, internalNotes: [] }),
      ],
      [ann],
      none
    );
    expect(rows[0].fee).toEqual({ cents: 1000, fromNote: true });
    expect(rows[1].fee).toEqual({ cents: 0, fromNote: false });
  });
});

describe("parseDay", () => {
  const NOW = Date.parse("2026-12-07T18:00:00Z"); // 10:00 in the clinic
  it("uses the clinic's today when no day is asked for", () => {
    expect(parseDay(null, NOW)).toBe("2026-12-07");
    expect(parseDay(null, Date.parse("2026-12-08T07:30:00Z"))).toBe(
      "2026-12-07"
    );
  });
  it("accepts a real day in range", () => {
    expect(parseDay("2026-12-06", NOW)).toBe("2026-12-06");
  });
  it("refuses what is not a usable day", () => {
    for (const bad of ["2026-02-30", "12/07/2026", "2026-12-7", ""]) {
      expect(parseDay(bad, NOW), bad).toBeNull();
    }
  });
  it("refuses a day past the range", () => {
    expect(DAY_RANGE).toBe(366);
    expect(parseDay("2026-12-07", NOW)).toBe("2026-12-07");
    expect(parseDay(stepDay("2026-12-07", 367), NOW)).toBeNull();
    expect(parseDay(stepDay("2026-12-07", -367), NOW)).toBeNull();
    expect(parseDay(stepDay("2026-12-07", 366), NOW)).not.toBeNull();
  });
});

describe("stepDay", () => {
  it("steps whole calendar days", () => {
    expect(stepDay("2026-12-07", 1)).toBe("2026-12-08");
    expect(stepDay("2026-12-31", 1)).toBe("2027-01-01");
    expect(stepDay("2027-03-14", 1)).toBe("2027-03-15");
    expect(stepDay("2027-11-07", 1)).toBe("2027-11-08");
    expect(stepDay("2026-03-01", -1)).toBe("2026-02-28");
  });
});

describe("clinicNoon", () => {
  it("falls inside the clinic day", () => {
    expect(clinicDay(clinicNoon("2026-12-07"))).toBe("2026-12-07");
    expect(clinicDay(clinicNoon("2027-03-14"))).toBe("2027-03-14");
  });
});

describe("shownName", () => {
  const ours = {
    id: "p1",
    first_name: "Ann",
    last_name: "Lee",
    pb_client_id: "pb1",
  };
  it("is our name, else the first other name there, else Name not available", () => {
    expect(shownName(ours, "Pb Name")).toBe("Ann Lee");
    expect(shownName({ ...ours, last_name: null }, "Pb Name")).toBe("Ann");
    expect(shownName(undefined, "Pb Name", "Title Name")).toBe("Pb Name");
    expect(shownName(undefined, null, "Title Name")).toBe("Title Name");
    expect(
      shownName({ ...ours, first_name: null, last_name: null }, null)
    ).toBe("Name not available");
    expect(shownName(undefined)).toBe("Name not available");
  });
});

describe("parsePbPackages", () => {
  it("keeps id, holder and whether it is paid; drops what it cannot read", () => {
    expect(
      parsePbPackages([
        { id: "k1", clientRecord: { id: "pb1" }, paymentStatus: "paid" },
        { id: "k2", clientRecord: { id: "pb2" }, paymentStatus: "partial" },
        { id: "k3", clientRecord: { id: "pb3" }, fee: { amount: 0 } },
        { id: "k4", clientRecord: { id: "pb4" }, paymentStatus: null },
        { id: "k5", clientRecord: { id: "pb5" }, expired: true },
        {
          id: "k6",
          clientRecord: { id: "pb6" },
          confirmationStatus: "cancelled",
        },
        { id: "k7" },
        { clientRecord: { id: "pb8" } },
        "nope",
      ])
    ).toEqual([
      { id: "k1", pbClientId: "pb1", paid: true },
      { id: "k2", pbClientId: "pb2", paid: false },
      { id: "k3", pbClientId: "pb3", paid: true },
      { id: "k4", pbClientId: "pb4", paid: false },
    ]);
    expect(parsePbPackages(null)).toEqual([]);
  });
});

describe("packageSessionIds", () => {
  it("lists the ids in sessionHistory, and nothing for an odd shape", () => {
    expect(
      packageSessionIds({
        sessionHistory: [{ id: "s1" }, {}, { id: 3 }, { id: "s2" }],
      })
    ).toEqual(["s1", "s2"]);
    expect(packageSessionIds({ sessionHistory: "s1" })).toEqual([]);
    expect(packageSessionIds(null)).toEqual([]);
  });
});
