import { describe, expect, it } from "vitest";
import type { AppointmentRow, InsuranceStatus } from "@/lib/appointments";
import {
  DAY_STEP_WAIT_MS,
  insuranceLook,
  paymentLook,
  REFRESH_MS,
  REFRESH_REST_MS,
  summaryLine,
} from "./appointment-look";

function row(insurance: InsuranceStatus | null, id = "s1"): AppointmentRow {
  return {
    id,
    at: "2026-12-07T17:00:00.000Z",
    patientId: "p1",
    name: "Ann Licater",
    group: false,
    service: insurance ? "Insurance 🏥 Follow Up Visit" : "Acupuncture",
    practitioner: "Dr. Jay Ryu",
    fee: { cents: 1000, fromNote: false },
    paymentStatus: null,
    prepaid: null,
    noShow: false,
    insurance: insurance ? { status: insurance, payer: null } : null,
    internalNotes: [],
    bookingNote: null,
  };
}

const rows = (n: number, none = 0) =>
  Array.from({ length: n }, (_, i) => row(i < none ? "none" : null, `s${i}`));

describe("timing", () => {
  // ‹ › pressed five times quickly asks Practice Better once, for the day
  // landed on: the request waits this long after the LAST press.
  it("waits 400 ms after the last day step before asking", () => {
    expect(DAY_STEP_WAIT_MS).toBe(400);
    expect(REFRESH_MS).toBe(5 * 60_000);
    expect(REFRESH_REST_MS).toBe(30_000);
  });
});

describe("paymentLook", () => {
  // Shape as well as colour, like every status on the dashboard.
  it("gives the three payment statuses three different looks", () => {
    const tones = (["paid", "partial", "unpaid"] as const).map(
      (s) => paymentLook(s).look.tone
    );
    expect(new Set(tones).size).toBe(3);
    expect(paymentLook("paid")).toEqual({
      look: { tone: "in-use", mark: "check" },
      label: "Paid",
    });
    expect(paymentLook("partial")).toEqual({
      look: { tone: "next", mark: "dot" },
      label: "Partly paid",
    });
    expect(paymentLook("unpaid")).toEqual({
      look: { tone: "waiting", mark: "dot" },
      label: "Unpaid",
    });
  });

  // Practice Better sends "paid" or nothing; the owner asked for a yes or
  // no, so nothing reads "Not paid" and looks like unpaid.
  it("reads no status as Not paid, with the look of unpaid", () => {
    expect(paymentLook(null)).toEqual({
      look: paymentLook("unpaid").look,
      label: "Not paid",
    });
  });

  // A visit in a package says so, whatever the visit's own status: a paid
  // package is nothing owed, an unpaid one is still owed.
  it("a visit in a package reads Prepaid, or Package not paid", () => {
    expect(paymentLook(null, "paid")).toEqual({
      look: { tone: "called", mark: "check" },
      label: "Prepaid (package)",
    });
    expect(paymentLook("paid", "unpaid")).toEqual({
      look: paymentLook("unpaid").look,
      label: "Package not paid",
    });
    expect(paymentLook(null, "paid").look).not.toEqual(
      paymentLook("paid").look
    );
  });
});

describe("insuranceLook", () => {
  it("flags none on file with a warning pill", () => {
    expect(insuranceLook("none")).toEqual({
      look: { tone: "open", mark: "alert" },
      label: "No insurance on file",
    });
  });

  it("writes the other two answers as plain words", () => {
    expect(insuranceLook("on_file")).toEqual({ look: null, label: "On file" });
    expect(insuranceLook("unknown")).toEqual({
      look: null,
      label: "Could not check",
    });
  });

  it("a look-up still running is plain words, never the warning", () => {
    expect(insuranceLook("checking")).toEqual({
      look: null,
      label: "Checking…",
    });
  });
});

describe("summaryLine", () => {
  it("says how many, how many lack insurance, and how many were cancelled", () => {
    expect(summaryLine({ rows: rows(14, 1), cancelled: 2 })).toBe(
      "14 appointments · 1 without insurance on file · 2 cancelled are not shown"
    );
  });

  it("leaves out what is zero", () => {
    expect(summaryLine({ rows: rows(14), cancelled: 0 })).toBe(
      "14 appointments"
    );
    expect(summaryLine({ rows: rows(1), cancelled: 0 })).toBe("1 appointment");
    expect(summaryLine({ rows: rows(3), cancelled: 1 })).toBe(
      "3 appointments · 1 cancelled is not shown"
    );
  });

  it("says insurance is still being checked", () => {
    expect(
      summaryLine({ rows: [row("checking"), row("none", "s2")], cancelled: 0 })
    ).toBe(
      "2 appointments · 1 without insurance on file · checking insurance…"
    );
  });

  it("says when the day is empty", () => {
    expect(summaryLine({ rows: [], cancelled: 0 })).toBe(
      "No appointments on this day"
    );
    expect(summaryLine({ rows: [], cancelled: 2 })).toBe(
      "No appointments on this day · 2 cancelled are not shown"
    );
    expect(summaryLine({ rows: [], cancelled: 1 })).toBe(
      "No appointments on this day · 1 cancelled is not shown"
    );
  });

  // It counts rows, not patients: each of the two appointments needs the
  // insurance before it can be billed.
  it("counts two appointments of one patient twice", () => {
    const twice = [row("none", "a"), row("none", "b"), row(null, "c")];
    expect(summaryLine({ rows: twice, cancelled: 0 })).toBe(
      "3 appointments · 2 without insurance on file"
    );
  });

  it("does not count on file or could not check", () => {
    const mixed = [row("on_file", "a"), row("unknown", "b")];
    expect(summaryLine({ rows: mixed, cancelled: 0 })).toBe("2 appointments");
  });
});
