-- Sesh size (Sarah, 2026-12-02): a private (invite-only) sesh is 10 people max, the person who started it included.
-- A sesh that is live to all friends has no cap. Private events (0072) are 150 max.
-- Enforced by triggers, so it holds for every way in: planning, starting, inviting more, making a sesh invite-only,
-- and joining. Needs 0024. Safe to run more than once.

create or replace function private.sesh_size_invites() returns trigger
language plpgsql security definer set search_path = public, private as $f$
declare host uuid;
begin
  select creator into host from public.seshes where id = new.sesh_id;
  if new.user_id is distinct from host and (
       select count(*) from public.sesh_invites i where i.sesh_id = new.sesh_id and i.user_id is distinct from host and i.user_id <> new.user_id
     ) >= 9 then
    raise exception 'A private sesh is 10 people max, you included. Make it live to all friends for more.';
  end if;
  return new;
end $f$;
revoke all on function private.sesh_size_invites() from public, anon, authenticated;
drop trigger if exists sesh_size_invites on public.sesh_invites;
create trigger sesh_size_invites before insert on public.sesh_invites for each row execute function private.sesh_size_invites();

create or replace function private.sesh_size_members() returns trigger
language plpgsql security definer set search_path = public, private as $f$
begin
  if exists (select 1 from public.seshes s where s.id = new.sesh_id and s.private)
     and (select count(*) from public.sesh_members m where m.sesh_id = new.sesh_id and m.user_id <> new.user_id) >= 10 then
    raise exception 'This sesh is full: a private sesh is 10 people max.';
  end if;
  return new;
end $f$;
revoke all on function private.sesh_size_members() from public, anon, authenticated;
drop trigger if exists sesh_size_members on public.sesh_members;
create trigger sesh_size_members before insert on public.sesh_members for each row execute function private.sesh_size_members();

insert into private.migration_log (file) values ('0074_sesh_size');
