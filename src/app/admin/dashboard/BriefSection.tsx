import { useId, type ReactNode } from "react";
import { TriangleAlert } from "lucide-react";
import Button from "../ui/Button";
import Panel from "../ui/Panel";
import { clinicTime, SECTION_LOOK, type SectionKey } from "./brief-look";

// The frame every section of the Daily Brief shares (the mockup:
// docs/superpowers/specs/2026-12-07-daily-brief-mockup.html): a panel with
// a line of the section's colour along its top edge, a heading — the
// section's emoji in a tinted square, the title, a one-line summary, an
// optional action — and then the content, the empty line, or the failed
// state; an optional foot line saying where the list comes from. A list
// kept from an earlier load (mergeBrief) says so above its content.
//
// Only the page-level failure banner is an alert; a section's own failed or
// kept message, and "Loading…", are statuses.
//
// The colour and the emoji are identity, never status: warnings come from
// the pills alone. The emoji is decoration (aria-hidden); the title
// carries the meaning.

// A note or a name is read whole, and a long unbroken string wraps instead
// of pushing the page sideways.
export const WRAP = "break-words [overflow-wrap:anywhere]";

export const PART_FAILED =
  "Practice Better could not be reached for this part. The rest of the brief is up to date.";

// The section's emoji in its tinted square: 34 px in a heading, 28 px on
// a glance tile.
export function SectionChip({
  section,
  small = false,
}: {
  section: SectionKey;
  small?: boolean;
}) {
  const look = SECTION_LOOK[section];
  return (
    <span
      aria-hidden="true"
      className={`inline-grid flex-none place-items-center leading-none ${look.tint} ${
        small
          ? "size-7 rounded-lg text-[15px]"
          : "size-[34px] rounded-[9px] text-lg"
      }`}
    >
      {look.emoji}
    </span>
  );
}

// A note shown as written, under its label ("Internal note", "Task note"):
// each note in full, a line between notes; `none` when there is none.
export function NoteBox({
  label,
  notes,
  none,
  className = "",
}: {
  label: string;
  notes: string[];
  none?: string;
  className?: string;
}) {
  return (
    <div
      className={`rounded-r-md border-l-[3px] border-ui-line-strong bg-ui-panel-2 px-3 py-2 text-[15px] ${className}`}
    >
      <span className="mb-0.5 block text-[13px] font-semibold uppercase tracking-[0.06em] text-ui-text-3">
        {label}
      </span>
      {notes.length === 0 ? (
        <span className="text-ui-text-2">{none}</span>
      ) : (
        notes.map((note, i) => (
          <p
            key={i}
            className={`whitespace-pre-wrap ${WRAP} ${
              i > 0 ? "mt-2 border-t border-ui-line pt-2" : ""
            }`}
          >
            {note}
          </p>
        ))
      )}
    </div>
  );
}

export default function BriefSection({
  section,
  summary,
  action,
  state,
  empty,
  foot,
  onRetry,
  retrying = false,
  failedText = PART_FAILED,
  keptFrom = null,
  children,
}: {
  section: SectionKey;
  summary?: string;
  action?: ReactNode;
  state: "ok" | "loading" | "failed";
  // Set when the list is empty: said in words instead of the content.
  empty?: string;
  foot?: string;
  onRetry?: () => void;
  // A load is on its way: Try again waits for it.
  retrying?: boolean;
  // The goals' own words when they cannot be read.
  failedText?: string;
  // The ISO time this part was really read, when the latest refresh could
  // not read it and the earlier list is kept (mergeBrief); null = fresh.
  keptFrom?: string | null;
  children?: ReactNode;
}) {
  const look = SECTION_LOOK[section];
  const titleId = useId();
  return (
    <Panel
      as="section"
      aria-labelledby={titleId}
      className={`ui-section-edge ${look.edge}`}
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-ui-line px-[18px] pb-[11px] pt-[13px]">
        <SectionChip section={section} />
        <h3
          id={titleId}
          className="text-lg font-semibold leading-snug tracking-[-0.01em]"
        >
          {look.title}
        </h3>
        <span className="min-w-0 flex-1 pt-0.5 text-sm text-ui-text-2">
          {state === "ok" ? summary : ""}
        </span>
        {state === "ok" && action}
      </div>

      {state === "loading" ? (
        <p role="status" className="px-[18px] py-[22px] text-ui-text-3">
          Loading…
        </p>
      ) : state === "failed" ? (
        // A part's own failure is a status: only the page-level banner is an
        // alert, so a Practice Better outage is not three alerts at once.
        <div
          role="status"
          className="flex flex-wrap items-center gap-3 p-[18px] text-ui-error"
        >
          <span>
            <TriangleAlert
              aria-hidden
              className="mr-1.5 inline size-4 align-[-2px]"
            />
            {failedText}
          </span>
          {onRetry && (
            <Button size="sm" onClick={onRetry} disabled={retrying}>
              Try again
            </Button>
          )}
        </div>
      ) : (
        // The first content after "Loading…" fades up; a refresh keeps this
        // box and so animates nothing.
        <div className="ui-settle">
          {keptFrom !== null && (
            <div
              role="status"
              className="flex flex-wrap items-center gap-3 border-b border-ui-line px-[18px] py-3 text-ui-caution"
            >
              <span>
                <TriangleAlert
                  aria-hidden
                  className="mr-1.5 inline size-4 align-[-2px]"
                />
                Practice Better could not be reached for this part. This list is
                from {clinicTime(Date.parse(keptFrom))}.
              </span>
              {onRetry && (
                <Button size="sm" onClick={onRetry} disabled={retrying}>
                  Try again
                </Button>
              )}
            </div>
          )}
          {empty !== undefined ? (
            <p className="px-[18px] py-[22px] text-ui-text-2">{empty}</p>
          ) : (
            children
          )}
        </div>
      )}

      {foot && state !== "failed" && (
        <p className="rounded-b-[11px] border-t border-ui-line bg-ui-panel-2 px-[18px] pb-3 pt-2.5 text-[13px] text-ui-text-3">
          {foot}
        </p>
      )}
    </Panel>
  );
}
