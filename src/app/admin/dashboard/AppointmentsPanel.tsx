"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { readStages } from "@/lib/staged-reply";
import { ChevronLeft, ChevronRight, RefreshCw } from "lucide-react";
import {
  AppointmentRow,
  clinicNoon,
  DAY_RANGE,
  formatMoney,
  stepDay,
} from "@/lib/appointments";
import type { AppointmentsReply } from "@/lib/appointments-server";
import { CLINIC_TZ } from "@/lib/clinic-time";
import { leaveDashboard } from "@/lib/staff-login-redirect";
import Banner from "../ui/Banner";
import Button from "../ui/Button";
import Panel from "../ui/Panel";
import { Pill } from "../ui/StatusPill";
import { tableClass, tdClass, thClass, trClass } from "../ui/styles";
import Tag from "../ui/Tag";
import {
  DAY_STEP_WAIT_MS,
  insuranceLook,
  paymentLook,
  REFRESH_MS,
  REFRESH_REST_MS,
  summaryLine,
} from "./appointment-look";

// How often the panel asks itself whether the list is due a refresh. The
// list is refreshed when it is REFRESH_MS old, not on a fixed beat, so a
// tab that comes back after an hour refreshes at once.
const CHECK_MS = 15_000;

// Times and days are the clinic's, whatever the computer's clock is set to.
const clock = (iso: string) =>
  new Date(iso)
    .toLocaleTimeString("en-US", {
      hour: "numeric",
      minute: "2-digit",
      timeZone: CLINIC_TZ,
    })
    .toLowerCase();
const dayLabel = (day: string) =>
  clinicNoon(day).toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    timeZone: CLINIC_TZ,
  });

interface Failure {
  // 502: Practice Better did not answer.
  unreachable: boolean;
  message: string;
}

// A note is read whole: it wraps inside its column, and a long link in it
// may break anywhere rather than push the table off the page
// (overflow-wrap: break-word would still let it widen the column).
const NOTE = "whitespace-pre-wrap [overflow-wrap:anywhere]";

// One appointment. Every row is drawn the same way, whatever it costs and
// whether it is paid, except a fee of exactly $0: that row is tinted red
// and its fee is red and bold, so it is obvious to skip (owner's request,
// 2026-12-21). "—" (fee not sent) is not $0 and is not tinted.
//
// A long note would take all the spare width and squeeze the name and the
// service to a word a line. So, at every window width, the name and the
// service keep a width of their own ("Insurance 🏥 Follow Up Visit" in two
// lines at most) and the notes may not grow past a reading width. The
// widths sit on a block INSIDE each cell: that is what a table column
// respects in every browser. If the table then needs more room than the
// window has, its own box scrolls sideways — never the page.
function Row({ row }: { row: AppointmentRow }) {
  const paid = paymentLook(row.paymentStatus, row.prepaid);
  const insurance = row.insurance && insuranceLook(row.insurance.status);
  const zeroFee = row.fee.cents === 0;
  // Not trClass's hover on a $0 row: it would grey the red out under the
  // pointer (two td backgrounds; the hover one wins).
  const rowClass = zeroFee
    ? "[&:last-child>td]:border-b-0 [&>td]:bg-ui-st-overtime-bg"
    : trClass;
  return (
    <tr className={`${rowClass} align-top`}>
      <td
        className={`${tdClass} whitespace-nowrap tabular-nums text-ui-text-2`}
      >
        {clock(row.at)}
      </td>
      <td className={tdClass}>
        <div className="min-w-[6.5rem] font-semibold">{row.name}</div>
        {row.noShow && <Tag className="mt-1">No-show</Tag>}
      </td>
      <td className={tdClass}>
        <div className="min-w-[8rem]">{row.service ?? "—"}</div>
        {row.practitioner && (
          <div className="text-ui-text-2">{row.practitioner}</div>
        )}
        {row.bookingNote && (
          <div className={`mt-1 text-[13px] text-ui-text-2 ${NOTE}`}>
            Booking note: {row.bookingNote}
          </div>
        )}
      </td>
      <td className={`${tdClass} text-right tabular-nums`}>
        {row.fee.cents === null ? (
          "—"
        ) : (
          <>
            <span
              className={`whitespace-nowrap ${zeroFee ? "font-semibold text-ui-st-overtime" : ""}`}
            >
              {formatMoney(row.fee.cents)}
            </span>
            {row.fee.fromNote && (
              <>
                {" "}
                <span className="whitespace-nowrap text-ui-text-2">
                  (from note)
                </span>
              </>
            )}
          </>
        )}
      </td>
      <td className={`${tdClass} whitespace-nowrap`}>
        {row.group ? "—" : <Pill {...paid.look}>{paid.label}</Pill>}
      </td>
      <td className={tdClass}>
        {row.insurance && insurance ? (
          insurance.look ? (
            <Pill {...insurance.look}>{insurance.label}</Pill>
          ) : row.insurance.status === "on_file" ? (
            row.insurance.payer ? (
              `${insurance.label} · ${row.insurance.payer}`
            ) : (
              insurance.label
            )
          ) : (
            <span className="text-ui-text-3">{insurance.label}</span>
          )
        ) : null}
      </td>
      <td className={tdClass}>
        <div className="min-w-[9rem] max-w-[36rem] xl:min-w-[16rem]">
          {row.internalNotes.map((note, i) => (
            <p
              key={i}
              className={`${NOTE} ${i > 0 ? "mt-2 border-t border-ui-line pt-2" : ""}`}
            >
              {note}
            </p>
          ))}
        </div>
      </td>
    </tr>
  );
}

// A first stage left on screen when the rest never came: what was still
// being checked is "Could not check", never a "Checking…" that stays.
function withoutChecking(
  list: AppointmentsReply | null
): AppointmentsReply | null {
  if (!list?.checking) return list;
  return {
    ...list,
    checking: undefined,
    rows: list.rows.map((r) =>
      r.insurance?.status === "checking"
        ? { ...r, insurance: { status: "unknown", payer: null } }
        : r
    ),
  };
}

// Dashboard → Appointments: one clinic day's appointments from Practice
// Better — fee, paid, insurance on file and internal notes beside each —
// so "who pays what today" is read in one look. `active` is false while
// another tab is showing; the list then stops refreshing itself.
export default function AppointmentsPanel({ active }: { active: boolean }) {
  // The day asked for; null = the clinic's today (as the server counts it),
  // which is also what the list follows past midnight.
  const [asked, setAsked] = useState<string | null>(null);
  // The list on screen — always for the day asked for.
  const [list, setList] = useState<AppointmentsReply | null>(null);
  const [today, setToday] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [failure, setFailure] = useState<Failure | null>(null);
  // Refresh rests after every load (Practice Better's daily allowance).
  const [resting, setResting] = useState(false);

  const askedRef = useRef<string | null>(null);
  // Whether a list for the day asked for is on screen.
  const listShownRef = useRef(false);
  // Only the reply to the latest request is shown: a slow answer for the
  // day that was open before must not replace the one now open.
  const requestRef = useRef(0);
  // When the last load started or finished (this computer's clock, used
  // only to measure how old the list is).
  const lastLoadRef = useRef(0);
  const restTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined
  );
  // Signed out or locked: nothing more is asked.
  const stoppedRef = useRef(false);
  // A day step waiting to be asked for (DAY_STEP_WAIT_MS after the last
  // press of ‹ or ›).
  const stepTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined
  );

  const load = useCallback(async () => {
    // Any load asks for the day now chosen, so a step still waiting is
    // done by this one.
    clearTimeout(stepTimerRef.current);
    stepTimerRef.current = undefined;
    const day = askedRef.current;
    const request = ++requestRef.current;
    lastLoadRef.current = Date.now();
    setLoading(true);
    try {
      const res = await fetch(
        `/api/admin/appointments${day ? `?day=${day}` : ""}`,
        { cache: "no-store" }
      );
      if (res.status === 401 || res.status === 423) {
        stoppedRef.current = true;
        clearTimeout(stepTimerRef.current);
        leaveDashboard(res.status);
        return;
      }
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as {
          error?: string;
        };
        if (request !== requestRef.current) return;
        setFailure({
          unreachable: res.status === 502,
          message: data.error ?? "The appointments could not be loaded.",
        });
        return;
      }
      // The list may come in two stages: first with insurance "Checking…",
      // then whole (staged-reply.ts).
      let whole = false as boolean;
      let lateError: string | undefined;
      await readStages(res, (value) => {
        if (request !== requestRef.current) return;
        const data = value as Partial<AppointmentsReply & { error: string }>;
        if (!Array.isArray(data.rows)) {
          lateError = data.error;
          return;
        }
        // A list already on screen stays until the whole answer is in: a
        // refresh never turns its insurance back to "Checking…".
        if (data.checking && listShownRef.current) return;
        listShownRef.current = true;
        whole = !data.checking;
        setList(data as AppointmentsReply);
        setToday(data.today ?? null);
        setFailure(null);
      });
      if (request !== requestRef.current) return;
      if (!whole) {
        setList(withoutChecking);
        setFailure({
          unreachable: false,
          message: lateError ?? "The appointments could not be loaded.",
        });
      }
    } catch {
      if (request !== requestRef.current) return;
      setList(withoutChecking);
      setFailure({
        unreachable: false,
        message: "The appointments could not be loaded.",
      });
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

  // The first load (the clinic's today), and on leaving the page: a reply
  // that arrives afterwards is dropped, and the rest timer goes.
  // (The refs themselves are kept, not their values: it is the value at
  // the time of leaving that counts.)
  useEffect(() => {
    void load();
    const requests = requestRef;
    const restTimer = restTimerRef;
    const stepTimer = stepTimerRef;
    return () => {
      requests.current++;
      clearTimeout(restTimer.current);
      clearTimeout(stepTimer.current);
    };
  }, [load]);

  // Another day: its own list, from "Loading…". The day shown changes at
  // once. "Today" asks at once; ‹ › ask only DAY_STEP_WAIT_MS after the
  // LAST press, so stepping five days back is one load for the day landed
  // on, not five (each asks Practice Better for the day and for every
  // patient with an insurance appointment that day, and writes an audit
  // row for a day never seen).
  const goTo = (day: string | null, { wait = false } = {}) => {
    askedRef.current = day;
    setAsked(day);
    setList(null);
    listShownRef.current = false;
    setFailure(null);
    if (!wait) {
      void load();
      return;
    }
    clearTimeout(stepTimerRef.current);
    // A reply still on its way, for the day just left, is not shown.
    requestRef.current++;
    setLoading(true);
    stepTimerRef.current = setTimeout(() => {
      stepTimerRef.current = undefined;
      if (!stoppedRef.current) void load();
    }, DAY_STEP_WAIT_MS);
  };

  // While this tab is showing and the browser tab is visible: refresh once
  // the list is REFRESH_MS old — at once on coming back to a stale one.
  // Never while hidden. These refreshes are not "activity" for the
  // dashboard lock: they press nothing.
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

  const shown = asked ?? list?.day ?? today;
  const earliest = today && stepDay(today, -DAY_RANGE);
  const latest = today && stepDay(today, DAY_RANGE);

  return (
    <div className="flex flex-col gap-4">
      <Panel className="flex flex-wrap items-center gap-2 px-2.5 pb-[9px] pt-2">
        <div className="flex items-center gap-1.5">
          <Button
            aria-label="Previous day"
            onClick={() => shown && goTo(stepDay(shown, -1), { wait: true })}
            disabled={!shown || !earliest || shown <= earliest}
            className="px-2.5"
          >
            <ChevronLeft aria-hidden className="size-4" />
          </Button>
          <span className="w-[11.5rem] whitespace-nowrap text-center font-semibold">
            {shown && dayLabel(shown)}
            {shown && shown === today && " · Today"}
          </span>
          <Button
            aria-label="Next day"
            onClick={() => shown && goTo(stepDay(shown, 1), { wait: true })}
            disabled={!shown || !latest || shown >= latest}
            className="px-2.5"
          >
            <ChevronRight aria-hidden className="size-4" />
          </Button>
          {today && shown !== today && (
            <Button onClick={() => goTo(null)}>Today</Button>
          )}
        </div>
        <div className="ml-auto flex items-center gap-2">
          {list && (
            <span className="text-[13px] text-ui-text-3">
              Updated {clock(list.fetchedAt)}
            </span>
          )}
          <Button
            variant="quiet"
            onClick={() => void load()}
            disabled={loading || resting}
            aria-label="Refresh appointments"
          >
            <RefreshCw
              aria-hidden
              className={`size-4 ${loading ? "animate-spin" : ""}`}
            />
            Refresh
          </Button>
        </div>
      </Panel>

      {failure && list && (
        <Banner tone="error" role="alert">
          {failure.unreachable
            ? "Practice Better could not be reached."
            : "The list could not be updated."}{" "}
          This list is from {clock(list.fetchedAt)}.
        </Banner>
      )}
      {failure && !list && !loading && (
        <div className="flex flex-wrap items-center gap-3">
          <Banner tone="error" role="alert">
            {failure.message}
          </Banner>
          <Button onClick={() => void load()}>Try again</Button>
        </div>
      )}
      {list && !list.complete && (
        <Banner tone="caution">
          This day has more appointments than could be read. Some are missing
          from this list.
        </Banner>
      )}

      {/* "Loading…" only while a day has no list yet; a refresh keeps the
          list on screen. A new day's list fades up (.ui-settle) because it
          is mounted afresh; a refresh of the same day moves nothing. */}
      {(list || loading || !failure) && (
        <Panel className="overflow-hidden">
          {!list ? (
            <p className="py-10 text-center text-ui-text-3">Loading…</p>
          ) : (
            <div key={list.day} className="ui-settle">
              <p className="border-b border-ui-line px-[18px] py-3 text-sm text-ui-text-2">
                {summaryLine(list)}
              </p>
              {list.rows.length > 0 && (
                <div className="overflow-x-auto">
                  <table className={tableClass}>
                    <thead>
                      <tr>
                        <th className={thClass}>Time</th>
                        <th className={thClass}>Patient</th>
                        <th className={thClass}>Service</th>
                        <th className={`${thClass} text-right`}>Fee</th>
                        <th className={thClass}>Paid</th>
                        <th className={thClass}>Insurance</th>
                        <th className={thClass}>Internal notes</th>
                      </tr>
                    </thead>
                    <tbody>
                      {list.rows.map((row) => (
                        <Row key={row.id} row={row} />
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </Panel>
      )}
    </div>
  );
}
