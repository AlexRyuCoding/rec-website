-- Tests for public.brief_goals (migration 0024). Run with: npm run test:db
-- One transaction, rolled back.

begin;

insert into public.brief_goals (period, body, updated_by)
values ('month', 'Fill the Tuesday afternoons', 'desk@example.com'),
       ('week', '', 'desk@example.com'),
       ('day', 'Call back Ann', 'desk@example.com');

do $$
declare ok boolean := false; r record;
begin
  select * into r from public.brief_goals where period = 'week';
  assert r.body = '', 'a goal starts empty unless written';
  assert r.updated_at > now() - interval '1 minute', 'with the time it was written';

  -- one row per period: writing again replaces it
  insert into public.brief_goals (period, body, updated_by)
  values ('month', 'Fill the Monday mornings', 'other@example.com')
  on conflict (period) do update
    set body = excluded.body, updated_by = excluded.updated_by, updated_at = now();
  assert (select count(*) from public.brief_goals) = 3, 'an upsert adds no row';
  assert (select body from public.brief_goals where period = 'month') = 'Fill the Monday mornings',
    'an upsert replaces the goal';

  begin
    insert into public.brief_goals (period, updated_by) values ('year', 'desk@example.com');
  exception when check_violation then ok := true;
  end;
  assert ok, 'only month, week and day are periods';

  ok := false;
  begin
    update public.brief_goals set body = repeat('x', 501) where period = 'day';
  exception when check_violation then ok := true;
  end;
  assert ok, '501 characters are refused';
  update public.brief_goals set body = repeat('x', 500) where period = 'day';
  assert (select char_length(body) from public.brief_goals where period = 'day') = 500,
    '500 characters are accepted';

  assert (select relrowsecurity from pg_class where oid = 'public.brief_goals'::regclass),
    'row-level security is on';
end $$;

-- Privacy: row-level security with no policies.
create role brief_test_outsider;
grant usage on schema public to brief_test_outsider;
grant select, insert, update, delete on public.brief_goals to brief_test_outsider;
set local role brief_test_outsider;
do $$
declare n int; ok boolean := false;
begin
  select count(*) into n from public.brief_goals;
  assert n = 0, format('another role reads nothing: got %s', n);
  begin
    insert into public.brief_goals (period, updated_by) values ('month', 'x');
  exception when insufficient_privilege then ok := true;
  end;
  assert ok, 'another role cannot write';
end $$;
reset role;

rollback;
