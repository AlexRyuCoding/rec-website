import { NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase";
import { recordStaffActionOnce } from "@/lib/audit-server";
import { loadBrief, type BriefReply } from "@/lib/brief-server";
import { stagedReply } from "@/lib/staged-reply";
import { dashboardRoute } from "@/lib/staff-route";

const noStore = { "Cache-Control": "no-store" };

// The dashboard's Daily Brief tab: today's sessions with who is new and
// what their forms and notes say, and the open herbal orders, from
// Practice Better, with names from our patients table.
//
// The reply holds names, internal notes, task text and form names, so no
// cache may keep it, and they go nowhere else: not into the audit row's
// detail, a log line or an error message. A view is written to the staff
// audit log with the patients it listed, at most once per 15 minutes for
// the same person and day (the page refreshes itself). Nothing of it is
// stored. A part Practice Better could not give is null in the reply, not
// an error; when neither part loaded nothing was shown, so no row.
export const GET = dashboardRoute(async (_req, { email: staffEmail }) => {
  const now = Date.now();
  const supabase = createServiceClient();
  // The brief first, while the look-ups run; then the whole answer
  // (staged-reply.ts). Any error comes before the first stage.
  return stagedReply<BriefReply>(
    async (early) => {
      const { reply, patientIds } = await loadBrief(supabase, now, {
        onPartial: early,
      });
      if (reply.today !== null || reply.herbal !== null) {
        await recordStaffActionOnce(
          supabase,
          {
            staffEmail,
            action: "brief_view",
            patientIds,
            detail: reply.day,
          },
          now
        );
      }
      return reply;
    },
    () => {
      // A fixed line only: the error may carry what was being read.
      console.error("brief load failed");
      return NextResponse.json(
        { error: "Database error" },
        { status: 500, headers: noStore }
      );
    }
  );
});
