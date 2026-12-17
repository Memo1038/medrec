\set ON_ERROR_STOP on
\set QUIET on
set client_min_messages = notice;

create schema t;
create function t.ok(c boolean, msg text) returns void language plpgsql as $$
begin
  if c is not true then raise exception 'FAIL: %', msg; end if;
  raise notice 'ok - %', msg;
end $$;
-- Runs q and expects an error with the given SQLSTATE.
create function t.throws(q text, code text, msg text) returns void language plpgsql as $$
begin
  begin
    execute q;
  exception when others then
    if sqlstate = code then raise notice 'ok - %', msg; return; end if;
    raise exception 'FAIL: % (expected %, got % %)', msg, code, sqlstate, sqlerrm;
  end;
  raise exception 'FAIL: % (no error raised)', msg;
end $$;

grant usage on schema t to public;

-- Fixtures
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000000d1', 'doc1@example.com', '{"display_name":"Doctor One"}'),
  ('00000000-0000-0000-0000-0000000000d2', 'doc2@example.com', '{}'),
  ('00000000-0000-0000-0000-0000000000e1', 'evil@example.com', '{"role":"admin","kind":"patient"}'),
  ('00000000-0000-0000-0000-0000000000e2', 'evil2@example.com', '{"role":"patient"}');
insert into auth.users (id, email, raw_user_meta_data, raw_app_meta_data) values
  ('00000000-0000-0000-0000-0000000000a1', 'AAAAAAA2@patients.invalid', '{"display_name":"Patient A"}', '{"kind":"patient","patient_code":"AAAAAAA2","phone":"01000000001"}'),
  ('00000000-0000-0000-0000-0000000000a2', 'BBBBBBB3@patients.invalid', '{"display_name":"Patient B"}', '{"kind":"patient","patient_code":"BBBBBBB3"}');
update public.profiles set status = 'approved' where id = '00000000-0000-0000-0000-0000000000d1';
insert into public.grants (patient_id, doctor_id)
  values ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000d1');

-- Signup rules
do $$ begin
  perform t.ok((select role = 'doctor' and status = 'pending' from public.profiles where id = '00000000-0000-0000-0000-0000000000d2'),
    'self sign-up is a pending doctor');
  perform t.ok((select role = 'doctor' and status = 'pending' from public.profiles where id = '00000000-0000-0000-0000-0000000000e1'),
    'user-supplied metadata cannot make a patient or admin');
  perform t.ok((select role = 'doctor' and status = 'pending' from public.profiles where id = '00000000-0000-0000-0000-0000000000e2'),
    'user-supplied role "patient" is ignored');
  perform t.ok((select role = 'patient' and status = 'approved' and patient_code = 'AAAAAAA2' from public.profiles where id = '00000000-0000-0000-0000-0000000000a1'),
    'server-created patient gets role, approval and code');
  perform t.ok((select last_seq = 0 and last_hash = repeat('0', 64) from public.patient_counters where patient_id = '00000000-0000-0000-0000-0000000000a1'),
    'new patient starts at the genesis hash');
  perform t.throws($q$insert into auth.users (id, email, raw_app_meta_data) values (gen_random_uuid(), 'x@patients.invalid', '{"kind":"patient","patient_code":"bad"}')$q$,
    '23514', 'malformed patient code is rejected');
end $$;

-- append_event rules
create function t.h(n int) returns text language sql immutable as $$ select lpad(to_hex(n), 64, '0') $$;
do $$
declare
  a1 uuid := '00000000-0000-0000-0000-0000000000a1';
  a2 uuid := '00000000-0000-0000-0000-0000000000a2';
  d1 uuid := '00000000-0000-0000-0000-0000000000d1';
  d2 uuid := '00000000-0000-0000-0000-0000000000d2';
  g text := repeat('0', 64);
  s bigint;
begin
  s := public.append_event(a1, 0, g, t.h(1), d1, 'doctor', 'med_add', '\xdeadbeef', null, '2026-12-17T10:00:00.000Z');
  perform t.ok(s = 1, 'doctor with grant appends seq 1');
  perform t.ok((select day = 20261217 from public.events where patient_id = a1 and seq = 1), 'day is derived from created_at');
  s := public.append_event(a1, 1, t.h(1), t.h(2), a1, 'patient', 'dose_log', '\x01', null, '2026-12-17T11:00:00.000Z');
  perform t.ok(s = 2, 'patient logs a dose in own file (seq 2)');
  s := public.append_event(a1, 2, t.h(2), t.h(3), d1, 'doctor', 'med_stop', '\x02', 1, '2026-12-18T09:00:00.000Z');
  perform t.ok(s = 3, 'doctor stops medication, superseding seq 1');
  s := public.append_event(a1, 3, t.h(3), t.h(4), a1, 'patient', 'dose_log', '\x03', null, '2026-12-18T10:00:00.000Z');
  perform t.ok(s = 4, 'patient may still log a dose after the stop (it is shown, not rejected)');

  perform t.throws(format($q$select public.append_event(%L, 4, %L, %L, %L, 'doctor', 'med_add', '\x01', null, '2026-12-18T10:00:00.000Z')$q$, a1, t.h(4), t.h(5), d2),
    '42501', 'pending doctor without grant cannot append');
  perform t.throws(format($q$select public.append_event(%L, 0, %L, %L, %L, 'doctor', 'med_add', '\x01', null, '2026-12-18T10:00:00.000Z')$q$, a2, g, t.h(5), d1),
    '42501', 'approved doctor without a grant for that patient cannot append');
  perform t.throws(format($q$select public.append_event(%L, 0, %L, %L, %L, 'patient', 'dose_log', '\x01', null, '2026-12-18T10:00:00.000Z')$q$, a2, g, t.h(5), a1),
    '42501', 'patient cannot write into another patient file');
  perform t.throws(format($q$select public.append_event(%L, 4, %L, %L, %L, 'patient', 'med_add', '\x01', null, '2026-12-18T10:00:00.000Z')$q$, a1, t.h(4), t.h(5), a1),
    '23514', 'patient cannot add a medication');
  perform t.throws(format($q$select public.append_event(%L, 4, %L, %L, %L, 'doctor', 'dose_log', '\x01', null, '2026-12-18T10:00:00.000Z')$q$, a1, t.h(4), t.h(5), d1),
    '23514', 'doctor cannot log a dose');
  perform t.throws(format($q$select public.append_event(%L, 3, %L, %L, %L, 'patient', 'dose_log', '\x01', null, '2026-12-18T10:00:00.000Z')$q$, a1, t.h(3), t.h(9), a1),
    '40001', 'stale expected seq is a conflict');
  perform t.throws(format($q$select public.append_event(%L, 4, %L, %L, %L, 'patient', 'dose_log', '\x01', null, '2026-12-18T10:00:00.000Z')$q$, a1, t.h(99), t.h(9), a1),
    '40001', 'wrong previous hash is a conflict');
  perform t.throws(format($q$select public.append_event(%L, 4, %L, %L, %L, 'patient', 'dose_log', '\x01', 99, '2026-12-18T10:00:00.000Z')$q$, a1, t.h(4), t.h(9), a1),
    '23503', 'superseding a record that does not exist is rejected');
  perform t.throws(format($q$select public.append_event(%L, 4, %L, %L, %L, 'patient', 'dose_log', '\x01', null, '2026-12-18 10:00:00')$q$, a1, t.h(4), t.h(9), a1),
    '23514', 'non-ISO timestamp is rejected (hash must match what was hashed)');
  perform t.ok((select last_seq = 4 from public.patient_counters where patient_id = a1), 'failed appends did not move the counter');
end $$;

-- Immutability
do $$ begin
  perform t.throws($q$update public.events set type = 'lab_add' where seq = 1$q$, '55000', 'updating an event raises');
  perform t.throws($q$delete from public.events where seq = 1$q$, '55000', 'deleting an event raises');
  perform t.throws($q$truncate public.events$q$, '55000', 'truncating events raises');
end $$;

-- Grants
do $$ begin
  perform t.throws($q$insert into public.grants (patient_id, doctor_id) values ('00000000-0000-0000-0000-0000000000a1','00000000-0000-0000-0000-0000000000d1')$q$,
    '23505', 'a second active grant for the same pair is rejected');
  update public.grants set revoked_at = now();
  insert into public.grants (patient_id, doctor_id)
    values ('00000000-0000-0000-0000-0000000000a1','00000000-0000-0000-0000-0000000000d1');
  perform t.ok(true, 'after revoking, the pair can be granted again');
  perform t.throws($q$select public.append_event('00000000-0000-0000-0000-0000000000a1', 4, repeat('0',63)||'4', repeat('0',63)||'5', '00000000-0000-0000-0000-0000000000d2', 'doctor', 'med_add', '\x01', null, '2026-12-18T10:00:00.000Z')$q$,
    '42501', 'revoked/absent grant blocks a doctor');
end $$;

-- Client access (as the API roles)
do $$ begin
  set local role authenticated;
  set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a1';
  perform t.throws($q$select * from public.events$q$, '42501', 'authenticated cannot read events directly');
  perform t.throws($q$select * from public.grants$q$, '42501', 'authenticated cannot read grants directly');
  perform t.throws($q$select * from public.recovery_requests$q$, '42501', 'authenticated cannot read recovery requests');
  perform t.throws($q$select * from public.login_attempts$q$, '42501', 'authenticated cannot read login attempts');
  perform t.throws($q$select public.append_event(null,0,null,null,null,null,null,null,null,null)$q$, '42501', 'authenticated cannot call append_event');
  perform t.ok((select count(*) = 1 and bool_and(id = '00000000-0000-0000-0000-0000000000a1') from public.profiles), 'a user sees only their own profile');
  perform t.throws($q$update public.profiles set role = 'admin'$q$, '42501', 'a user cannot change their own role');
  perform t.throws($q$insert into public.anchors values (20261217, repeat('a',64), '0x1')$q$, '42501', 'a user cannot write anchors');
  reset role;
end $$;
insert into public.anchors (day, root, tx_hash) values (20261217, repeat('a', 64), '0xabc');
do $$ begin
  set local role authenticated;
  perform t.ok((select count(*) = 1 from public.anchors), 'a signed-in user can read anchors');
  reset role;
  set local role anon;
  perform t.throws($q$select * from public.anchors$q$, '42501', 'anon cannot read anchors');
  perform t.throws($q$select * from public.profiles$q$, '42501', 'anon cannot read profiles');
  reset role;
end $$;

\echo ALL DB TESTS PASSED
