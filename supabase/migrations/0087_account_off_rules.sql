-- 0087: Deactivate and delete rules (Sarah, 2026-12-14).
-- * Deactivate: you're hidden from everyone (friends, requests, catch-ups, map, pushes) and signed out everywhere.
--   Nothing is deleted. Logging in again brings the account straight back.
-- * Delete: the account is hidden and signed out at once, then removed for good by an hourly clean-up 24 hours later
--   (so always within 24 to 48 hours). Logging back in before then cancels the delete.
-- * Legal hold: an account on hold (police preservation notice, court order, serious open report) is never removed by
--   the clean-up, and admins can't delete it, until the hold is lifted. The hold covers that one person only.
-- Admin "Deactivate" (private.suspended, 0053) is separate: it bans sign-in and logging in can't undo it.

create table if not exists private.account_off (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  kind text not null check (kind in ('deactivated', 'deleting')),
  at timestamptz not null default now()
);
alter table private.account_off enable row level security;
revoke all on private.account_off from public, anon, authenticated;

create or replace function private.is_off(u uuid) returns boolean language sql stable security definer set search_path = public, private as $f$
  select u is not null and exists (select 1 from private.account_off where user_id = u) $f$;

-- Hidden from everyone: profiles can't be read by anyone else (this also drops them from the friends list,
-- requests and catch-up member names, which all join profiles with the reader's own rights) ...
drop policy if exists profiles_not_off on public.profiles;
create policy profiles_not_off on public.profiles as restrictive for select to authenticated
  using (id = auth.uid() or not private.is_off(id));

-- ... and the checks the server-side functions use treat them like a block.
create or replace function public.blocked_between(a uuid, b uuid) returns boolean
language sql stable security definer set search_path = public, private as $$
  select exists (select 1 from public.blocks where (blocker = a and blocked = b) or (blocker = b and blocked = a))
    or (a is distinct from b and (private.is_off(a) or private.is_off(b)));
$$;
create or replace function private.hidden_from_me(owner uuid) returns boolean
language sql stable security definer set search_path = public, private as $$
  select private.women_only_hidden(owner)
    or exists (select 1 from private.status_hides h where h.owner = hidden_from_me.owner and h.viewer = auth.uid())
    or (owner is distinct from auth.uid() and private.is_off(owner));
$$;
create or replace function private.hidden_for(p_owner uuid, p_viewer uuid) returns boolean
language sql stable security definer set search_path = public, private as $$
  select p_owner <> p_viewer and (
    (exists (select 1 from private.safety s where s.user_id = p_owner and s.women_only) and not private.in_safe_group(p_viewer))
    or exists (select 1 from private.status_hides h where h.owner = p_owner and h.viewer = p_viewer)
    or private.is_off(p_owner) or private.is_off(p_viewer));
$$;

-- Turns the account off: status to red, out of every catch-up, signed out on every phone and browser.
create or replace function private.turn_off(me uuid, p_kind text) returns void language plpgsql security definer set search_path = public, private, auth as $f$
begin
  insert into private.account_off (user_id, kind) values (me, p_kind) on conflict (user_id) do update set kind = excluded.kind, at = now();
  update public.statuses set colour = 'off', expires_at = null, updated_at = now() where user_id = me;
  delete from public.sesh_members where user_id = me;
  begin delete from auth.sessions where user_id = me; exception when undefined_table or insufficient_privilege then null; end;
  begin delete from private.two_step_sessions where user_id = me; exception when undefined_table then null; end;
end $f$;

create or replace function public.deactivate_account() returns jsonb language plpgsql security definer set search_path = public, private as $f$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'Sign in first.'; end if;
  if not exists (select 1 from public.account_logins where user_id = me) then
    raise exception 'Add a username and password first, so you can log back in.';
  end if;
  perform private.turn_off(me, 'deactivated');
  return jsonb_build_object('ok', true);
end $f$;

-- Deleting is now a pending delete. The clean-up below finishes it 24 hours later.
create or replace function public.delete_account() returns jsonb language plpgsql security definer set search_path = public, private as $f$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'Sign in first.'; end if;
  if private.role_of(me) = 'admin' then raise exception 'Staff accounts are removed by another admin.'; end if;
  perform private.turn_off(me, 'deleting');
  return jsonb_build_object('ok', true, 'gone_after', now() + interval '24 hours');
end $f$;

-- Logging in again turns the account back on (a deactivated one, or a delete still waiting).
create or replace function private.back_on_login() returns trigger language plpgsql security definer set search_path = public, private as $f$
begin
  begin delete from private.account_off where user_id = new.user_id; exception when others then null; end;
  return null;
end $f$;
drop trigger if exists back_on_login on auth.sessions;
create trigger back_on_login after insert on auth.sessions for each row execute function private.back_on_login();

-- Hourly clean-up: removes accounts whose delete is 24 hours old, unless they're on legal hold.
create or replace function private.purge_deleted_accounts() returns integer language plpgsql security definer set search_path = public, private as $f$
declare u uuid; n integer := 0;
begin
  for u in select o.user_id from private.account_off o where o.kind = 'deleting' and o.at < now() - interval '24 hours' and not private.held(o.user_id) loop
    begin
      delete from public.seshes where creator = u;
      delete from public.profiles where id = u;
      delete from auth.users where id = u;
      n := n + 1;
    exception when others then null;   -- try again next hour
    end;
  end loop;
  return n;
end $f$;
do $d$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('cruzy-purge-deleted-accounts', '23 * * * *', 'select private.purge_deleted_accounts()');
  end if;
end $d$;

-- Admins can't delete an account on legal hold (deactivate it instead).
create or replace function public.admin_delete_account(p_user uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = public, private as $$
declare why text := btrim(coalesce(p_reason, ''));
begin
  perform private.require_admin();
  if p_user = auth.uid() then raise exception 'You can''t delete your own account from here.'; end if;
  if private.role_of(p_user) = 'admin' then raise exception 'That''s a Cruzy staff account. Take away its admin role in Supabase first.'; end if;
  if private.held(p_user) then raise exception 'That account is on legal hold, so it can''t be deleted. Deactivate it instead, or lift the hold first.'; end if;
  if char_length(why) not between 3 and 200 then raise exception 'Say why this account is being removed (3 to 200 characters).'; end if;
  if not exists (select 1 from public.profiles where id = p_user) and not exists (select 1 from auth.users where id = p_user) then
    raise exception 'That account has already gone.';
  end if;
  perform private.log_admin('account_deleted', private.who_is(p_user) || jsonb_build_object('reason', why));
  insert into private.removed_accounts (removed_by, reason, username_hash, email_hash)
  values (auth.uid(), why,
    private.removed_key((select username from public.account_logins where user_id = p_user)),
    private.removed_key((select email from private.two_step where user_id = p_user)));
  delete from public.seshes where creator = p_user;
  delete from public.profiles where id = p_user;
  delete from auth.users where id = p_user;
  return jsonb_build_object('ok', true);
end;
$$;

-- is_off only answers yes/no, and the profiles rule needs it.
revoke all on function private.is_off(uuid) from public, anon;
grant execute on function private.is_off(uuid) to authenticated;
revoke all on function private.turn_off(uuid, text), private.back_on_login(), private.purge_deleted_accounts() from public, anon, authenticated;
revoke all on function public.deactivate_account(), public.delete_account() from public, anon;
grant execute on function public.deactivate_account(), public.delete_account() to authenticated;

insert into private.migration_log (file) select '0087_account_off_rules' where not exists (select 1 from private.migration_log where file = '0087_account_off_rules');
