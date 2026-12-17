-- One-time WebAuthn challenges (passkey registration and login).
create table public.webauthn_challenges (
  id uuid primary key default gen_random_uuid(),
  challenge text not null,
  user_id uuid references public.profiles(id) on delete cascade,
  purpose text not null check (purpose in ('register','login')),
  expires_at timestamptz not null
);
alter table public.webauthn_challenges enable row level security;
revoke all on public.webauthn_challenges from anon, authenticated;
