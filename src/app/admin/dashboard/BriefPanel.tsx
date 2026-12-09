"use client";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { RefreshCw } from "lucide-react";
import type { BriefPerson, BriefReply } from "@/lib/brief-server";
import { CLINIC_TZ } from "@/lib/clinic-time";
import { leaveDashboard } from "@/lib/staff-login-redirect";
import Banner from "../ui/Banner";
import Button from "../ui/Button";
import Panel from "../ui/Panel";
import { Pill } from "../ui/StatusPill";
import { linkClass } from "../ui/styles";
import BriefGoals from "./BriefGoals";
import BriefHerbal from "./BriefHerbal";
import BriefSection, { SectionChip } from "./BriefSection";
import {
  formsLook,
  glanceTiles,
  mergeBrief,
  newPatientsSummary,
  REFRESH_MS,
  REFRESH_REST_MS,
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
const clock = (iso: string) =>
  new Date(iso)
    .toLocaleTimeString("en-US", {
      hour: "numeric",
      minute: "2-digit",
      timeZone: CLINIC_TZ,
    })
    .replace(/\s/g, " ")
    .toLowerCase();

// A YYYY-MM-DD clinic day as "Monday, December 7" — read as that calendar
// day, so it cannot slip a day in another timezone.
const dayTitle = (day: string) => {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d, 12)).toLocaleDateString("en-US", {
    timeZone: "UTC",
    weekday: "long",
    month: "long",
    day: "numeric",
  });
};

// A note is read whole, and a long unbroken string wraps instead of
// pushing the page sideways.
const WRAP = "break-words [overflow-wrap:anywhere]";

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
  const sub = [person.service, person.practitioner]
    .filter((part): part is string => !!part)
    .join(" · ");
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
        <div className="mt-2 rounded-r-md border-l-[3px] border-ui-line-strong bg-ui-panel-2 px-3 py-2 text-[15px]">
          <span className="mb-0.5 block text-[13px] font-semibold uppercase tracking-[0.06em] text-ui-text-3">
            Internal note
          </span>
          {row.internalNotes.map((note, i) => (
            <p
              key={i}
              className={`whitespace-pre-wrap ${WRAP} ${
                i > 0 ? "mt-2 border-t border-ui-line pt-2" : ""
              }`}
            >
              {note}
            </p>
          ))}
        </div>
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
                    tile.link === "appointments" &&
                    line === "See it in Appointments" ? (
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
      const data = (await res.json().catch(() => ({}))) as Partial<
        BriefReply & { error: string }
      >;
      if (request !== requestRef.current) return;
      if (!res.ok || typeof data.day !== "string" || !("today" in data)) {
        setFailure(
          data.error ? { ...NOT_LOADED, message: data.error } : NOT_LOADED
        );
        return;
      }
      const merged = mergeBrief(shownRef.current, data as BriefReply);
      if (merged === "failed") {
        setFailure(PB_DOWN);
        return;
      }
      shownRef.current = merged;
      setShown(merged);
      setFailure(null);
    } catch {
      if (request !== requestRef.current) return;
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
  }, []);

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
    <div className="flex flex-col gap-4">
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
        <Banner tone="caution">
          Today has more appointments than could be read. Some may be missing
          from this brief.
        </Banner>
      )}

      <BriefGoals refreshKey={goalsKey} />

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
                    ? "No new patients today."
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
                empty={
                  visits.length === 0
                    ? "Nobody today is on a last approved visit or the one before it."
                    : undefined
                }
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
  );
}
