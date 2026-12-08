-- The dashboard's Daily Brief: three written goals (month, week, day) and
-- one more kind of row in the staff audit log.
--
-- New table:
--   brief_goals   one row per period ('month', 'week', 'day'): the goal as
--                 typed (at most 500 characters), when it was last written
--                 and by whom (a staff email).
-- New audit action (patient_ids holds the patients the brief showed):
--   brief_view    the Daily Brief was shown; detail = the day
--
-- Apply AFTER 0023 (it changes the table 0015, 0016, 0019, 0022 and 0023
-- shape). Safe to re-run: the table is created only if missing, and the
-- action list is dropped and put back with all fourteen actions.
--
-- Row-level security is on with no policy here: the grants and the
-- `app_all` policy for the app's role come from the grants step of
-- `rac-migrate`, like every other table.
--
-- Until this is applied the brief's goals answer "Database error" and its
-- audit row is refused (23514); the app logs "audit log write failed".

create table if not exists public.brief_goals (
  period text primary key check (period in ('month', 'week', 'day')),
  body text not null default '' check (char_length(body) <= 500),
  updated_at timestamptz not null default now(),
  updated_by text not null
);

-- Service-role access only, same posture as the other tables
alter table public.brief_goals enable row level security;

alter table if exists public.staff_audit_log
  drop constraint if exists staff_audit_log_action_check;

alter table if exists public.staff_audit_log
  add constraint staff_audit_log_action_check
  check (action in (
    'patient_search',
    'pin_reset',
    'staff_checkin',
    'checkins_view',
    'checkins_export',
    'visit_remove',
    'visit_restore',
    'device_pair',
    'device_revoke',
    'staff_signin',
    'staff_signout',
    'signin_refused',
    'appointments_view',
    'brief_view'
  ));
