import { NextResponse } from "next/server";
import { stepDay } from "@/lib/appointments";
import { recordStaffAction } from "@/lib/audit-server";
import { clinicDayBounds } from "@/lib/practice-better";
import { dashboardRoute } from "@/lib/staff-route";
import { createServiceClient } from "@/lib/supabase";

export const dynamic = "force-dynamic";

// A print of the Daily Brief: the open page on paper, with names, notes
// and balances, outside the dashboard's lock. The page calls this as the
// browser is about to print, and every print is written to the staff
// audit log, with the day and the patients on the page, every time.
//
// The patients come from the page, so they are only as good as what the
// browser sent: the authoritative record of who was SHOWN is the
// brief_view row the server wrote when the brief was loaded. Nothing else
// is stored, nothing is logged here, and Practice Better is not asked.
// The audit log fails open, so the reply is 200 also when the row could
// not be written.

const MAX_IDS = 300;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const badRequest = () =>
  NextResponse.json({ error: "Bad request" }, { status: 400 });

export const POST = dashboardRoute(async (req, { email: staffEmail }) => {
  const body: unknown = await req.json().catch(() => null);
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return badRequest();
  }
  const { day, patientIds } = body as { day?: unknown; patientIds?: unknown };

  const today = clinicDayBounds(new Date()).day;
  if (
    typeof day !== "string" ||
    (day !== today && day !== stepDay(today, -1))
  ) {
    return badRequest();
  }
  if (
    !Array.isArray(patientIds) ||
    patientIds.length > MAX_IDS ||
    !patientIds.every((id) => typeof id === "string" && UUID.test(id))
  ) {
    return badRequest();
  }
  const ids = [
    ...new Set((patientIds as string[]).map((id) => id.toLowerCase())),
  ];

  await recordStaffAction(createServiceClient(), {
    staffEmail,
    action: "brief_print",
    patientIds: ids,
    detail: day,
  });
  return NextResponse.json({ ok: true });
});
