"use client";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Printer, RefreshCw } from "lucide-react";
import type { Goal } from "@/lib/brief-goals-server";
import type { BriefPerson, BriefReply } from "@/lib/brief-server";
import { leaveDashboard } from "@/lib/staff-login-redirect";
import { readStages } from "@/lib/staged-reply";
import Banner from "../ui/Banner";
import Button from "../ui/Button";
import Panel from "../ui/Panel";
import { Pill } from "../ui/StatusPill";
import { linkClass } from "../ui/styles";
import BriefGoals from "./BriefGoals";
import BriefHerbal from "./BriefHerbal";
import BriefPrint from "./BriefPrint";
import BriefSection, { NoteBox, SectionChip, WRAP } from "./BriefSection";
import {
  clinicTime,
  dayTitle,
  EMPTY_LINE,
  formsLook,
  glanceTiles,
  mergeBrief,
  settledBrief,
  newPatientsSummary,
  printedPatientIds,
  REFRESH_MS,
  REFRESH_REST_MS,
  serviceLine,
  TODAY_INCOMPLETE,
  visitLook,
  visitsSummary,
  type ShownBrief,
} from "./brief-look";

// Dashboard → Daily Brief: what the day holds, read at the start of it,
// standing up — the goals, today at a glance, the new patients and their
// forms, approved visits running out, the open herbal orders. General to
// specific, top to bottom. The look is the owner's approved mockup
// (docs/superpowers/specs/2026-12-07-daily-brief-mockup.html); every word
// of a summary, a tile and a pill comes from brief-look.ts.
//
// Loads when the tab is first opened, then stays mounted. Refreshes by
// itself once it is REFRESH_MS old while this tab is showing and the
// browser tab is visible; Refresh rests REFRESH_REST_MS after any load.
// Only the reply to the latest request is shown, and a refresh never
// blanks the page or moves a row: only "Updated" fades to its new time.

// How often the panel asks itself whether the brief is due a refresh (it
// is refreshed when it is REFRESH_MS old, not on a fixed beat, so a tab
// that comes back after an hour refreshes at once).
const CHECK_MS = 15_000;

// A print is written to the audit log once: a second "about to print"
// within this long (the browser's own Print command right after the
// button, a print preview redrawn) writes nothing more.
const PRINT_ONCE_MS = 2_000;

// What a failed load says: on its own when there is no brief yet
// (`message`), and before "This brief is from 7:42 am." over a brief that
// stays on the page (`updated`).
interface Failure {
  message: string;
  updated: string;
}
const NOT_LOADED: Failure = {
  message: "The brief could not be loaded.",
  updated: "The brief could not be updated.",
};
// The reply came, but neither part of it could be read.
const PB_DOWN: Failure = {
  message: "Practice Better could not be reached.",
  updated: "Practice Better could not be reached.",
};

// Times and days are the clinic's, whatever the computer's clock says.
const clock = (iso: string) => clinicTime(Date.parse(iso));

// One person of New patients or Approved visits: the time, the name, what
// the visit is and with whom, the pills, and then what the pills are about.
function PersonRow({
  person,
  tags,
  children,
}: {
  person: BriefPerson;
  tags: ReactNode;
  children?: ReactNode;
}) {
  const sub = serviceLine(person);
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-x-3.5 gap-y-1 border-t border-ui-line px-[18px] py-3.5 first:border-t-0 min-[761px]:grid-cols-[84px_minmax(0,1fr)]">
      <div className="whitespace-nowrap pt-px text-base font-semibold tabular-nums">
        {clock(person.at)}
      </div>
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
          <span
            className={`min-w-0 text-[17px] font-semibold tracking-[-0.005em] ${WRAP}`}
          >
            {person.name}
          </span>
          {tags}
        </div>
        {sub && (
          <div className={`mt-0.5 text-sm text-ui-text-2 ${WRAP}`}>{sub}</div>
        )}
        {children}
      </div>
    </div>
  );
}

type Today = NonNullable<BriefReply["today"]>;

function NewPatientRow({ row }: { row: Today["newPatients"][number] }) {
  const forms = formsLook(row.forms);
  return (
    <PersonRow
      person={row}
      tags={
        forms.look ? (
          <Pill {...forms.look}>{forms.label}</Pill>
        ) : (
          <span className="text-sm text-ui-text-3">{forms.label}</span>
        )
      }
    >
      {row.forms.status === "missing" && (
        <div className="mt-2 text-[15px]">
          <span className="text-ui-text-3">Sent, not filled in:</span>
          <ul className={`mt-1 list-disc pl-[18px] ${WRAP}`}>
            {row.forms.forms.map((form, i) => (
              <li key={i}>{form}</li>
            ))}
          </ul>
        </div>
      )}
      {row.forms.status === "none_sent" && (
        <p className="mt-2 text-[15px] text-ui-text-3">
          Nothing has been sent to this patient yet.
        </p>
      )}
    </PersonRow>
  );
}

function VisitRow({ row }: { row: Today["visits"][number] }) {
  return (
    <PersonRow
      person={row}
      tags={row.flags.map((flag) => {
        const { look, label } = visitLook(flag);
        return (
          <Pill key={`${flag.scope}-${flag.kind}`} {...look}>
            {label}
          </Pill>
        );
      })}
    >
      {row.internalNotes.length > 0 && (
        <NoteBox
          label="Internal note"
          notes={row.internalNotes}
          className="mt-2"
        />
      )}
    </PersonRow>
  );
}

function Glance({
  reply,
  onOpenAppointments,
}: {
  reply: BriefReply | null;
  onOpenAppointments: () => void;
}) {
  return (
    <BriefSection section="glance" state={reply ? "ok" : "loading"}>
      {reply && (
        <div className="grid grid-cols-2 min-[1100px]:grid-cols-5">
          {glanceTiles(reply).map((tile) => (
            <div
              key={tile.key}
              className="min-w-0 border-t border-ui-line px-[18px] pb-[15px] pt-4 even:border-l [&:nth-child(-n+2)]:border-t-0 min-[1100px]:border-l min-[1100px]:border-t-0 min-[1100px]:first:border-l-0"
            >
              <div className="flex items-start justify-between gap-2">
                <div
                  className={`text-[40px] leading-none tracking-[-0.03em] tabular-nums ${
                    tile.zero ? "font-medium text-ui-text-3" : "font-semibold"
                  }`}
                >
                  {tile.value}
                </div>
                <SectionChip section={tile.key} small />
              </div>
              <div className="mt-2 text-base font-semibold leading-snug">
                {tile.name}
              </div>
              {tile.lines.length > 0 && (
                <div className="mt-[3px] text-sm text-ui-text-2">
                  {tile.lines.map((line) =>
                    line === tile.linkLine ? (
                      <div key={line}>
                        <button
                          type="button"
                          onClick={onOpenAppointments}
                          className={`${linkClass} -mx-1.5 -my-1 text-left`}
                        >
                          {line}
                        </button>
                      </div>
                    ) : (
                      <div key={line} className="mt-px first:mt-0">
                        {line}
                      </div>
                    )
                  )}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </BriefSection>
  );
}

export default function BriefPanel({
  active,
  onOpenAppointments,
}: {
  active: boolean;
  onOpenAppointments: () => void;
}) {
  // What is on the page: the latest reply, with a part kept from an earlier
  // load of the same day when the latest could not read it (mergeBrief).
  const [shown, setShown] = useState<ShownBrief | null>(null);
  const shownRef = useRef<ShownBrief | null>(null);
  const [loading, setLoading] = useState(true);
  // What went wrong with the last load (null = nothing).
  const [failure, setFailure] = useState<Failure | null>(null);
  // Refresh rests after every load (Practice Better's daily allowance).
  const [resting, setResting] = useState(false);
  // Bumped by a pressed Refresh: the goals are read again too.
  const [goalsKey, setGoalsKey] = useState(0);
  // The goals on screen, for the paper: undefined until they have
  // answered, null when they could not be loaded. Print waits for them as
  // well as for the brief, so a print never drops them silently.
  const [goals, setGoals] = useState<Goal[] | null | undefined>(undefined);
  // When the last print was written to the audit log (this computer's clock).
  const lastPrintRef = useRef(0);

  // Only the reply to the latest request is shown.
  const requestRef = useRef(0);
  // When the last load started or finished (this computer's clock, used
  // only to measure how old the brief is).
  const lastLoadRef = useRef(0);
  const restTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined
  );
  // Signed out or locked: nothing more is asked.
  const stoppedRef = useRef(false);

  // A first stage left on screen when the rest never came: what was still
  // being checked is "could not check", never a "checking" that stays.
  const settleChecking = useCallback(() => {
    const current = shownRef.current;
    if (!current?.reply.checking) return;
    const settled = { ...current, reply: settledBrief(current.reply) };
    shownRef.current = settled;
    setShown(settled);
  }, []);

  const load = useCallback(async () => {
    if (stoppedRef.current) return;
    const request = ++requestRef.current;
    lastLoadRef.current = Date.now();
    setLoading(true);
    try {
      const res = await fetch("/api/admin/brief", { cache: "no-store" });
      if (res.status === 401 || res.status === 423) {
        stoppedRef.current = true;
        leaveDashboard(res.status);
        return;
      }
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as {
          error?: string;
        };
        if (request !== requestRef.current) return;
        setFailure(
          data.error ? { ...NOT_LOADED, message: data.error } : NOT_LOADED
        );
        return;
      }
      // The brief may come in two stages: first with forms and insurance
      // "checking", then whole (staged-reply.ts).
      let whole = false as boolean;
      let failed = false as boolean;
      await readStages(res, (value) => {
        if (request !== requestRef.current) return;
        const data = value as Partial<BriefReply>;
        if (typeof data.day !== "string" || !("today" in data)) return;
        // A brief already on screen for this day stays until the whole
        // answer is in: a refresh never turns it back to "checking".
        if (data.checking && shownRef.current?.reply.day === data.day) return;
        const merged = mergeBrief(shownRef.current, data as BriefReply);
        if (merged === "failed") {
          failed = true;
          return;
        }
        whole = !data.checking;
        shownRef.current = merged;
        setShown(merged);
        setFailure(null);
      });
      if (request !== requestRef.current) return;
      if (failed) setFailure(PB_DOWN);
      else if (!whole) {
        settleChecking();
        setFailure(NOT_LOADED);
      }
    } catch {
      if (request !== requestRef.current) return;
      settleChecking();
      setFailure(NOT_LOADED);
    } finally {
      if (request === requestRef.current) {
        lastLoadRef.current = Date.now();
        setLoading(false);
        setResting(true);
        clearTimeout(restTimerRef.current);
        restTimerRef.current = setTimeout(
          () => setResting(false),
          REFRESH_REST_MS
        );
      }
    }
  }, [settleChecking]);

  // The first load, and on leaving the page: a reply that arrives
  // afterwards is dropped, and the rest timer goes.
  useEffect(() => {
    void load();
    const requests = requestRef;
    const restTimer = restTimerRef;
    return () => {
      requests.current++;
      clearTimeout(restTimer.current);
    };
  }, [load]);

  // While this tab is showing and the browser tab is visible: refresh once
  // the brief is REFRESH_MS old — at once on coming back to a stale one.
  // Never while hidden. These refreshes are not "activity" for the
  // dashboard lock: they press nothing. They do not re-read the goals.
  useEffect(() => {
    if (!active) return;
    const refreshIfDue = () => {
      if (stoppedRef.current) return;
      if (document.visibilityState !== "visible") return;
      if (Date.now() - lastLoadRef.current < REFRESH_MS) return;
      void load();
    };
    refreshIfDue();
    const timer = setInterval(refreshIfDue, CHECK_MS);
    document.addEventListener("visibilitychange", refreshIfDue);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refreshIfDue);
    };
  }, [active, load]);

  // The paper (BriefPrint): while this tab is on show with a brief on it
  // and the goals have answered (loaded or failed), <html> carries
  // data-print="brief", so a print — from the Print button or the
  // browser's own Print command — is the brief on paper; and each print is
  // written to the audit log just before it happens. Without the attribute
  // (another tab, no brief yet, goals not yet answered) printing is as it
  // always was.
  // The row is sent and not waited for: the print is never held up or
  // stopped by it, and a refused row (signed out, locked) is left to the
  // page's next request to deal with.
  // Not while the look-ups are still running: the paper is the whole brief.
  const printable =
    active && shown !== null && !shown.reply.checking && goals !== undefined;
  useEffect(() => {
    if (!printable) return;
    const html = document.documentElement;
    html.setAttribute("data-print", "brief");
    const onBeforePrint = () => {
      const current = shownRef.current;
      if (!current) return;
      const now = Date.now();
      if (now - lastPrintRef.current < PRINT_ONCE_MS) return;
      lastPrintRef.current = now;
      fetch("/api/admin/brief/print", {
        method: "POST",
        keepalive: true,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          day: current.reply.day,
          patientIds: printedPatientIds(current.reply),
        }),
      }).catch(() => {});
    };
    window.addEventListener("beforeprint", onBeforePrint);
    return () => {
      window.removeEventListener("beforeprint", onBeforePrint);
      html.removeAttribute("data-print");
    };
  }, [printable]);

  const refresh = () => {
    void load();
    setGoalsKey((key) => key + 1);
  };

  const reply = shown?.reply ?? null;
  const today = reply?.today;
  // Before the first reply every section shows its heading with
  // "Loading…"; after a failed first load (no brief at all) only the
  // message and Try again.
  const showSections = reply !== null || loading || failure === null;
  const todayState = !reply ? "loading" : today === null ? "failed" : "ok";
  const newPatients = today?.newPatients ?? [];
  const visits = today?.visits ?? [];

  return (
    <>
      {/* The screen. Printing the brief hides it and shows the paper. */}
      <div data-print-hide="" className="flex flex-col gap-4">
        <Panel className="flex flex-wrap items-center gap-x-4 gap-y-2 px-[18px] py-3">
          <h2 className="text-[26px] font-semibold leading-tight tracking-[-0.015em]">
            {reply ? dayTitle(reply.day) : "Today"}
          </h2>
          <span
            key={reply?.fetchedAt}
            className="ui-fade-in ml-auto text-[13px] text-ui-text-3"
          >
            {reply && `Updated ${clock(reply.fetchedAt)}`}
          </span>
          <Button
            variant="quiet"
            onClick={refresh}
            disabled={loading || resting}
            aria-label="Refresh the brief"
          >
            <RefreshCw
              aria-hidden
              className={`size-4 ${loading ? "animate-spin motion-reduce:animate-none" : ""}`}
            />
            Refresh
          </Button>
          <Button
            variant="quiet"
            onClick={() => window.print()}
            disabled={!printable}
            aria-label="Print the brief"
          >
            <Printer aria-hidden className="size-4" />
            Print
          </Button>
        </Panel>

        {failure && reply && (
          <Banner tone="error" role="alert">
            {failure.updated} This brief is from {clock(reply.fetchedAt)}.
          </Banner>
        )}
        {failure && !reply && !loading && (
          <div className="flex flex-wrap items-center gap-3">
            <Banner tone="error" role="alert">
              {failure.message}
            </Banner>
            <Button onClick={() => void load()}>Try again</Button>
          </div>
        )}
        {today && !today.complete && (
          <Banner tone="caution">{TODAY_INCOMPLETE}</Banner>
        )}

        <BriefGoals refreshKey={goalsKey} onGoals={setGoals} />

        {showSections && (
          <>
            <Glance reply={reply} onOpenAppointments={onOpenAppointments} />

            <div className="grid items-start gap-4 min-[1100px]:grid-cols-[minmax(0,1.12fr)_minmax(0,1fr)]">
              <div className="flex min-w-0 flex-col gap-4">
                <BriefSection
                  section="newPatients"
                  state={todayState}
                  summary={newPatientsSummary(newPatients)}
                  empty={
                    newPatients.length === 0
                      ? EMPTY_LINE.newPatients
                      : undefined
                  }
                  foot="Anyone whose appointment today is an Initial Visit."
                  onRetry={() => void load()}
                  retrying={loading}
                  keptFrom={shown?.todayFrom ?? null}
                >
                  <div>
                    {newPatients.map((row) => (
                      <NewPatientRow key={row.id} row={row} />
                    ))}
                  </div>
                </BriefSection>

                <BriefSection
                  section="visits"
                  state={todayState}
                  summary={visitsSummary(visits)}
                  empty={visits.length === 0 ? EMPTY_LINE.visits : undefined}
                  foot="Read from the counts in today’s internal notes — “Visit 4/5”, “Annual 23/24”, “Dec Visit 2/2”. A note without a count is not listed."
                  onRetry={() => void load()}
                  retrying={loading}
                  keptFrom={shown?.todayFrom ?? null}
                >
                  <div>
                    {visits.map((row) => (
                      <VisitRow key={row.id} row={row} />
                    ))}
                  </div>
                </BriefSection>
              </div>

              <BriefHerbal
                herbal={reply ? reply.herbal : null}
                loading={!reply}
                onRetry={() => void load()}
                retrying={loading}
                keptFrom={shown?.herbalFrom ?? null}
              />
            </div>
          </>
        )}
      </div>
      {printable && <BriefPrint shown={shown} goals={goals} />}
    </>
  );
}
