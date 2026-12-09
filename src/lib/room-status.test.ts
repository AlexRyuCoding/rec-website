import { describe, expect, it } from "vitest";
import {
  deriveRoomState,
  doctorColorClasses,
  doctorTvLabel,
  formatTimerDisplay,
  pickDoctorColor,
  timerActionUpdate,
  typedMinutesToSeconds,
  DOCTOR_COLORS,
  OVERTIME_GRACE_SECONDS,
  RoomRow,
} from "./room-status";

const T0 = Date.parse("2026-08-03T10:00:00.000Z");
const iso = (ms: number) => new Date(ms).toISOString();

const baseRoom: RoomRow = {
  id: "r1",
  name: "Room 1",
  grid_row: 0,
  grid_col: 0,
  doctor_name: null,
  default_duration_seconds: 900,
  timer_started_at: null,
  timer_duration_seconds: null,
  timer_paused_at: null,
  capacity: 1,
  turnover_started_at: null,
  updated_at: iso(T0),
};

const running = (overrides: Partial<RoomRow> = {}): RoomRow => ({
  ...baseRoom,
  timer_started_at: iso(T0),
  timer_duration_seconds: 900,
  ...overrides,
});

describe("deriveRoomState", () => {
  it("is available when no timer is set", () => {
    expect(deriveRoomState(baseRoom, T0)).toEqual({
      status: "available",
      paused: false,
      remainingSeconds: null,
    });
  });

  it("is in_use with correct remaining while running", () => {
    const s = deriveRoomState(running(), T0 + 60_000);
    expect(s.status).toBe("in_use");
    expect(s.paused).toBe(false);
    expect(s.remainingSeconds).toBe(840);
  });

  it("is complete at exactly zero remaining", () => {
    const s = deriveRoomState(running(), T0 + 900_000);
    expect(s.status).toBe("complete");
    expect(s.remainingSeconds).toBe(0);
  });

  it("counts up (negative remaining) while complete", () => {
    const s = deriveRoomState(running(), T0 + 1_050_000);
    expect(s.status).toBe("complete");
    expect(s.remainingSeconds).toBe(-150);
  });

  it("escalates to overtime once past the grace period", () => {
    const s = deriveRoomState(
      running(),
      T0 + (900 + OVERTIME_GRACE_SECONDS) * 1000
    );
    expect(s.status).toBe("overtime");
  });

  it("freezes remaining while paused, regardless of now", () => {
    const room = running({ timer_paused_at: iso(T0 + 300_000) });
    const s = deriveRoomState(room, T0 + 3_600_000);
    expect(s.status).toBe("in_use");
    expect(s.paused).toBe(true);
    expect(s.remainingSeconds).toBe(600);
  });
});

describe("timerActionUpdate", () => {
  it("start uses the room default duration", () => {
    const r = timerActionUpdate(baseRoom, "start", T0);
    expect(r).toEqual({
      ok: true,
      fields: {
        timer_started_at: iso(T0),
        timer_duration_seconds: 900,
        timer_paused_at: null,
      },
    });
  });

  it("start fails when a session is already active", () => {
    expect(timerActionUpdate(running(), "start", T0 + 1000).ok).toBe(false);
  });

  it("pause stamps timer_paused_at", () => {
    const r = timerActionUpdate(running(), "pause", T0 + 60_000);
    expect(r).toEqual({
      ok: true,
      fields: { timer_paused_at: iso(T0 + 60_000) },
    });
  });

  it("pause fails once the timer has completed", () => {
    expect(timerActionUpdate(running(), "pause", T0 + 901_000).ok).toBe(false);
  });

  it("resume rewrites started_at preserving elapsed time", () => {
    const paused = running({ timer_paused_at: iso(T0 + 300_000) });
    const r = timerActionUpdate(paused, "resume", T0 + 500_000);
    expect(r).toEqual({
      ok: true,
      fields: {
        timer_started_at: iso(T0 + 200_000),
        timer_paused_at: null,
      },
    });
  });

  it("resume fails when not paused", () => {
    expect(timerActionUpdate(running(), "resume", T0).ok).toBe(false);
  });

  it("adjust on an available room edits the persisted default", () => {
    const r = timerActionUpdate(baseRoom, "adjust", T0, 60);
    expect(r).toEqual({ ok: true, fields: { default_duration_seconds: 960 } });
  });

  it("adjust clamps the default to the 60–3600 s range", () => {
    const short = { ...baseRoom, default_duration_seconds: 60 };
    const r = timerActionUpdate(short, "adjust", T0, -60);
    expect(r).toEqual({ ok: true, fields: { default_duration_seconds: 60 } });
  });

  it("adjust on a running room edits the session duration", () => {
    const r = timerActionUpdate(running(), "adjust", T0 + 60_000, 60);
    expect(r).toEqual({ ok: true, fields: { timer_duration_seconds: 960 } });
  });

  it("adjust cannot push remaining below zero", () => {
    const r = timerActionUpdate(running(), "adjust", T0 + 880_000, -60);
    expect(r.ok).toBe(false);
  });

  it("adjust on a completed room can add time back (returns to in_use)", () => {
    const r = timerActionUpdate(running(), "adjust", T0 + 950_000, 120);
    expect(r).toEqual({ ok: true, fields: { timer_duration_seconds: 1020 } });
  });

  it("adjust requires deltaSeconds", () => {
    expect(timerActionUpdate(baseRoom, "adjust", T0).ok).toBe(false);
  });

  it("set on an available room sets the persisted default", () => {
    const r = timerActionUpdate(baseRoom, "set", T0, 1200);
    expect(r).toEqual({ ok: true, fields: { default_duration_seconds: 1200 } });
  });

  it("set clamps to the 60-3600 s range", () => {
    const r = timerActionUpdate(baseRoom, "set", T0, 30);
    expect(r).toEqual({ ok: true, fields: { default_duration_seconds: 60 } });
  });

  it("set on a running room makes the value the new remaining time", () => {
    const r = timerActionUpdate(running(), "set", T0 + 300_000, 600);
    expect(r).toEqual({ ok: true, fields: { timer_duration_seconds: 900 } });
  });

  it("set on a paused room uses the frozen elapsed time", () => {
    const paused = running({ timer_paused_at: iso(T0 + 120_000) });
    const r = timerActionUpdate(paused, "set", T0 + 900_000, 300);
    expect(r).toEqual({ ok: true, fields: { timer_duration_seconds: 420 } });
  });

  it("set on a completed room brings it back to in_use remaining", () => {
    const r = timerActionUpdate(running(), "set", T0 + 950_000, 120);
    expect(r).toEqual({ ok: true, fields: { timer_duration_seconds: 1070 } });
  });

  it("set requires a value", () => {
    expect(timerActionUpdate(baseRoom, "set", T0).ok).toBe(false);
  });

  it("reset clears all session fields and leaves turnover alone", () => {
    const result = timerActionUpdate(running(), "reset", T0 + 1000);
    expect(result).toEqual({
      ok: true,
      fields: {
        timer_started_at: null,
        timer_duration_seconds: null,
        timer_paused_at: null,
      },
    });
  });

  it("clear ends the session and starts the room turning over", () => {
    const result = timerActionUpdate(running(), "clear", T0 + 1000);
    expect(result).toEqual({
      ok: true,
      fields: {
        timer_started_at: null,
        timer_duration_seconds: null,
        timer_paused_at: null,
        turnover_started_at: iso(T0 + 1000),
      },
    });
  });

  it("clear fails when no session is running", () => {
    expect(timerActionUpdate(baseRoom, "clear", T0).ok).toBe(false);
  });

  it("ready ends the turnover", () => {
    const turning = { ...baseRoom, turnover_started_at: iso(T0) };
    expect(timerActionUpdate(turning, "ready", T0 + 1000)).toEqual({
      ok: true,
      fields: { turnover_started_at: null },
    });
  });

  it("again starts another session from the room default and ends setting up", () => {
    const settingUp = { ...baseRoom, turnover_started_at: iso(T0) };
    expect(timerActionUpdate(settingUp, "again", T0 + 1000)).toEqual({
      ok: true,
      fields: {
        timer_started_at: iso(T0 + 1000),
        timer_duration_seconds: baseRoom.default_duration_seconds,
        timer_paused_at: null,
        turnover_started_at: null,
      },
    });
  });

  it("again is refused unless the room is setting up", () => {
    const refused = { ok: false, error: "Room is not setting up" };
    expect(timerActionUpdate(baseRoom, "again", T0)).toEqual(refused);
    expect(timerActionUpdate(running(), "again", T0)).toEqual(refused);
  });

  it("ready fails when the room is not turning over", () => {
    expect(timerActionUpdate(baseRoom, "ready", T0)).toEqual({
      ok: false,
      error: "Room is not setting up",
    });
    expect(timerActionUpdate(running(), "ready", T0).ok).toBe(false);
  });

  it("start on a room that is turning over ends the turnover too", () => {
    // The new tile only offers "Room ready" here, but a board still
    // running the previous version shows this room as free with a Start
    // button. Its Start must work, not dead-end on an error.
    const turning = { ...baseRoom, turnover_started_at: iso(T0) };
    expect(timerActionUpdate(turning, "start", T0 + 1000)).toEqual({
      ok: true,
      fields: {
        timer_started_at: iso(T0 + 1000),
        timer_duration_seconds: 900,
        timer_paused_at: null,
        turnover_started_at: null,
      },
    });
  });

  it("an ordinary start does not write the turnover column", () => {
    const result = timerActionUpdate(baseRoom, "start", T0);
    expect(result.ok && "turnover_started_at" in result.fields).toBe(false);
  });

  it("adjust and set edit the default while turning over", () => {
    const turning = { ...baseRoom, turnover_started_at: iso(T0) };
    expect(timerActionUpdate(turning, "adjust", T0, 60)).toEqual({
      ok: true,
      fields: { default_duration_seconds: 960 },
    });
    expect(timerActionUpdate(turning, "set", T0, 1200)).toEqual({
      ok: true,
      fields: { default_duration_seconds: 1200 },
    });
  });
});

describe("deriveRoomState with patients and turnover", () => {
  const idle = { status: undefined, paused: false, remainingSeconds: null };

  it("is patient_waiting when idle with an occupant", () => {
    expect(deriveRoomState(baseRoom, T0, 1)).toEqual({
      ...idle,
      status: "patient_waiting",
    });
  });

  it("is with_doctor when idle and every occupant has been seen", () => {
    expect(deriveRoomState(baseRoom, T0, 1, 0)).toEqual({
      ...idle,
      status: "with_doctor",
    });
  });

  it("is patient_waiting while anyone in the room is still unseen", () => {
    // Shared room: the doctor is with one patient, the partner just
    // walked in — someone is waiting, so the room says so.
    expect(deriveRoomState(baseRoom, T0, 2, 1).status).toBe("patient_waiting");
  });

  it("turnover and a running timer still win over with_doctor", () => {
    const turning = { ...baseRoom, turnover_started_at: iso(T0) };
    expect(deriveRoomState(turning, T0 + 1000, 1, 0).status).toBe("turnover");
    expect(deriveRoomState(running(), T0 + 1000, 1, 0).status).toBe("in_use");
  });

  it("stays available with no occupants (the default)", () => {
    expect(deriveRoomState(baseRoom, T0).status).toBe("available");
    expect(deriveRoomState(baseRoom, T0, 0).status).toBe("available");
  });

  it("is turnover once cleared, even with occupants still inside", () => {
    const turning = { ...baseRoom, turnover_started_at: iso(T0) };
    expect(deriveRoomState(turning, T0 + 1000, 2)).toEqual({
      ...idle,
      status: "turnover",
    });
  });

  it("a running timer wins over occupants and turnover", () => {
    const odd = running({ turnover_started_at: iso(T0) });
    expect(deriveRoomState(odd, T0 + 1000, 1).status).toBe("in_use");
  });
});

describe("pickDoctorColor", () => {
  it("picks the first palette color when none are used", () => {
    expect(pickDoctorColor([])).toBe(DOCTOR_COLORS[0]);
  });

  it("skips colors already in use", () => {
    expect(pickDoctorColor(["violet", "cyan"])).toBe("lime");
  });

  it("reuses a freed color in palette order", () => {
    expect(pickDoctorColor(["violet", "lime", "orange", "pink"])).toBe("cyan");
  });

  it("ignores null colors from unmigrated rows", () => {
    expect(pickDoctorColor([null, "violet"])).toBe("cyan");
  });
});

describe("doctorColorClasses", () => {
  it("maps every palette color to distinct classes", () => {
    const classes = DOCTOR_COLORS.map(doctorColorClasses);
    expect(new Set(classes).size).toBe(DOCTOR_COLORS.length);
  });

  // A doctor's pill is shown on tiles of every colour AND on the board's
  // themed panels and photo (the roster, the Sounds panel, the doctor
  // alert). The fallback used to be white text on a see-through band:
  // unreadable on a light panel — and a doctor alert nobody can read.
  it("falls back to a solid pill that reads on any ground, like the palette's", () => {
    const solidPill = /^bg-[a-z]+-300 text-[a-z]+-950$/;
    expect(doctorColorClasses(null)).toMatch(solidPill);
    expect(doctorColorClasses("plaid")).toMatch(solidPill);
    for (const color of DOCTOR_COLORS) {
      expect(doctorColorClasses(color)).toMatch(solidPill);
      expect(doctorColorClasses(color)).not.toBe(doctorColorClasses(null));
    }
  });
});

describe("doctorTvLabel", () => {
  it("shows the first name and the last name's initial", () => {
    expect(doctorTvLabel("Alex Ryu")).toBe("Dr. Alex R.");
    expect(doctorTvLabel("  Mary  Ann   lee ")).toBe("Dr. Mary L.");
  });

  it("does not double a Dr. typed into the roster", () => {
    expect(doctorTvLabel("Dr. Alex Ryu")).toBe("Dr. Alex R.");
    expect(doctorTvLabel("dr Ryu")).toBe("Dr. Ryu");
  });

  it("keeps a single name whole, and gives no label for none", () => {
    expect(doctorTvLabel("Alex")).toBe("Dr. Alex");
    expect(doctorTvLabel(null)).toBeNull();
    expect(doctorTvLabel("   ")).toBeNull();
    expect(doctorTvLabel("Dr.")).toBeNull();
  });
});

describe("formatTimerDisplay", () => {
  it("formats minutes and seconds", () => {
    expect(formatTimerDisplay(900)).toBe("15:00");
    expect(formatTimerDisplay(59)).toBe("0:59");
    expect(formatTimerDisplay(0)).toBe("0:00");
  });

  it("formats negative values as count-up with a plus sign", () => {
    expect(formatTimerDisplay(-150)).toBe("+2:30");
  });
});

describe("typedMinutesToSeconds", () => {
  it("sets the minutes typed", () => {
    expect(typedMinutesToSeconds("20", "15", "leave")).toBe(1200);
    expect(typedMinutesToSeconds(" 8 ", "15", "enter")).toBe(480);
  });

  it("changes nothing when the box is left as it opened", () => {
    // A running 12:34 opens as "13": tapping away must not make it 13:00.
    expect(typedMinutesToSeconds("13", "13", "leave")).toBeNull();
  });

  it("Enter on the number shown does set it", () => {
    expect(typedMinutesToSeconds("13", "13", "enter")).toBe(780);
  });

  it("changes nothing when the box was emptied", () => {
    expect(typedMinutesToSeconds("", "15", "leave")).toBeNull();
    expect(typedMinutesToSeconds("  ", "15", "enter")).toBeNull();
  });

  it("changes nothing for something that is not a number", () => {
    expect(typedMinutesToSeconds("abc", "15", "enter")).toBeNull();
  });

  it("keeps a typed number inside 1 to 60 minutes", () => {
    expect(typedMinutesToSeconds("0", "15", "enter")).toBe(60);
    expect(typedMinutesToSeconds("90", "15", "leave")).toBe(3600);
    expect(typedMinutesToSeconds("12.4", "15", "leave")).toBe(720);
  });
});
