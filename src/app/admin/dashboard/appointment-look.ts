// What the Appointments tab says and how it looks, apart from the panel
// (AppointmentsPanel.tsx). Pure.
//
// Only the Paid pill, the insurance flag and a $0 fee (a red row, drawn in
// AppointmentsPanel.tsx) differ from row to row: the owner reads the fee
// down one column, so no row is dimmed or sorted by what it costs or
// whether it is paid.

import type {
  InsuranceStatus,
  PaymentStatus,
  PrepaidStatus,
} from "@/lib/appointments";
import type { AppointmentsReply } from "@/lib/appointments-server";
import type { PillLook } from "../ui/StatusPill";

// The list refreshes itself this often while it is showing, and Refresh
// rests this long after any load (Practice Better allows 10,000 requests
// a day for everything the clinic does).
export const REFRESH_MS = 5 * 60_000;
export const REFRESH_REST_MS = 30_000;
// ‹ › change the day shown at once, but the new day is asked for only this
// long after the LAST press: stepping five days back is one load, not five
// (each asks Practice Better for the day and for every patient with an
// insurance appointment that day, and writes an audit row).
export const DAY_STEP_WAIT_MS = 400;

// Existing tones only: each with its own shape as well as colour. A paid
// visit is green with a check (owner's decision, 2026-12-11); the other two
// are still owed.
const PAYMENT: Record<PaymentStatus, { look: PillLook; label: string }> = {
  paid: { look: { tone: "in-use", mark: "check" }, label: "Paid" },
  partial: { look: { tone: "next", mark: "dot" }, label: "Partly paid" },
  unpaid: { look: { tone: "waiting", mark: "dot" }, label: "Unpaid" },
};

// A visit booked against an active package says so instead (owner's
// request, 2026-12-11: "those don't need to be charged") — blue with a
// check when the package is paid for, the look of unpaid when it is not.
const PREPAID: Record<PrepaidStatus, { look: PillLook; label: string }> = {
  paid: { look: { tone: "called", mark: "check" }, label: "Prepaid (package)" },
  unpaid: { look: { tone: "waiting", mark: "dot" }, label: "Package not paid" },
};

// Practice Better sends "paid" or nothing at all, and the owner asked for
// a yes or no: nothing reads "Not paid", with the look of unpaid.
export function paymentLook(
  status: PaymentStatus | null,
  prepaid: PrepaidStatus | null = null
): {
  look: PillLook;
  label: string;
} {
  if (prepaid) return PREPAID[prepaid];
  return status ? PAYMENT[status] : { ...PAYMENT.unpaid, label: "Not paid" };
}

// Only "none on file" is a pill (the warning, as on a visit nobody
// closed). The payer's name after "On file" is the panel's to add.
export function insuranceLook(status: InsuranceStatus): {
  look: PillLook | null;
  label: string;
} {
  if (status === "none") {
    return {
      look: { tone: "open", mark: "alert" },
      label: "No insurance on file",
    };
  }
  return {
    look: null,
    label:
      status === "on_file"
        ? "On file"
        : status === "checking"
          ? "Checking…"
          : "Could not check",
  };
}

// "14 appointments · 1 without insurance on file · 2 cancelled are not
// shown". It counts rows: a patient booked twice without insurance is two
// appointments that cannot be billed.
export function summaryLine(
  reply: Pick<AppointmentsReply, "rows" | "cancelled">
): string {
  const { rows, cancelled } = reply;
  const parts = [
    rows.length === 0
      ? "No appointments on this day"
      : `${rows.length} appointment${rows.length === 1 ? "" : "s"}`,
  ];
  const none = rows.filter((r) => r.insurance?.status === "none").length;
  if (none > 0) parts.push(`${none} without insurance on file`);
  if (rows.some((r) => r.insurance?.status === "checking"))
    parts.push("checking insurance…");
  if (cancelled > 0) {
    parts.push(
      `${cancelled} cancelled ${cancelled === 1 ? "is" : "are"} not shown`
    );
  }
  return parts.join(" · ");
}
