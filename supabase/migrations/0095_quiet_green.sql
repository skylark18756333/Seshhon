-- Go green quietly (Sarah, 2026-12-17: "some people will want to be on green but won't want other people to know").
-- You > Friends > "Tell friends when I go green". When it's off, going green sends no "just went Green" push to
-- anyone. Friends still see you as green on their Home exactly as before; only the notification is skipped.
-- On by default (nobody is in private.quiet_green). Kept in private so friends can never read the setting.
-- Needs 0035. Safe to run more than once.

create table if not exists private.quiet_green (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  since timestamptz not null default now()
);
revoke all on private.quiet_green from public, anon, authenticated;

create or replace function public.my_green_alert() returns boolean
language sql stable security definer set search_path = public, private as $f$
  select auth.uid() is not null and not exists (select 1 from private.quiet_green where user_id = auth.uid());
$f$;

create or replace function public.set_green_alert(p_on boolean) returns boolean
language plpgsql security definer set search_path = public, private as $f$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'Log in first.'; end if;
  if coalesce(p_on, true) then delete from private.quiet_green where user_id = me;
  else insert into private.quiet_green (user_id) values (me) on conflict (user_id) do nothing;
  end if;
  return public.my_green_alert();
end;
$f$;
revoke all on function public.my_green_alert(), public.set_green_alert(boolean) from public, anon, authenticated;
grant execute on function public.my_green_alert(), public.set_green_alert(boolean) to authenticated;

-- Same as 0035, plus: nothing is sent when the person going green has switched the alert off.
create or replace function private.push_on_status() returns trigger
language plpgsql security definer set search_path = public, private as $f$
declare r record; n integer := 0; who text;
begin
  begin
    if new.colour = 'on' and new.expires_at > now()
       and (tg_op = 'INSERT' or old.colour is distinct from 'on' or old.expires_at is null or old.expires_at <= now())
       and not exists (select 1 from private.quiet_green q where q.user_id = new.user_id) then
      who := private.push_name(new.user_id);
      for r in
        select case when f.requester = new.user_id then f.addressee else f.requester end as friend
        from public.friendships f where f.state = 'accepted' and new.user_id in (f.requester, f.addressee)
      loop
        if exists (select 1 from public.statuses s where s.user_id = r.friend and s.colour <> 'off' and s.expires_at > now())
           and private.push_enqueue(r.friend, 'friend_green', new.user_id, who || ' just went Green', 'Open Cruzy to see who is out.', 'home', new.user_id::text, interval '3 hours') then
          n := n + 1;
        end if;
      end loop;
      if n > 0 then perform private.push_poke(); end if;
    end if;
  exception when others then
    null;
  end;
  return new;
end;
$f$;
revoke all on function private.push_on_status() from public, anon, authenticated;

insert into private.migration_log (file) select '0095_quiet_green' where not exists (select 1 from private.migration_log where file = '0095_quiet_green');
