import type { SupabaseClient } from "@supabase/supabase-js";
import { GOAL_PERIODS, goalIsStale, type GoalPeriod } from "@/lib/brief";

// The Daily Brief's three written goals (migration 0024). The only thing
// the Brief stores. They hold no patient information.
export const GOALS_TABLE = "brief_goals";

export interface Goal {
  period: GoalPeriod;
  text: string;
  updatedAt: string | null;
  stale: boolean;
}

// Always three, in GOAL_PERIODS order; a period never written is empty.
// Throws on a database error.
export async function readGoals(
  supabase: SupabaseClient,
  nowMs: number
): Promise<Goal[]> {
  const { data, error } = await supabase
    .from(GOALS_TABLE)
    .select("period, body, updated_at");
  if (error) throw error;
  const rows = (data ?? []) as {
    period: string;
    body: string | null;
    updated_at: string | null;
  }[];
  return GOAL_PERIODS.map((period) => {
    const row = rows.find((r) => r.period === period);
    const updatedAt = row?.updated_at ?? null;
    return {
      period,
      text: row?.body ?? "",
      updatedAt,
      stale: goalIsStale(period, updatedAt, nowMs),
    };
  });
}

// `text` is already cleaned (cleanGoalText). Empty text clears the goal
// and keeps the row. Throws on a database error.
export async function saveGoal(
  supabase: SupabaseClient,
  period: GoalPeriod,
  text: string,
  staffEmail: string,
  nowMs: number
): Promise<Goal> {
  const updatedAt = new Date(nowMs).toISOString();
  const { error } = await supabase.from(GOALS_TABLE).upsert(
    {
      period,
      body: text,
      updated_at: updatedAt,
      updated_by: staffEmail.toLowerCase(),
    },
    { onConflict: "period" }
  );
  if (error) throw error;
  return {
    period,
    text,
    updatedAt,
    stale: goalIsStale(period, updatedAt, nowMs),
  };
}
