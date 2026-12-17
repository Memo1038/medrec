-- Tamper-evident patient record service: schema, immutability, access rules.
create extension if not exists pgcrypto;

-- ---------------------------------------------------------------- profiles
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  role text not null check (role in ('patient','doctor','admin')),
  status text not null default 'pending' check (status in ('pending','approved')),
  display_name text,
  patient_code text unique check (patient_code ~ '^[A-HJ-NP-Z2-9]{8}$'),
  phone text,
  created_at timestamptz not null default now(),
  check ((role = 'patient') = (patient_code is not null)),
  check (role <> 'patient' or status = 'approved')
);

-- Every self sign-up is a pending doctor. Only the server (admin API) can set
-- raw_app_meta_data, so only it can create a patient. raw_user_meta_data is
-- user-controlled and is never trusted for roles.
create function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.raw_app_meta_data ->> 'kind' = 'patient' then
    insert into public.profiles (id, role, status, display_name, patient_code, phone)
    values (new.id, 'patient', 'approved',
            new.raw_user_meta_data ->> 'display_name',
            new.raw_app_meta_data ->> 'patient_code',
            new.raw_app_meta_data ->> 'phone');
  else
    insert into public.profiles (id, role, status, display_name)
    values (new.id, 'doctor', 'pending', new.raw_user_meta_data ->> 'display_name');
  end if;
  return new;
end $$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------- events
create table public.patient_counters (
  patient_id uuid primary key references public.profiles(id),
  last_seq bigint not null default 0,
  last_hash text not null default repeat('0', 64)
);

create function public.create_counter() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.role = 'patient' then
    insert into public.patient_counters (patient_id) values (new.id);
  end if;
  return new;
end $$;

create trigger on_profile_created
  after insert on public.profiles
  for each row execute function public.create_counter();

create table public.events (
  patient_id uuid not null references public.profiles(id),
  seq bigint not null check (seq > 0),
  author_id uuid not null references public.profiles(id),
  author_role text not null check (author_role in ('doctor','patient')),
  type text not null check (type in ('med_add','med_stop','lab_add','dose_log','note_correction')),
  ciphertext bytea not null,
  prev_hash text not null check (prev_hash ~ '^[0-9a-f]{64}$'),
  hash text not null check (hash ~ '^[0-9a-f]{64}$'),
  supersedes bigint,
  created_at text not null check (created_at ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$'),
  day int not null,
  primary key (patient_id, seq),
  foreign key (patient_id, supersedes) references public.events (patient_id, seq),
  check (
    (author_role = 'doctor'  and type in ('med_add','med_stop','lab_add','note_correction')) or
    (author_role = 'patient' and type in ('dose_log','note_correction'))
  )
);
create index events_day_idx on public.events (day);

create function public.events_immutable() returns trigger
language plpgsql as $$
begin
  raise exception 'events are append-only' using errcode = '55000';
end $$;

create trigger events_no_update_delete
  before update or delete on public.events
  for each row execute function public.events_immutable();
create trigger events_no_truncate
  before truncate on public.events
  for each statement execute function public.events_immutable();

-- ---------------------------------------------------------------- access
create table public.grants (
  id uuid primary key default gen_random_uuid(),
  patient_id uuid not null references public.profiles(id),
  doctor_id uuid not null references public.profiles(id),
  created_at timestamptz not null default now(),
  revoked_at timestamptz
);
create unique index grants_one_active on public.grants (patient_id, doctor_id) where revoked_at is null;

create table public.grant_codes (
  id uuid primary key default gen_random_uuid(),
  patient_id uuid not null references public.profiles(id),
  code_hash text not null,
  expires_at timestamptz not null,
  used_at timestamptz,
  attempts int not null default 0
);

-- ---------------------------------------------------------------- patient identity
create table public.login_attempts (
  patient_code text primary key,
  failed_count int not null default 0,
  locked_until timestamptz
);

create table public.passkeys (
  user_id uuid not null references public.profiles(id) on delete cascade,
  credential_id text primary key,
  public_key text not null,
  counter bigint not null default 0,
  created_at timestamptz not null default now()
);

create table public.trusted_contacts (
  patient_id uuid not null references public.profiles(id),
  contact_id uuid not null references public.profiles(id),
  status text not null default 'pending' check (status in ('pending','active','revoked')),
  created_at timestamptz not null default now(),
  primary key (patient_id, contact_id),
  check (patient_id <> contact_id)
);

create table public.recovery_requests (
  id uuid primary key default gen_random_uuid(),
  patient_id uuid not null references public.profiles(id),
  secret_hash text not null,
  status text not null default 'pending' check (status in ('pending','approved','cancelled','completed')),
  approved_by uuid references public.profiles(id),
  eligible_at timestamptz,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------- anchors
create table public.anchors (
  day int primary key,
  root text not null check (root ~ '^[0-9a-f]{64}$'),
  tx_hash text not null,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------- append
-- The only way rows enter `events`. Callable by the service role only.
-- Optimistic concurrency: the caller hashes the event for seq = expected+1 and the
-- counter row moves only if it still matches (otherwise 40001 and the caller retries).
create function public.append_event(
  p_patient uuid, p_expected_seq bigint, p_prev_hash text, p_hash text,
  p_author uuid, p_author_role text, p_type text, p_ciphertext bytea,
  p_supersedes bigint, p_created_at text
) returns bigint
language plpgsql security definer set search_path = public as $$
declare
  v_author public.profiles;
  v_seq bigint := p_expected_seq + 1;
  v_rows int;
begin
  select * into v_author from public.profiles where id = p_author;
  if not found or v_author.status <> 'approved' or v_author.role <> p_author_role then
    raise exception 'author not allowed' using errcode = '42501';
  end if;
  if p_author_role = 'patient' and p_author <> p_patient then
    raise exception 'patients write only to their own file' using errcode = '42501';
  end if;
  if p_author_role = 'doctor' and not exists (
    select 1 from public.grants where patient_id = p_patient and doctor_id = p_author and revoked_at is null
  ) then
    raise exception 'no active grant' using errcode = '42501';
  end if;

  update public.patient_counters
     set last_seq = v_seq, last_hash = p_hash
   where patient_id = p_patient and last_seq = p_expected_seq and last_hash = p_prev_hash;
  get diagnostics v_rows = row_count;
  if v_rows <> 1 then
    raise exception 'sequence conflict' using errcode = '40001';
  end if;

  insert into public.events (patient_id, seq, author_id, author_role, type, ciphertext,
                             prev_hash, hash, supersedes, created_at, day)
  values (p_patient, v_seq, p_author, p_author_role, p_type, p_ciphertext,
          p_prev_hash, p_hash, p_supersedes, p_created_at,
          replace(left(p_created_at, 10), '-', '')::int);
  return v_seq;
end $$;

-- ---------------------------------------------------------------- RLS and privileges
alter table public.profiles          enable row level security;
alter table public.patient_counters  enable row level security;
alter table public.events            enable row level security;
alter table public.grants            enable row level security;
alter table public.grant_codes       enable row level security;
alter table public.login_attempts    enable row level security;
alter table public.passkeys          enable row level security;
alter table public.trusted_contacts  enable row level security;
alter table public.recovery_requests enable row level security;
alter table public.anchors           enable row level security;

create policy profiles_read_own on public.profiles for select to authenticated using (id = auth.uid());
create policy anchors_read on public.anchors for select to authenticated using (true);

-- Clients get nothing by default; only what is granted below.
revoke all on all tables in schema public from anon, authenticated;
revoke all on all functions in schema public from public, anon, authenticated;
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke execute on functions from public, anon, authenticated;
grant select on public.profiles, public.anchors to authenticated;
grant execute on function public.append_event(uuid,bigint,text,text,uuid,text,text,bytea,bigint,text) to service_role;
