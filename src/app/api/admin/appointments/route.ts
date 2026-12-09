import { NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase";
import { recordStaffActionOnce } from "@/lib/audit-server";
import { parseDay } from "@/lib/appointments";
import {
  loadAppointments,
  PracticeBetterUnavailable,
  type AppointmentsReply,
} from "@/lib/appointments-server";
import { stagedReply } from "@/lib/staged-reply";
import { dashboardRoute } from "@/lib/staff-route";

const noStore = { "Cache-Control": "no-store" };

// The dashboard's Appointments tab: one clinic day's appointments from
// Practice Better, with names from our patients table, the fee, payment
// status, insurance on file and internal notes (?day=YYYY-MM-DD; no day =
// the clinic's today).
//
// The reply holds fees, notes and insurers, so no cache may keep it, and
// they go nowhere else: not into the audit row, a log line or an error
// message. A view is written to the staff audit log with the patients it
// listed, at most once per 15 minutes for the same person and day (the
// page refreshes itself). The day may travel in the address: it is not
// patient information.
export const GET = dashboardRoute(async (req, { email: staffEmail }) => {
  const now = Date.now();
  const day = parseDay(new URL(req.url).searchParams.get("day"), now);
  if (!day) {
    return NextResponse.json(
      { error: "day must be a date (YYYY-MM-DD)" },
      { status: 400, headers: noStore }
    );
  }

  const supabase = createServiceClient();
  // The list first, while the insurance look-ups run; then the whole
  // answer (staged-reply.ts). Any error comes before the list.
  return stagedReply<AppointmentsReply>(
    async (early) => {
      const loaded = await loadAppointments(supabase, day, now, {
        onList: early,
      });
      await recordStaffActionOnce(
        supabase,
        {
          staffEmail,
          action: "appointments_view",
          patientIds: loaded.patientIds,
          detail: day,
        },
        now
      );
      return loaded.reply;
    },
    (e) => {
      if (e instanceof PracticeBetterUnavailable) {
        return NextResponse.json(
          { error: "Practice Better could not be reached." },
          { status: 502, headers: noStore }
        );
      }
      // A fixed line only: the error may carry what was being read.
      console.error("appointments load failed");
      return NextResponse.json(
        { error: "Database error" },
        { status: 500, headers: noStore }
      );
    }
  );
});
