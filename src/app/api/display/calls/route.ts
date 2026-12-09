import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase";
import { isAdminAuthorized } from "@/lib/admin-auth";
import { DISPLAY_COOKIE } from "@/lib/display-auth";
import { authorizeDisplay, displayCookieOptions } from "@/lib/display-server";
import { CALL_DISPLAY_MS, displayName } from "@/lib/patient-flow";
import { loadActiveVisits } from "@/lib/visits-server";
import { loadMusicRow, tvMusicFromRow } from "@/lib/music-server";
import { doctorTvLabel } from "@/lib/room-status";

export const dynamic = "force-dynamic";

// The only data the waiting-room screen can read: who is being called to
// which room right now, as "First L." + room name + that room's doctor
// ("Dr. First L." and their roster colour). Allowed for a paired
// screen (device cookie) or a signed-in staff member previewing it.
//
// A call is shown from the moment the patient is called until the room's
// timer is started (the doctor is in) or ten minutes pass.
//
// The reply also carries the background-music setting (no patient data in
// it), so the screen needs only this one poll.
export async function GET(req: NextRequest) {
  const supabase = createServiceClient();
  const nowMs = Date.now();
  const noStore = { "Cache-Control": "no-store" };

  const cookieValue = req.cookies.get(DISPLAY_COOKIE)?.value;
  let viaCookie = false;
  if (!(await isAdminAuthorized())) {
    const auth = await authorizeDisplay(supabase, cookieValue, nowMs);
    if (auth.status === "error") {
      // Not 401: the screen must retry, not start a new pairing.
      return NextResponse.json(
        { error: "Database error" },
        { status: 503, headers: noStore }
      );
    }
    if (auth.status === "none") {
      return NextResponse.json(
        { pair: true },
        { status: 401, headers: noStore }
      );
    }
    if (auth.status === "pending") {
      return NextResponse.json(
        { pending: true, code: auth.code },
        { status: 403, headers: noStore }
      );
    }
    viaCookie = true;
  }

  let calls: {
    id: string;
    displayName: string;
    roomName: string;
    calledAt: string;
    // The room's doctor as "Dr. First L." + roster colour; null = none.
    doctor: { label: string; color: string | null } | null;
  }[];
  try {
    const visits = (await loadActiveVisits(supabase, nowMs)).filter(
      (v) =>
        v.room_id !== null &&
        v.called_at !== null &&
        v.seen_at === null &&
        nowMs - Date.parse(v.called_at) < CALL_DISPLAY_MS
    );
    const rooms = new Map<
      string,
      { name: string; doctor_name: string | null }
    >();
    const doctorColors = new Map<string, string | null>();
    if (visits.length > 0) {
      const [roomsResult, doctorsResult] = await Promise.all([
        supabase
          .from("rooms")
          .select("id, name, doctor_name")
          .in("id", [...new Set(visits.map((v) => v.room_id!))]),
        supabase.from("doctors").select("name, color"),
      ]);
      if (roomsResult.error) throw new Error("rooms fetch failed");
      for (const room of roomsResult.data ?? []) rooms.set(room.id, room);
      // Colour only: a roster that cannot be read greys the pill, never
      // holds up a call.
      for (const d of doctorsResult.data ?? [])
        doctorColors.set(d.name, d.color);
    }
    calls = visits
      .filter((v) => rooms.has(v.room_id!))
      .map((v) => {
        const room = rooms.get(v.room_id!)!;
        const label = doctorTvLabel(room.doctor_name);
        return {
          id: v.id,
          displayName: displayName(
            v.patients?.first_name,
            v.patients?.last_name
          ),
          roomName: room.name,
          calledAt: v.called_at!,
          doctor: label
            ? { label, color: doctorColors.get(room.doctor_name!) ?? null }
            : null,
        };
      })
      .sort((a, b) => Date.parse(b.calledAt) - Date.parse(a.calledAt));
  } catch {
    return NextResponse.json(
      { error: "Database error" },
      { status: 500, headers: noStore }
    );
  }

  // Music must never get in the way of calling patients: if the setting
  // can't be read the field is left out and the screen keeps playing
  // whatever it was playing.
  const musicRow = await loadMusicRow(supabase).catch(() => null);

  const res = NextResponse.json(
    {
      calls,
      serverTime: new Date(nowMs).toISOString(),
      ...(musicRow ? { music: tvMusicFromRow(musicRow) } : {}),
    },
    { headers: noStore }
  );
  // Slide the cookie's expiry so a screen in daily use never lapses.
  if (viaCookie && cookieValue) {
    res.cookies.set({ ...displayCookieOptions, value: cookieValue });
  }
  return res;
}
