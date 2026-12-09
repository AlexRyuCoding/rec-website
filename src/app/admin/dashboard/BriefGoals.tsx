"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { Pencil } from "lucide-react";
import { GOAL_MAX, type GoalPeriod } from "@/lib/brief";
import type { Goal } from "@/lib/brief-goals-server";
import { leaveDashboard } from "@/lib/staff-login-redirect";
import Banner from "../ui/Banner";
import Button from "../ui/Button";
import { fieldClass } from "../ui/styles";
import BriefSection, { WRAP } from "./BriefSection";
import {
  GOAL_PERIOD_WORDS,
  goalChangedLine,
  goalLengthLine,
  goalPeriodLabel,
  GOALS_NOT_LOADED,
} from "./brief-look";

// The Daily Brief's three goals — this month, this week, today — written
// by staff and shared by everyone on the dashboard. They load by
// themselves: the brief's own request failing does not touch them, and
// theirs failing touches nothing else.
//
// They are read when the section first shows and again only when the
// brief's Refresh is PRESSED (`refreshKey` changes) — not on the brief's
// automatic refresh. A reply always updates the goals, but never touches an
// open box: what someone is typing lives in `drafts`, which a reply neither
// replaces nor closes — and after Cancel the newest goal shows. A re-read
// that fails leaves the goals on the page and says so quietly.

// "This month" over a goal; "No goal written for this month." for none.
const periodWords = (period: GoalPeriod) => ({
  label: goalPeriodLabel(period),
  none: `No goal written for ${GOAL_PERIOD_WORDS[period]}.`,
});

interface Draft {
  text: string;
  saving: boolean;
  failed: boolean;
}

function GoalEditor({
  period,
  draft,
  onChange,
  onCancel,
  onSave,
}: {
  period: GoalPeriod;
  draft: Draft;
  onChange: (text: string) => void;
  onCancel: () => void;
  onSave: () => void;
}) {
  const boxRef = useRef<HTMLTextAreaElement>(null);
  const lengthLine = goalLengthLine(draft.text.length);
  // Opening the box puts the cursor at the end of the words.
  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    box.focus();
    box.setSelectionRange(box.value.length, box.value.length);
  }, []);

  return (
    <>
      <textarea
        ref={boxRef}
        value={draft.text}
        maxLength={GOAL_MAX}
        // While saving, what is typed would be lost when the save lands.
        readOnly={draft.saving}
        aria-label={`Goal for ${periodWords(period).label.toLowerCase()}`}
        onChange={(e) => onChange(e.target.value)}
        className={`${fieldClass} ui-fade-in min-h-[92px] w-full resize-y text-[17px] leading-snug`}
      />
      {draft.failed && (
        <Banner tone="error" role="alert">
          The goal could not be saved.
        </Banner>
      )}
      <div className="flex min-h-8 flex-wrap items-center justify-between gap-2.5">
        <span className="text-[13px] text-ui-text-3">
          Everyone on the dashboard sees this.
          {/* Its room is kept from the start (hidden until 450 characters),
              so the count appearing never moves Cancel and Save. */}
          <span
            aria-hidden={lengthLine ? undefined : true}
            className={`tabular-nums ${lengthLine ? "" : "invisible"}`}
          >
            {" "}
            · {lengthLine || goalLengthLine(GOAL_MAX - 50)}
          </span>
        </span>
        <span className="flex gap-2">
          <Button size="sm" onClick={onCancel}>
            Cancel
          </Button>
          <Button
            size="sm"
            variant="primary"
            onClick={onSave}
            disabled={draft.saving}
          >
            Save
          </Button>
        </span>
      </div>
    </>
  );
}

export default function BriefGoals({
  refreshKey,
  onGoals,
}: {
  refreshKey: number;
  // Told the goals on screen whenever they change, for the printed brief:
  // the SAVED goals (never what is being typed in an open box); null = they
  // could not be loaded; undefined = no answer yet.
  onGoals?: (goals: Goal[] | null | undefined) => void;
}) {
  const [goals, setGoals] = useState<Goal[] | null>(null);
  // The last read failed (with goals on the page, they stay, and a quiet
  // line says they could not be updated).
  const [failed, setFailed] = useState(false);
  // A read is on its way: Try again waits for it.
  const [reading, setReading] = useState(false);
  // The open boxes, by period.
  const [drafts, setDrafts] = useState<Partial<Record<GoalPeriod, Draft>>>({});
  // Goals just saved: their words fade up once (a new key remounts them).
  const [savedAt, setSavedAt] = useState<Partial<Record<GoalPeriod, number>>>(
    {}
  );

  // The moment the goals were last read or saved: "Changed today, 7:31 am"
  // is said against it.
  const [now, setNow] = useState(0);

  const requestRef = useRef(0);
  // Signed out or locked: nothing more is asked.
  const stoppedRef = useRef(false);
  // Each period's column, to give keyboard focus back to its Edit button
  // when its box closes (Save, Cancel, Escape) — not to <body>.
  const columnsRef = useRef<Partial<Record<GoalPeriod, HTMLDivElement | null>>>(
    {}
  );
  const refocusRef = useRef<GoalPeriod | null>(null);

  const load = useCallback(async () => {
    if (stoppedRef.current) return;
    const request = ++requestRef.current;
    setReading(true);
    try {
      const res = await fetch("/api/admin/brief/goals", { cache: "no-store" });
      if (res.status === 401 || res.status === 423) {
        stoppedRef.current = true;
        leaveDashboard(res.status);
        return;
      }
      const data = (await res.json().catch(() => ({}))) as {
        goals?: Goal[];
      };
      if (request !== requestRef.current) return;
      if (!res.ok || !Array.isArray(data.goals)) {
        setFailed(true);
        return;
      }
      setGoals(data.goals);
      setNow(Date.now());
      setFailed(false);
    } catch {
      if (request !== requestRef.current) return;
      setFailed(true);
    } finally {
      if (request === requestRef.current) setReading(false);
    }
  }, []);

  // Goals on the page stay on the paper when a re-read fails, as they stay
  // on the screen.
  useEffect(() => {
    onGoals?.(goals ?? (failed ? null : undefined));
  }, [goals, failed, onGoals]);

  // On first showing, and on every pressed Refresh of the brief.
  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  // Leaving the page: a reply that arrives afterwards is dropped.
  useEffect(() => {
    const requests = requestRef;
    return () => {
      requests.current++;
    };
  }, []);

  const setDraft = useCallback(
    (period: GoalPeriod, change: Partial<Draft> | null) =>
      setDrafts((all) => {
        const next = { ...all };
        if (change === null) delete next[period];
        else next[period] = { ...(all[period] as Draft), ...change };
        return next;
      }),
    []
  );

  // Closing a box (Save, Cancel, Escape) gives focus back to its Edit /
  // "Write one" button once the box is gone.
  const close = useCallback(
    (period: GoalPeriod) => {
      refocusRef.current = period;
      setDraft(period, null);
    },
    [setDraft]
  );
  useEffect(() => {
    const period = refocusRef.current;
    if (period === null || drafts[period]) return;
    refocusRef.current = null;
    // Only when focus went nowhere with the box: never taken from
    // something else the person has moved on to meanwhile.
    const active = document.activeElement;
    if (active && active !== document.body) return;
    columnsRef.current[period]
      ?.querySelector<HTMLButtonElement>("[data-goal-edit]")
      ?.focus();
  }, [drafts]);

  const edit = (goal: Goal) =>
    setDrafts((all) => ({
      ...all,
      [goal.period]: { text: goal.text, saving: false, failed: false },
    }));

  const save = useCallback(
    async (period: GoalPeriod) => {
      const draft = drafts[period];
      if (!draft || draft.saving) return;
      setDraft(period, { saving: true, failed: false });
      try {
        const res = await fetch("/api/admin/brief/goals", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ period, text: draft.text }),
        });
        if (res.status === 401 || res.status === 423) {
          stoppedRef.current = true;
          leaveDashboard(res.status);
          return;
        }
        const data = (await res.json().catch(() => ({}))) as { goal?: Goal };
        if (!res.ok || !data.goal || data.goal.period !== period) {
          throw new Error("not saved");
        }
        const saved = data.goal;
        setGoals((all) =>
          all ? all.map((g) => (g.period === period ? saved : g)) : all
        );
        const at = Date.now();
        setNow(at);
        setSavedAt((all) => ({ ...all, [period]: at }));
        close(period);
      } catch {
        // The box stays open with what was typed (unless it was cancelled
        // meanwhile).
        setDrafts((all) =>
          all[period]
            ? {
                ...all,
                [period]: { ...all[period], saving: false, failed: true },
              }
            : all
        );
      }
    },
    [drafts, setDraft, close]
  );

  return (
    <BriefSection
      section="goals"
      summary="What we are working toward"
      state={goals ? "ok" : failed ? "failed" : "loading"}
      failedText={GOALS_NOT_LOADED}
      onRetry={() => void load()}
      retrying={reading}
    >
      {goals && failed && (
        <p
          role="status"
          className="border-b border-ui-line px-[18px] py-2.5 text-[13px] text-ui-text-3"
        >
          The goals could not be updated.
        </p>
      )}
      {goals && (
        <div className="grid min-[761px]:grid-cols-3">
          {goals.map((goal) => {
            const words = periodWords(goal.period);
            const draft = drafts[goal.period];
            return (
              <div
                key={goal.period}
                ref={(el) => {
                  columnsRef.current[goal.period] = el;
                }}
                onKeyDown={(e) => {
                  if (e.key === "Escape" && draft) {
                    e.preventDefault();
                    close(goal.period);
                  }
                }}
                className="flex min-w-0 flex-col gap-2 border-t border-ui-line px-[18px] pb-3.5 pt-4 first:border-t-0 min-[761px]:border-l min-[761px]:border-t-0 min-[761px]:first:border-l-0"
              >
                <span className="text-[13px] font-semibold uppercase tracking-[0.08em] text-ui-text-3">
                  <b className="font-bold text-ui-st-complete">Goal</b> ·{" "}
                  {words.label}
                </span>
                {draft ? (
                  <GoalEditor
                    period={goal.period}
                    draft={draft}
                    onChange={(text) => setDraft(goal.period, { text })}
                    onCancel={() => close(goal.period)}
                    onSave={() => void save(goal.period)}
                  />
                ) : (
                  <>
                    <p
                      key={savedAt[goal.period] ?? 0}
                      className={`flex-1 whitespace-pre-line text-[19px] leading-[1.35] tracking-[-0.005em] ${WRAP} ${
                        goal.text ? "font-medium" : "font-normal text-ui-text-3"
                      } ${savedAt[goal.period] ? "ui-settle" : ""}`}
                    >
                      {goal.text || words.none}
                    </p>
                    <div className="flex min-h-8 items-center justify-between gap-2.5">
                      <span className="text-[13px] text-ui-text-3">
                        {goalChangedLine(goal, now)}
                      </span>
                      <Button
                        size="sm"
                        data-goal-edit=""
                        onClick={() => edit(goal)}
                      >
                        <Pencil aria-hidden className="size-4" />
                        {goal.text ? "Edit" : "Write one"}
                        <span className="sr-only">
                          {" "}
                          — the goal for {words.label.toLowerCase()}
                        </span>
                      </Button>
                    </div>
                  </>
                )}
              </div>
            );
          })}
        </div>
      )}
    </BriefSection>
  );
}
