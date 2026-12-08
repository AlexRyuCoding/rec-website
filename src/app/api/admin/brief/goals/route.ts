import { NextResponse } from "next/server";
import { GOAL_PERIODS, cleanGoalText, type GoalPeriod } from "@/lib/brief";
import { readGoals, saveGoal } from "@/lib/brief-goals-server";
import { errorLabel } from "@/lib/error-label";
import { dashboardRoute } from "@/lib/staff-route";
import { createServiceClient } from "@/lib/supabase";

export const dynamic = "force-dynamic";

// The Daily Brief's three goals (month, week, today), shared by everyone
// on the dashboard. No audit row: they hold no patient information. The
// staff email is stored, never sent back.

const databaseError = (error: unknown) => {
  console.error("brief goals failed", errorLabel(error));
  return NextResponse.json({ error: "Database error" }, { status: 500 });
};

export const GET = dashboardRoute(async () => {
  try {
    const goals = await readGoals(createServiceClient(), Date.now());
    return NextResponse.json({ goals });
  } catch (error) {
    return databaseError(error);
  }
});

export const PUT = dashboardRoute(async (req, staff) => {
  const body: unknown = await req.json().catch(() => null);
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return NextResponse.json({ error: "Bad request" }, { status: 400 });
  }
  const { period, text } = body as { period?: unknown; text?: unknown };
  if (!GOAL_PERIODS.includes(period as GoalPeriod)) {
    return NextResponse.json({ error: "Unknown goal" }, { status: 400 });
  }
  const cleaned = cleanGoalText(text);
  if (cleaned === null) {
    return NextResponse.json(
      { error: "A goal is at most 500 characters." },
      { status: 400 }
    );
  }
  try {
    const goal = await saveGoal(
      createServiceClient(),
      period as GoalPeriod,
      cleaned,
      staff.email,
      Date.now()
    );
    return NextResponse.json({ goal });
  } catch (error) {
    return databaseError(error);
  }
});
