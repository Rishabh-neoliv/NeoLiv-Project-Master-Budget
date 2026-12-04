-- Live updates (user, 2026-12-04: "when something changes it should change for everyone at the same time without
-- refreshing", "like editing a shared Google doc"). Two kinds of private Supabase Realtime channels:
--
--   project:<id>  who has the project open, which box each person is in (presence), what they're typing (broadcast),
--                 and "this project changed" after every save. Only people who may see the project (can_see_project,
--                 the same rule as the project page) can join, listen or send.
--   app           "something changed" (no names, ids or values), so lists, dashboards and the bell refresh. Any
--                 signed-in person listens; only the database sends.
--
-- The database itself announces every change (the triggers below), so nothing written through the API, a script
-- or the SQL editor is missed. A failed announcement never stops the change itself.
--
-- Run once in Supabase → SQL Editor. It can be run again.

-- ------------------------------------------------------------------ who may use which channel
-- (realtime.messages has row-level security switched on by Supabase: with no policy, nobody may use a private channel)
drop policy if exists "neoliv read live channels" on realtime.messages;
create policy "neoliv read live channels" on realtime.messages for select to authenticated using (
  realtime.topic() = 'app'
  or (realtime.topic() ~ '^project:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      and public.can_see_project(substring(realtime.topic() from 9)::uuid))
);

-- presence (who is here, which box) and what someone is typing; the "app" channel is the database's alone
drop policy if exists "neoliv send on project channels" on realtime.messages;
create policy "neoliv send on project channels" on realtime.messages for insert to authenticated with check (
  realtime.messages.extension in ('broadcast', 'presence')
  and realtime.topic() ~ '^project:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  and public.can_see_project(substring(realtime.topic() from 9)::uuid)
);

-- ------------------------------------------------------------------ the database announces every change
create or replace function public.announce_change() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  row_json jsonb;
  pid text;
begin
  begin
    if tg_op = 'DELETE' then row_json := to_jsonb(old); else row_json := to_jsonb(new); end if;
    pid := case when tg_table_name = 'projects' then row_json->>'id' else row_json->>'project_id' end;
    if pid is not null then
      perform realtime.send(jsonb_build_object('table', tg_table_name, 'op', lower(tg_op)), 'changed', 'project:' || pid, true);
    end if;
    perform realtime.send(jsonb_build_object('table', tg_table_name), 'changed', 'app', true);
  exception when others then
    null; -- live updates are a convenience: the change itself always goes through
  end;
  return null;
end $$;

do $$
declare t text;
begin
  foreach t in array array['projects', 'project_members', 'versions', 'activity', 'files', 'profiles', 'templates', 'audit_log'] loop
    execute format('drop trigger if exists announce_change on public.%I', t);
    execute format('create trigger announce_change after insert or update or delete on public.%I for each row execute function public.announce_change()', t);
  end loop;
end $$;

-- check: should list 8 tables
select event_object_table as "table" from information_schema.triggers where trigger_name = 'announce_change' and event_manipulation = 'INSERT' order by 1;
