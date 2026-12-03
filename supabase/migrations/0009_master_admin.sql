-- Master admin (agreed with Rishabh, 2026-12-03): an admin who may also open Administration → Master templates
-- (see, upload, download, make current), after re-entering their password (15 minutes). Only a master admin
-- makes another admin a master admin or takes it away, and there is always at least one. Every change goes into the
-- role activity log (lib/server/audit.ts). The app's rules are in lib/roles.ts and lib/server/master.ts.
--
-- Run once in Supabase → SQL Editor. It makes Rishabh (Rishabh.soni.ext@neoliv.in) the first master admin.

alter table public.profiles add column if not exists is_master boolean not null default false;

-- a master admin is always an admin too
update public.profiles set is_master = false where is_master and not is_admin;
alter table public.profiles drop constraint if exists master_is_admin;
alter table public.profiles add constraint master_is_admin check (not is_master or is_admin);

update public.profiles set is_master = true, is_admin = true where lower(email) = lower('Rishabh.soni.ext@neoliv.in');

-- check: should list Rishabh
select name, email, is_admin, is_master from public.profiles where is_master;
