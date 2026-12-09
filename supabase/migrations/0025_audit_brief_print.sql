-- The staff audit log also records that the dashboard's Daily Brief was
-- printed.
--
-- New action (patient_ids holds the patients the printed brief listed, those
-- matched in our own table):
--   brief_print         the Daily Brief was printed;
--                       detail = the day
--
-- Apply AFTER 0024 (it changes the table 0015, 0016, 0019, 0022, 0023 and
-- 0024 shape). Safe to re-run. It adds no table, column or function: only one
-- more value the existing `action` column accepts, so it needs no grants and
-- nothing for PostgREST to re-read.
--
-- Until this is applied the print still works; only its audit row is refused
-- (23514), and the app logs "audit log write failed".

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
    'brief_view',
    'brief_print'
  ));
