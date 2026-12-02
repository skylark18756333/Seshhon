-- 0073: speed limits against hacked phones and bots (Sarah, 2026-12-02 "yes lets add that").
-- Set well above what a real person does, so real users never notice. Counts only, shown in Admin > Safety.
-- 1. Actions: each account can only do so many per minute and per hour. Going over quietly skips the extra
--    ones (the app carries on as normal) and adds one to that day's count in Admin > Safety.
--      sesh chat messages 30/min 600/hr, friend messages 30/min 600/hr, friend requests 20/min 100/hr,
--      sesh invites 100/min 400/hr, crew invites 50/min 200/hr, reports 10/min 40/hr (feedback already 10/day).
-- 2. Log-ins: login_gate() checks the password before the app logs in. 5 wrong passwords for one username
--    locks new log-ins to it for 15 minutes (people already logged in stay logged in). 40 wrong passwords
--    from one internet address in 10 minutes pauses that address for 10 minutes.
-- 3. admin_limits(): totals and the accounts that hit a limit in the last 7 days, for Admin > Safety.
-- Needs 0070 (private.tally, private.today_perth).

create table if not exists private.rate_counts (user_id uuid not null, key text not null, minute timestamptz not null, n integer not null default 0, primary key (user_id, key, minute));
create table if not exists private.limit_hits (day date not null, user_id uuid not null references public.profiles (id) on delete cascade, key text not null, n integer not null default 0, primary key (day, user_id, key));
create table if not exists private.login_tries (username text not null, ip text, at timestamptz not null default now());
create index if not exists login_tries_name on private.login_tries (username, at);
create index if not exists login_tries_ip on private.login_tries (ip, at);
alter table private.rate_counts enable row level security;
alter table private.limit_hits enable row level security;
alter table private.login_tries enable row level security;
revoke all on private.rate_counts, private.limit_hits, private.login_tries from public, anon, authenticated;

-- One more hit for the day's count, and for that account (never stops anything if it fails).
create or replace function private.note_limit(u uuid, k text) returns void language plpgsql security definer set search_path = public, private as $f$
begin
  perform private.tally('limit_' || k);
  if u is not null and exists (select 1 from public.profiles where id = u) then
    insert into private.limit_hits as h (day, user_id, key, n) values (private.today_perth(), u, k, 1) on conflict (day, user_id, key) do update set n = least(h.n + 1, 1000000);
  end if;
  if random() < 0.02 then delete from private.limit_hits where day < private.today_perth() - 30; end if;
exception when others then null;
end $f$;

-- Trigger: rate_gate(key, per minute, per hour). Over the limit skips the row; anything going wrong lets it through.
create or replace function private.rate_gate() returns trigger language plpgsql security definer set search_path = public, private as $f$
declare me uuid := auth.uid(); k text := tg_argv[0]; m timestamptz := date_trunc('minute', now()); a integer; b integer; over boolean := false;
begin
  if me is null then return new; end if;   -- the server itself (admin SQL, scheduled jobs) is never limited
  begin
    select coalesce(sum(n) filter (where minute = m), 0), coalesce(sum(n), 0) into a, b
      from private.rate_counts where user_id = me and key = k and minute > now() - interval '1 hour';
    over := a >= tg_argv[1]::integer or b >= tg_argv[2]::integer;
    if not over then
      insert into private.rate_counts as c (user_id, key, minute, n) values (me, k, m, 1) on conflict (user_id, key, minute) do update set n = c.n + 1;
      if random() < 0.01 then delete from private.rate_counts where minute < now() - interval '2 hours'; end if;
    end if;
  exception when others then over := false;
  end;
  if over then perform private.note_limit(me, k); return null; end if;
  return new;
end $f$;
revoke all on function private.note_limit(uuid, text), private.rate_gate() from public, anon, authenticated;

drop trigger if exists rate_gate on public.messages;
create trigger rate_gate before insert on public.messages for each row execute function private.rate_gate('message', '30', '600');
drop trigger if exists rate_gate on private.message_queue;
create trigger rate_gate before insert on private.message_queue for each row execute function private.rate_gate('friend_message', '30', '600');
drop trigger if exists rate_gate on public.friendships;
create trigger rate_gate before insert on public.friendships for each row when (new.state is distinct from 'blocked') execute function private.rate_gate('friend_request', '20', '100');
drop trigger if exists rate_gate on public.sesh_invites;
create trigger rate_gate before insert on public.sesh_invites for each row execute function private.rate_gate('sesh_invite', '100', '400');
drop trigger if exists rate_gate on private.crew_members;
create trigger rate_gate before insert on private.crew_members for each row when (new.state = 'invited') execute function private.rate_gate('crew_invite', '50', '200');
drop trigger if exists rate_gate on public.reports;
create trigger rate_gate before insert on public.reports for each row execute function private.rate_gate('report', '10', '40');

-- The app asks this before logging in with a username. Answers ok, wrong (with tries left) or locked (with minutes).
create or replace function public.login_gate(p_username text, p_password text) returns jsonb language plpgsql security definer set search_path = public, private as $f$
declare uname text := lower(btrim(coalesce(p_username, ''))); v_ip text; h text; fails integer; first_fail timestamptz; good boolean := false;
begin
  begin v_ip := nullif(btrim(split_part(coalesce(current_setting('request.headers', true)::json->>'x-forwarded-for', ''), ',', 1)), ''); exception when others then v_ip := null; end;
  if random() < 0.05 then delete from private.login_tries where at < now() - interval '1 day'; end if;
  if v_ip is not null and (select count(*) from private.login_tries t where t.ip = v_ip and at > now() - interval '10 minutes') >= 40 then
    perform private.note_limit(null, 'login_address');
    return jsonb_build_object('ok', false, 'locked', true, 'minutes', 10);
  end if;
  select count(*), min(at) into fails, first_fail from private.login_tries where username = uname and at > now() - interval '15 minutes';
  if fails >= 5 then
    return jsonb_build_object('ok', false, 'locked', true, 'minutes', greatest(1, ceil(extract(epoch from (first_fail + interval '15 minutes' - now())) / 60)::integer));
  end if;
  select u.encrypted_password into h from auth.users u where u.email = uname || '@users.seshon.invalid' and u.encrypted_password is not null and u.encrypted_password <> '' limit 1;
  -- Same hidden email Supabase Auth logs in with (0008). A username with no account takes as long as a wrong password.
  good := extensions.crypt(coalesce(p_password, ''), coalesce(h, '$2a$10$abcdefghijklmnopqrstuu5Ufh0EgMtOGzG8Q3vOSD4b3ZsJKKvJa')) = h;
  if good then
    delete from private.login_tries where username = uname;
    return jsonb_build_object('ok', true);
  end if;
  insert into private.login_tries (username, ip) values (uname, v_ip);
  if fails + 1 >= 5 then
    perform private.note_limit((select id from auth.users where email = uname || '@users.seshon.invalid' limit 1), 'login');
    return jsonb_build_object('ok', false, 'locked', true, 'minutes', 15);
  end if;
  return jsonb_build_object('ok', false, 'wrong', true, 'left', 5 - fails - 1);
end $f$;
revoke all on function public.login_gate(text, text) from public;
grant execute on function public.login_gate(text, text) to anon, authenticated;

-- Admin > Safety: limit hits each day (from admin_insights' daily counts) plus who hit them in the last 7 days.
create or replace function public.admin_limits() returns jsonb language plpgsql stable security definer set search_path = public, private as $f$
begin
  perform private.require_admin();
  return jsonb_build_object(
    'locked_now', (select count(*) from (select username from private.login_tries where at > now() - interval '15 minutes' group by username having count(*) >= 5) x),
    'accounts', coalesce((select jsonb_agg(x order by (x->>'hits')::int desc) from (
      select jsonb_build_object('id', h.user_id, 'name', p.name, 'username', (select l.username from public.account_logins l where l.user_id = h.user_id),
        'hits', sum(h.n), 'kinds', jsonb_agg(distinct h.key), 'last', max(h.day), 'suspended', exists (select 1 from private.suspended s where s.user_id = h.user_id)) x
      from private.limit_hits h join public.profiles p on p.id = h.user_id where h.day > private.today_perth() - 7
      group by h.user_id, p.name order by sum(h.n) desc limit 30) y), '[]'::jsonb));
end $f$;
revoke all on function public.admin_limits() from public, anon;
grant execute on function public.admin_limits() to authenticated;
insert into private.migration_log (file) values ('0073_rate_limits');
