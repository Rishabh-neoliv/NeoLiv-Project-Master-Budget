-- 0011: removing someone signs them out at once, and a Microsoft sign-in that isn't allowed can ask an admin for
-- access (user, 2026-12-04).
--   profiles.removed_at   set when an admin removes the person (Members → Remove…), cleared on Restore. Every page and
--                         API call checks it, so an open session stops working straight away (before, it ran on until
--                         the sign-in token expired, up to an hour).
--   end_sessions(uid)     ends all of a person's sign-ins (their refresh tokens), for the server only.
--   access_requests       "Ask an admin for access" from the sign-in page; admins and regional admins approve or
--                         decline them on Members. Read and written only by the server (no policies).
-- Run once in the Supabase SQL Editor. Safe to run again.

alter table public.profiles add column if not exists removed_at timestamptz;

-- people removed before this migration (their sign-in is already blocked)
update public.profiles p set removed_at = now()
  from auth.users u
  where u.id = p.id and u.banned_until is not null and u.banned_until > now() and p.removed_at is null;

create or replace function public.end_sessions(uid uuid) returns void
language sql security definer set search_path = '' as $$
  delete from auth.sessions where user_id = uid;
$$;
revoke all on function public.end_sessions(uuid) from public, anon, authenticated;
grant execute on function public.end_sessions(uuid) to service_role;

create table if not exists public.access_requests (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  name text not null default '',
  note text not null default '',
  status text not null default 'open' check (status in ('open', 'approved', 'declined')),
  created_at timestamptz not null default now(),
  decided_by uuid references public.profiles (id) on delete set null,
  decided_at timestamptz
);
-- one open request per email
create unique index if not exists access_requests_one_open on public.access_requests (lower(email)) where status = 'open';
alter table public.access_requests enable row level security;

-- Members and the bell update live when a request comes in (announce_change from migration 0010)
drop trigger if exists announce_change on public.access_requests;
create trigger announce_change after insert or update or delete on public.access_requests
  for each row execute function public.announce_change();

-- check: removed_at exists, the function and the table are there
select
  (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'profiles' and column_name = 'removed_at') as removed_at_column,
  (select count(*) from pg_proc where proname = 'end_sessions') as end_sessions_function,
  (select count(*) from information_schema.tables where table_schema = 'public' and table_name = 'access_requests') as access_requests_table,
  (select count(*) from public.profiles where removed_at is not null) as removed_people;
