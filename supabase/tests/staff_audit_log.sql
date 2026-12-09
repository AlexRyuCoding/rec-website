-- Tests for public.staff_audit_log (migrations 0015, 0016, 0019, 0022, 0023, 0024, 0025). Run with: npm run test:db
-- One transaction, rolled back.

begin;

insert into public.staff_audit_log (staff_email, action, patient_ids, detail)
values ('desk@example.com', 'patient_search', array[gen_random_uuid()], 'ann lic');
insert into public.staff_audit_log (staff_email, action, patient_ids)
values ('desk@example.com', 'pin_reset', array[gen_random_uuid()]);

-- 0016: a check-in made by staff is a known action too
insert into public.staff_audit_log (staff_email, action, patient_ids)
values ('desk@example.com', 'staff_checkin', array[gen_random_uuid()]);

-- 0019: six more known actions
insert into public.staff_audit_log (staff_email, action, detail)
select 'desk@example.com', a, 'x'
from unnest(array[
  'checkins_view', 'checkins_export', 'visit_remove', 'visit_restore',
  'device_pair', 'device_revoke'
]) as a;

do $$
declare n int; ok boolean;
begin
  select count(*) into n from public.staff_audit_log where at > now() - interval '1 minute';
  assert n = 9, format('nine rows with a time: got %s', n);

  -- only the known actions
  ok := false;
  begin
    insert into public.staff_audit_log (staff_email, action) values ('x@y.z', 'something_else');
  exception when check_violation then ok := true;
  end;
  assert ok, 'an unknown action is refused';

  -- a row always says who
  ok := false;
  begin
    insert into public.staff_audit_log (staff_email, action) values (null, 'pin_reset');
  exception when not_null_violation then ok := true;
  end;
  assert ok, 'staff_email is required';
end $$;

-- A deleted patient does not take the record of who looked at them along.
do $$
declare pid uuid; n int;
begin
  insert into public.patients (first_name, last_name, pb_client_id)
  values ('Gone', 'Patient', 'audit-t1') returning id into pid;
  insert into public.staff_audit_log (staff_email, action, patient_ids)
  values ('desk@example.com', 'pin_reset', array[pid]);
  delete from public.patients where id = pid;
  select count(*) into n from public.staff_audit_log where patient_ids @> array[pid];
  assert n = 1, 'the audit row outlives the patient';
end $$;

-- 0019: "everything involving this patient" finds the rows that name them.
do $$
declare pid uuid := gen_random_uuid(); n int;
begin
  insert into public.staff_audit_log (staff_email, action, patient_ids)
  values ('desk@example.com', 'checkins_view', array[gen_random_uuid(), pid, gen_random_uuid()]),
         ('desk@example.com', 'visit_remove', array[pid]),
         ('desk@example.com', 'checkins_view', array[gen_random_uuid()]);
  select count(*) into n from public.staff_audit_log where patient_ids @> array[pid];
  assert n = 2, format('two rows name the patient: got %s', n);
  delete from public.staff_audit_log where patient_ids @> array[pid];
  delete from public.staff_audit_log where action = 'checkins_view' and detail is null;
end $$;

-- 0022: sign-ins. Three more known actions, which name no patient.
insert into public.staff_audit_log (staff_email, action)
values ('desk@example.com', 'staff_signin'),
       ('desk@example.com', 'staff_signout');
insert into public.staff_audit_log (staff_email, action, detail)
values ('stranger@example.com', 'signin_refused', 'Not on the staff list');

do $$
declare n int; odd text; back text;
begin
  select count(*) into n from public.staff_audit_log
  where action in ('staff_signin', 'staff_signout', 'signin_refused')
    and patient_ids = '{}';
  assert n = 3, format('three sign-in rows, naming no patient: got %s', n);

  -- The address of a refused account was chosen by a stranger. It is
  -- stored and handed back as the text it is, whatever it looks like.
  odd := repeat('a', 200) || '''); drop table public.patients;--<b>@example.com';
  insert into public.staff_audit_log (staff_email, action, detail)
  values (odd, 'signin_refused', 'Not on the staff list');
  select staff_email into back from public.staff_audit_log
  where action = 'signin_refused' and staff_email like 'aaaa%';
  assert back = odd, 'an odd address is stored as it came';
  assert to_regclass('public.patients') is not null, 'and did nothing';
  delete from public.staff_audit_log where staff_email = odd;

  -- What the app asks before writing a refused row (signin-log.ts): the
  -- refused rows of the last hour.
  select count(*) into n from public.staff_audit_log
  where action = 'signin_refused' and at >= now() - interval '1 hour';
  assert n = 1, format('one refused row in the last hour: got %s', n);
end $$;

-- The latest constraint can be run again with rows of every action already
-- in the table (rac-migrate never does, the Supabase SQL editor might).
-- (0022, 0023 and 0024 are not run again: they would put their shorter lists
-- back, and 0024's would drop brief_print.)
\i supabase/migrations/0025_audit_brief_print.sql
do $$
declare n int; ok boolean := false;
begin
  select count(*) into n from pg_constraint
  where conrelid = 'public.staff_audit_log'::regclass and contype = 'c';
  assert n = 1, format('one check on the table after a second run: got %s', n);
  begin
    insert into public.staff_audit_log (staff_email, action) values ('x@y.z', 'something_else');
  exception when check_violation then ok := true;
  end;
  assert ok, 'an unknown action is still refused';
end $$;

-- Privacy: row-level security with no policies. Another role sees nothing
-- and cannot add or change rows, even with every grant.
create role audit_test_outsider;
grant usage on schema public to audit_test_outsider;
grant select, insert, update, delete on public.staff_audit_log to audit_test_outsider;
set local role audit_test_outsider;
do $$
declare n int; ok boolean := false;
begin
  select count(*) into n from public.staff_audit_log;
  assert n = 0, format('another role reads nothing: got %s', n);
  begin
    insert into public.staff_audit_log (staff_email, action) values ('x@y.z', 'pin_reset');
  exception when insufficient_privilege then ok := true;
  end;
  assert ok, 'another role cannot write';
  delete from public.staff_audit_log;
  update public.staff_audit_log set staff_email = 'changed';
end $$;
reset role;
do $$
begin
  assert (select count(*) from public.staff_audit_log) = 13, 'rows untouched by the other role';
  assert not exists (select 1 from public.staff_audit_log where staff_email = 'changed'), 'rows unchanged';
end $$;

-- 0023: the Appointments list's view is a known action too.
insert into public.staff_audit_log (staff_email, action, detail)
values ('desk@example.com', 'appointments_view', '2026-12-07');
do $$
begin
  assert (select count(*) from public.staff_audit_log where action = 'appointments_view') = 1,
    'one appointments_view row';
  delete from public.staff_audit_log where action = 'appointments_view';
end $$;

-- 0024: the Daily Brief's view is a known action too.
insert into public.staff_audit_log (staff_email, action, detail)
values ('desk@example.com', 'brief_view', '2026-12-08');
do $$
begin
  assert (select count(*) from public.staff_audit_log where action = 'brief_view') = 1,
    'one brief_view row';
  delete from public.staff_audit_log where action = 'brief_view';
end $$;

-- 0025: printing the Daily Brief is a known action too.
insert into public.staff_audit_log (staff_email, action, detail)
values ('desk@example.com', 'brief_print', '2026-12-09');
do $$
begin
  assert (select count(*) from public.staff_audit_log where action = 'brief_print') = 1,
    'one brief_print row';
  delete from public.staff_audit_log where action = 'brief_print';
end $$;

rollback;
