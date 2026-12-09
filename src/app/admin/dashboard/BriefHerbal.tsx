"use client";
import { useId, useState } from "react";
import { ChevronDown } from "lucide-react";
import type { HerbalOrder } from "@/lib/brief";
import type { BriefReply } from "@/lib/brief-server";
import Banner from "../ui/Banner";
import Button from "../ui/Button";
import { Pill } from "../ui/StatusPill";
import BriefSection from "./BriefSection";
import { dueLook, herbalSummary, orderTags } from "./brief-look";

// Herbal orders: every open "Herbal Med" task in Practice Better, soonest
// due first. One line per order; its task note opens under it ("Details").
//
// The note glides open and shut as a grid row going from 0 to its own
// height (.ui-fold, staff-theme.css) — not AutoHeight, which would take
// the note away at once on closing and glide an empty box. A closed note
// cannot be seen, clicked or tabbed to. What is open is kept by task id,
// so a refresh keeps it open; a reload starts closed.

const DUE_TONE = {
  late: "text-ui-st-open",
  today: "text-ui-st-called",
  plain: "",
} as const;

function Order({
  order,
  open,
  onToggle,
}: {
  order: HerbalOrder;
  open: boolean;
  onToggle: () => void;
}) {
  const foldId = useId();
  const due = dueLook(order);
  const tags = orderTags(order);
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3.5 border-t border-ui-line px-[18px] py-3 first:border-t-0 min-[761px]:grid-cols-[112px_minmax(0,1fr)_auto]">
      <div
        className={`col-span-full text-[15px] font-semibold leading-tight transition-colors duration-300 min-[761px]:col-span-1 ${DUE_TONE[due.tone]}`}
      >
        {due.main}
        <small className="block text-[13px] font-normal text-ui-text-3">
          {due.sub}
        </small>
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1.5">
        <span className="min-w-0 break-words text-[17px] font-semibold tracking-[-0.005em] [overflow-wrap:anywhere]">
          {order.name}
        </span>
        {tags.map((tag) => (
          <Pill key={tag.label} {...tag.look}>
            {tag.label}
          </Pill>
        ))}
      </div>
      <Button
        size="sm"
        aria-expanded={open}
        aria-controls={foldId}
        onClick={onToggle}
      >
        Details
        <span className="sr-only"> for {order.name}</span>
        <ChevronDown
          aria-hidden
          className={`size-4 transition-transform duration-[240ms] ease-out-quint motion-reduce:transition-none ${
            open ? "rotate-180" : ""
          }`}
        />
      </Button>
      <div
        id={foldId}
        className="ui-fold col-span-full min-[761px]:col-[2/-1]"
        data-open={open ? "" : undefined}
      >
        <div>
          <div className="mb-0.5 mt-2 rounded-r-md border-l-[3px] border-ui-line-strong bg-ui-panel-2 px-3 py-2 text-[15px]">
            <span className="mb-0.5 block text-[13px] font-semibold uppercase tracking-[0.06em] text-ui-text-3">
              Task note
            </span>
            {order.note === null ? (
              <span className="text-ui-text-2">No note on this task.</span>
            ) : (
              <p className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
                {order.note}
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export default function BriefHerbal({
  herbal,
  loading,
  onRetry,
  retrying,
  keptFrom,
}: {
  // null = the tasks could not be read.
  herbal: BriefReply["herbal"];
  // No brief yet.
  loading: boolean;
  onRetry: () => void;
  // A load is on its way: Try again waits for it.
  retrying: boolean;
  // When the list is kept from an earlier load: the time it was read.
  keptFrom: string | null;
}) {
  const [openIds, setOpenIds] = useState<Set<string>>(() => new Set());
  const orders = herbal?.orders ?? [];
  const allOpen =
    orders.length > 0 && orders.every((order) => openIds.has(order.id));

  const toggle = (id: string) =>
    setOpenIds((before) => {
      const next = new Set(before);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const toggleAll = () =>
    setOpenIds(allOpen ? new Set() : new Set(orders.map((order) => order.id)));

  return (
    <BriefSection
      section="herbal"
      state={loading ? "loading" : herbal === null ? "failed" : "ok"}
      summary={herbalSummary(orders)}
      action={
        orders.length > 0 && (
          <Button size="sm" onClick={toggleAll}>
            {allOpen ? "Hide all details" : "Show all details"}
          </Button>
        )
      }
      // An incomplete list with no order read says that, never "none open".
      empty={
        orders.length === 0 && herbal?.complete !== false
          ? "No herbal orders are open."
          : undefined
      }
      foot="Every open “Herbal Med” task in Practice Better, soonest due first. Tick the task there when the order is done and it leaves this list."
      onRetry={onRetry}
      retrying={retrying}
      keptFrom={keptFrom}
    >
      {herbal && !herbal.complete && (
        <Banner
          tone="caution"
          className={`mx-[18px] mt-3 ${orders.length === 0 ? "mb-3" : ""}`}
        >
          There are more open tasks than could be read. This list is incomplete.
        </Banner>
      )}
      <div>
        {orders.map((order) => (
          <Order
            key={order.id}
            order={order}
            open={openIds.has(order.id)}
            onToggle={() => toggle(order.id)}
          />
        ))}
      </div>
    </BriefSection>
  );
}
