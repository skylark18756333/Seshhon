-- 0071: Admin website extras (Sarah, 2026-12-02 "5 yes", "2 yes", "1 yes", "2. lets do that").
-- 1. Moderation log: every admin action, with who did it and when, on its own page. Uses private.admin_log (0053).
--    Adds logging to the admin actions that weren't logged yet (account created/deleted, allowed back, new password,
--    report closed, venue request approved/declined, venue taken away, deal paused) and to every role change, even
--    one made in the Supabase SQL Editor (shown as "Supabase").
-- 2. Retention: of the people who signed up since counting started (0070), how many came back 1, 7 and 30 days later.
-- 3. Event popularity: how many times each event was opened, added to a sesh, added to a calendar, suggested to
--    friends, or had Get tickets tapped. Counts only: never who.
-- 4. Legal hold: when police or eSafety ask Cruzy to keep an account's records, an admin puts the account on hold.
--    Cruzy then keeps a copy of everything about it that would otherwise be deleted (sesh chats after 8 hours,
--    reports after 90 days, the account itself if deleted) until the hold is lifted. Friend messages are scrambled
--    on the phones, so the server can't read them and doesn't hold them. Holds are logged.
-- 5. Remove content: take down one thing (photo, cover, name, bio, username, nicknames, sesh chat messages, sesh and
--    crew names, a venue listing) without deleting the account. Logged.
-- 6. Word filter: slurs and obvious rude words are refused in names, usernames, bios, nicknames, sesh and crew names
--    and venue deal/event titles, on the server. Only new or changed text is checked, so nothing saved before changes.
-- 7. Review queue: a deal or event a venue adds or changes waits, hidden, until an admin approves it. (Venue sign-ups
--    already wait for approval in Admin > Venues.)

-- ---------------------------------------------------------------- 1. moderation log
create index if not exists admin_log_at on private.admin_log (at desc);

-- Who is being acted on, as text kept in the log (the account may be deleted later).
create or replace function private.who_is(u uuid) returns jsonb language sql stable security definer set search_path = public, private as $f$
  select jsonb_build_object('user', u, 'name', (select name from public.profiles where id = u), 'username', (select username from public.account_logins where user_id = u)) $f$;

-- Role changes: logged whoever makes them, including the SQL Editor (no signed-in admin).
create or replace function private.log_role_change() returns trigger language plpgsql security definer set search_path = public, private as $f$
begin
  begin
    insert into private.admin_log (admin, action, detail) values (auth.uid(), 'role_change',
      private.who_is(coalesce(new.user_id, old.user_id)) || jsonb_build_object('old', case when tg_op = 'INSERT' then null else old.role end, 'new', case when tg_op = 'DELETE' then null else new.role end));
  exception when others then null;
  end;
  return null;
end $f$;
drop trigger if exists log_role_change on private.roles;
create trigger log_role_change after insert or delete or update of role on private.roles for each row execute function private.log_role_change();

-- Accounts made by an admin on the website.
create or replace function private.log_admin_made() returns trigger language plpgsql security definer set search_path = public, private as $f$
begin
  begin
    if private.is_admin() and new.id <> auth.uid() then perform private.log_admin('account_created', jsonb_build_object('user', new.id, 'name', new.name)); end if;
  exception when others then null;
  end;
  return null;
end $f$;
drop trigger if exists log_admin_made on public.profiles;
create trigger log_admin_made after insert on public.profiles for each row execute function private.log_admin_made();

-- Venue requests decided by an admin (approving deletes the request, declining marks it rejected).
create or replace function private.log_claim() returns trigger language plpgsql security definer set search_path = public, private as $f$
begin
  begin
    if private.is_admin() then
      if tg_op = 'DELETE' and old.status = 'pending' then perform private.log_admin('venue_request_approved', private.who_is(old.user_id) || jsonb_build_object('venue_name', (select name from public.venues where id = old.venue_id)));
      elsif tg_op = 'UPDATE' and new.status = 'rejected' and old.status = 'pending' then perform private.log_admin('venue_request_declined', private.who_is(new.user_id) || jsonb_build_object('venue_name', (select name from public.venues where id = new.venue_id), 'reason', new.note));
      end if;
    end if;
  exception when others then null;
  end;
  return null;
end $f$;
drop trigger if exists log_claim on private.venue_claims;
create trigger log_claim after update or delete on private.venue_claims for each row execute function private.log_claim();

create or replace function public.admin_delete_account(p_user uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = public, private as $$
declare why text := btrim(coalesce(p_reason, ''));
begin
  perform private.require_admin();
  if p_user = auth.uid() then raise exception 'You can''t delete your own account from here.'; end if;
  if private.role_of(p_user) = 'admin' then raise exception 'That''s a Cruzy staff account. Take away its admin role in Supabase first.'; end if;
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

create or replace function public.admin_allow_back(p_id uuid) returns jsonb
language plpgsql security definer set search_path = public, private as $$
begin
  perform private.require_admin();
  update private.removed_accounts set username_hash = null, email_hash = null where id = p_id;
  perform private.log_admin('allowed_back', jsonb_build_object('reason', (select reason from private.removed_accounts where id = p_id)));
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.admin_set_password(p_user uuid, p_password text) returns jsonb
language plpgsql security definer set search_path = public, private as $$
begin
  perform private.require_admin();
  if p_user = auth.uid() then raise exception 'Change your own password on the You page.'; end if;
  if private.role_of(p_user) = 'admin' then raise exception 'That''s a Cruzy staff account. They can reset their own password by email.'; end if;
  if not exists (select 1 from public.account_logins where user_id = p_user) then raise exception 'That account has no username and password.'; end if;
  perform public.check_new_password(p_password);
  update auth.users set encrypted_password = extensions.crypt(p_password, extensions.gen_salt('bf', 10)), updated_at = now() where id = p_user;
  begin
    delete from auth.sessions where user_id = p_user;
  exception when undefined_table then null;
  end;
  delete from private.two_step_sessions where user_id = p_user;
  perform private.log_admin('new_password', private.who_is(p_user));
  return jsonb_build_object('ok', true, 'username', (select username from public.account_logins where user_id = p_user));
end;
$$;

create or replace function public.admin_dismiss_report(p_report uuid) returns jsonb
language plpgsql security definer set search_path = public, private as $$
declare r public.reports;
begin
  perform private.require_admin();
  select * into r from public.reports where id = p_report;
  if r.id is not null then
    perform private.log_admin('report_closed', private.who_is(r.reported) || jsonb_build_object('reason', r.reason, 'reported_at', r.created_at));
  end if;
  delete from public.reports where id = p_report;
  return public.admin_overview();
end;
$$;

create or replace function public.admin_remove_venue_account(p_user uuid, p_venue uuid) returns jsonb
language plpgsql security definer set search_path = public, private as $$
begin
  perform private.require_admin();
  perform private.log_admin('venue_removed', private.who_is(p_user) || jsonb_build_object('venue_name', (select name from public.venues where id = p_venue)));
  delete from public.venue_staff where user_id = p_user and venue_id = p_venue;
  if not exists (select 1 from public.venue_staff where user_id = p_user) then
    delete from private.roles where user_id = p_user and role = 'venue';
  end if;
  return public.admin_overview();
end;
$$;

create or replace function public.admin_pause_deal(p_deal uuid) returns jsonb
language plpgsql security definer set search_path = public, private as $$
begin
  perform private.require_admin();
  perform private.log_admin('deal_paused', (select jsonb_build_object('title', d.title, 'venue_name', v.name) from public.deals d left join public.venues v on v.id = d.venue_id where d.id = p_deal));
  update public.deals set active = false where id = p_deal;
  return public.admin_overview();
end;
$$;

-- The log page: newest first, 100 at a time (p_before = the oldest "at" already shown).
create or replace function public.admin_moderation_log(p_before timestamptz default null) returns jsonb language plpgsql stable security definer set search_path = public, private as $f$
begin
  perform private.require_admin();
  return coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'at', l.at, 'action', l.action, 'detail', l.detail,
      'who', case when l.admin is null then 'Supabase' else coalesce(p.name, 'A removed admin') end) order by l.at desc, l.id desc)
    from (select * from private.admin_log where p_before is null or at < p_before order by at desc, id desc limit 100) l left join public.profiles p on p.id = l.admin), '[]'::jsonb);
end $f$;

-- ---------------------------------------------------------------- 2. retention
-- One row per person: did they open the app again 1, 7 and 30+ days after signing up? Filled from active_days (0070).
create table if not exists private.came_back (user_id uuid primary key references public.profiles (id) on delete cascade, d1 boolean not null default false, d7 boolean not null default false, d30 boolean not null default false);
alter table private.came_back enable row level security;
revoke all on private.came_back from public, anon, authenticated;
create or replace function private.note_came_back() returns trigger language plpgsql security definer set search_path = public, private as $f$
declare joined date; n integer;
begin
  begin
    select (created_at at time zone 'Australia/Perth')::date into joined from public.profiles where id = new.user_id;
    n := new.day - joined;
    if n >= 1 then
      insert into private.came_back as c (user_id, d1, d7, d30) values (new.user_id, true, n >= 7, n >= 30)
      on conflict (user_id) do update set d1 = true, d7 = c.d7 or n >= 7, d30 = c.d30 or n >= 30;
    end if;
  exception when others then null;
  end;
  return null;
end $f$;
drop trigger if exists note_came_back on private.active_days;
create trigger note_came_back after insert on private.active_days for each row execute function private.note_came_back();
insert into private.came_back (user_id, d1, d7, d30)
  select a.user_id, true, bool_or(a.day - (p.created_at at time zone 'Australia/Perth')::date >= 7), bool_or(a.day - (p.created_at at time zone 'Australia/Perth')::date >= 30)
  from private.active_days a join public.profiles p on p.id = a.user_id where a.day - (p.created_at at time zone 'Australia/Perth')::date >= 1 group by a.user_id
on conflict (user_id) do nothing;

-- ---------------------------------------------------------------- 3. event popularity
create table if not exists private.event_counts (event_id uuid not null references public.events (id) on delete cascade, key text not null, n integer not null default 0, primary key (event_id, key));
alter table private.event_counts enable row level security;
revoke all on private.event_counts from public, anon, authenticated;
create or replace function public.event_tally(p_event uuid, p_kind text) returns void language plpgsql security definer set search_path = public, private as $f$
begin
  if auth.uid() is null or p_kind not in ('opened', 'sesh', 'calendar', 'phone_calendar', 'suggest', 'tickets') then return; end if;
  if not exists (select 1 from public.events where id = p_event) then return; end if;
  insert into private.event_counts as c (event_id, key, n) values (p_event, p_kind, 1) on conflict (event_id, key) do update set n = least(c.n + 1, 1000000);
end $f$;

-- Retention and event popularity for the Growth page.
create or replace function public.admin_growth_more() returns jsonb language plpgsql stable security definer set search_path = public, private as $f$
declare t date := private.today_perth(); since date := (select min(day) from private.active_days);
begin
  perform private.require_admin();
  return jsonb_build_object('since', since,
    'retention', (select jsonb_agg(jsonb_build_object('days', k.n,
        'joined', (select count(*) from public.profiles p where coalesce(private.role_of(p.id), 'user') = 'user' and (p.created_at at time zone 'Australia/Perth')::date >= since and (p.created_at at time zone 'Australia/Perth')::date <= t - k.n),
        'back', (select count(*) from public.profiles p join private.came_back c on c.user_id = p.id where coalesce(private.role_of(p.id), 'user') = 'user' and (p.created_at at time zone 'Australia/Perth')::date >= since and (p.created_at at time zone 'Australia/Perth')::date <= t - k.n
                   and case k.n when 1 then c.d1 when 7 then c.d7 else c.d30 end)) order by k.n)
      from (values (1), (7), (30)) k (n)),
    'events', coalesce((select jsonb_agg(x order by (x->>'total')::int desc) from (
      select jsonb_build_object('id', e.id, 'title', e.title, 'starts_at', e.starts_at, 'counts', jsonb_object_agg(c.key, c.n), 'total', sum(c.n) filter (where c.key <> 'opened')) x
      from private.event_counts c join public.events e on e.id = c.event_id where e.starts_at > now() - interval '30 days'
      group by e.id, e.title, e.starts_at order by sum(c.n) filter (where c.key <> 'opened') desc nulls last, sum(c.n) desc limit 20) y), '[]'::jsonb));
end $f$;

-- ---------------------------------------------------------------- 4. legal hold
create table if not exists private.legal_holds (user_id uuid primary key, name text, username text, reason text not null check (char_length(reason) between 3 and 300), placed_by uuid, placed_at timestamptz not null default now());
create table if not exists private.held_records (id bigserial primary key, user_id uuid not null, kind text not null, data jsonb not null, kept_at timestamptz not null default now());
create index if not exists held_records_user on private.held_records (user_id, kind);
alter table private.legal_holds enable row level security;
alter table private.held_records enable row level security;
revoke all on private.legal_holds, private.held_records from public, anon, authenticated;

create or replace function private.held(u uuid) returns boolean language sql stable security definer set search_path = public, private as $f$ select u is not null and exists (select 1 from private.legal_holds where user_id = u) $f$;
create or replace function private.held_in_sesh(s uuid) returns setof uuid language sql stable security definer set search_path = public, private as $f$
  select h.user_id from private.legal_holds h where exists (select 1 from public.sesh_members m where m.sesh_id = s and m.user_id = h.user_id) or exists (select 1 from public.seshes x where x.id = s and x.creator = h.user_id) $f$;

-- Before anything about a held account is deleted (by the 8-hour clean-up, the 90-day report expiry, the person, or
-- an admin), a copy goes into private.held_records. Never stops the delete.
create or replace function private.keep_held() returns trigger language plpgsql security definer set search_path = public, private as $f$
declare who uuid[];
begin
  begin
    if not exists (select 1 from private.legal_holds) then return old; end if;
    -- One IF per table: a record only has its own table's fields.
    if tg_table_name = 'messages' then who := array(select private.held_in_sesh(old.sesh_id) union select old.sender where private.held(old.sender));
    elsif tg_table_name = 'seshes' then
      who := array(select private.held_in_sesh(old.id));
      -- The whole chat goes too, in case the members list is cleared first.
      insert into private.held_records (user_id, kind, data) select u, 'messages (deleted)', to_jsonb(m) from unnest(who) u, public.messages m where m.sesh_id = old.id;
    elsif tg_table_name in ('reports', 'report_tally') then who := array(select x from unnest(array[old.reporter, old.reported]) x where private.held(x));
    elsif tg_table_name = 'friendships' then who := array(select x from unnest(array[old.requester, old.addressee]) x where private.held(x));
    elsif tg_table_name = 'blocks' then who := array(select x from unnest(array[old.blocker, old.blocked]) x where private.held(x));
    elsif tg_table_name = 'profiles' then who := array(select old.id where private.held(old.id));
    else who := array(select old.user_id where private.held(old.user_id));
    end if;
    insert into private.held_records (user_id, kind, data) select u, tg_table_name || ' (deleted)', to_jsonb(old) from unnest(who) u;
  exception when others then null;
  end;
  return old;
end $f$;
do $d$
declare t text;
begin
  foreach t in array array['public.messages', 'public.seshes', 'public.reports', 'private.report_tally', 'public.friendships', 'public.blocks', 'public.profiles', 'public.account_logins', 'private.two_step', 'public.sesh_members', 'public.age_checks'] loop
    execute format('drop trigger if exists keep_held on %s', t);
    execute format('create trigger keep_held before delete on %s for each row execute function private.keep_held()', t);
  end loop;
end $d$;

-- A copy of what Cruzy holds on the account right now. Passwords and codes are never copied (only scrambled anyway).
create or replace function private.hold_snapshot(u uuid) returns void language plpgsql security definer set search_path = public, private as $f$
begin
  insert into private.held_records (user_id, kind, data)
    select u, 'profiles', to_jsonb(p) from public.profiles p where p.id = u
    union all select u, 'account_logins', jsonb_build_object('username', l.username) from public.account_logins l where l.user_id = u
    union all select u, 'email', jsonb_build_object('email', t.email) from private.two_step t where t.user_id = u and t.email is not null
    union all select u, 'sign_in', (select jsonb_build_object('email', j->'email', 'phone', j->'phone', 'created_at', j->'created_at', 'last_sign_in_at', j->'last_sign_in_at') from (select to_jsonb(a) j from auth.users a where a.id = u) z)
    union all select u, 'age_checks', jsonb_build_object('provider', a.provider, 'result', a.result, 'created_at', a.created_at) from public.age_checks a where a.user_id = u
    union all select u, 'friendships', to_jsonb(f) from public.friendships f where f.requester = u or f.addressee = u
    union all select u, 'blocks', to_jsonb(b) from public.blocks b where b.blocker = u or b.blocked = u
    union all select u, 'reports', to_jsonb(r) from public.reports r where r.reporter = u or r.reported = u
    union all select u, 'seshes', to_jsonb(s) from public.seshes s where s.creator = u or exists (select 1 from public.sesh_members m where m.sesh_id = s.id and m.user_id = u)
    union all select u, 'messages', to_jsonb(m) from public.messages m where m.sender = u or exists (select 1 from public.sesh_members x where x.sesh_id = m.sesh_id and x.user_id = u)
    union all select u, 'birthday', to_jsonb(b) from private.birthdays b where b.user_id = u
    union all select u, 'gender', jsonb_build_object('gender', g.gender, 'women_only', g.women_only) from private.safety g where g.user_id = u
    union all select u, 'suspended', to_jsonb(s) from private.suspended s where s.user_id = u;
end $f$;

create or replace function public.admin_hold(p_user uuid, p_reason text) returns jsonb language plpgsql security definer set search_path = public, private as $f$
declare why text := btrim(coalesce(p_reason, ''));
begin
  perform private.require_admin();
  if not exists (select 1 from public.profiles where id = p_user) then raise exception 'That account has gone, so there is nothing new to hold.'; end if;
  if char_length(why) not between 3 and 300 then raise exception 'Say who asked and their reference (3 to 300 characters).'; end if;
  if private.held(p_user) then raise exception 'That account is already on hold.'; end if;
  insert into private.legal_holds (user_id, name, username, reason, placed_by) values (p_user, (select name from public.profiles where id = p_user), (select username from public.account_logins where user_id = p_user), why, auth.uid());
  perform private.hold_snapshot(p_user);
  perform private.log_admin('hold_placed', private.who_is(p_user) || jsonb_build_object('reason', why));
  return jsonb_build_object('ok', true);
end $f$;

-- Lifting a hold deletes the kept copies. The log keeps that the hold existed, who asked and who lifted it.
create or replace function public.admin_lift_hold(p_user uuid) returns jsonb language plpgsql security definer set search_path = public, private as $f$
declare h private.legal_holds;
begin
  perform private.require_admin();
  delete from private.legal_holds where user_id = p_user returning * into h;
  if h.user_id is null then raise exception 'That account isn''t on hold.'; end if;
  delete from private.held_records where user_id = p_user;
  perform private.log_admin('hold_lifted', jsonb_build_object('user', p_user, 'name', h.name, 'username', h.username, 'reason', h.reason));
  return jsonb_build_object('ok', true);
end $f$;

create or replace function public.admin_holds() returns jsonb language plpgsql stable security definer set search_path = public, private as $f$
begin
  perform private.require_admin();
  return coalesce((select jsonb_agg(jsonb_build_object('user', h.user_id, 'name', h.name, 'username', h.username, 'reason', h.reason, 'at', h.placed_at,
      'by', (select name from public.profiles where id = h.placed_by), 'gone', not exists (select 1 from public.profiles where id = h.user_id),
      'records', (select count(*) from private.held_records r where r.user_id = h.user_id)) order by h.placed_at desc) from private.legal_holds h), '[]'::jsonb);
end $f$;

-- Everything kept for one held account, for handing over. Each download is logged. Also takes a fresh copy first,
-- so anything new since the hold was placed is included.
create or replace function public.admin_hold_records(p_user uuid) returns jsonb language plpgsql security definer set search_path = public, private as $f$
declare h private.legal_holds;
begin
  perform private.require_admin();
  select * into h from private.legal_holds where user_id = p_user;
  if h.user_id is null then raise exception 'That account isn''t on hold.'; end if;
  if exists (select 1 from public.profiles where id = p_user) then
    delete from private.held_records where user_id = p_user and kind not like '%(deleted)';
    perform private.hold_snapshot(p_user);
  end if;
  perform private.log_admin('hold_downloaded', jsonb_build_object('user', p_user, 'name', h.name, 'username', h.username));
  return jsonb_build_object('account', jsonb_build_object('user', h.user_id, 'name', h.name, 'username', h.username), 'hold', jsonb_build_object('reason', h.reason, 'placed_at', h.placed_at), 'exported_at', now(),
    'records', coalesce((select jsonb_agg(jsonb_build_object('kind', r.kind, 'kept_at', r.kept_at, 'data', r.data) order by r.kind, r.id) from private.held_records r where r.user_id = p_user), '[]'::jsonb));
end $f$;

-- ---------------------------------------------------------------- 5. remove content
-- Take down one thing without deleting the whole account (for eSafety removal notices: 24 hours). Logged. If the
-- account is on legal hold, a copy of what was removed is kept first.
-- On an account (p_id = the person): photo, cover, name, bio, username, nicknames (written by or about them),
-- messages (their sesh chat messages still on the server), seshes (names, descriptions and covers of seshes they
-- made), crews (names of crews they made). p_id = a venue: venue (removes the listing and its deals).
create or replace function public.admin_remove_content(p_kind text, p_id uuid, p_reason text) returns jsonb language plpgsql security definer set search_path = public, private as $f$
declare why text := btrim(coalesce(p_reason, '')); n integer := 0; owner uuid := p_id; old jsonb; v_new text;
begin
  perform private.require_admin();
  if char_length(why) not between 3 and 200 then raise exception 'Say why it is being removed (3 to 200 characters).'; end if;
  if p_kind <> 'venue' then
    if not exists (select 1 from public.profiles where id = p_id) then raise exception 'That account has gone.'; end if;
    if private.role_of(p_id) = 'admin' and p_id <> auth.uid() then raise exception 'That''s a Cruzy staff account.'; end if;
  end if;
  if p_kind = 'photo' then
    select to_jsonb(x) into old from public.profile_photos x where user_id = p_id; delete from public.profile_photos where user_id = p_id;
  elsif p_kind = 'cover' then
    select jsonb_build_object('cover', cover) into old from private.profile_style where user_id = p_id and cover is not null; update private.profile_style set cover = null, updated_at = now() where user_id = p_id;
  elsif p_kind = 'name' then
    select jsonb_build_object('name', name) into old from public.profiles where id = p_id; update public.profiles set name = 'Cruzy member' where id = p_id;
  elsif p_kind = 'bio' then
    select jsonb_build_object('about', about) into old from public.profiles where id = p_id and about is not null; update public.profiles set about = null where id = p_id;
  elsif p_kind = 'username' then
    select jsonb_build_object('username', username) into old from public.account_logins where user_id = p_id;
    if old is null then raise exception 'That account has no username.'; end if;
    loop
      v_new := 'member' || lpad((floor(random() * 1000000))::int::text, 6, '0');
      exit when not exists (select 1 from public.account_logins where lower(username) = v_new);
    end loop;
    update public.account_logins set username = v_new where user_id = p_id;
  elsif p_kind = 'nicknames' then
    select jsonb_agg(to_jsonb(x)) into old from public.nicknames x where setter = p_id or target = p_id; delete from public.nicknames where setter = p_id or target = p_id;
  elsif p_kind = 'messages' then
    select jsonb_agg(to_jsonb(x)) into old from public.messages x where sender = p_id; delete from public.messages where sender = p_id;
  elsif p_kind = 'seshes' then
    select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'about', about, 'cover', cover)) into old from public.seshes where creator = p_id and (name is not null or about is not null or cover is not null);
    update public.seshes set name = null, about = null, cover = null where creator = p_id;
  elsif p_kind = 'crews' then
    select jsonb_agg(jsonb_build_object('id', id, 'name', name)) into old from private.crews c where c.owner = p_id; update private.crews c set name = 'Crew' where c.owner = p_id;
  elsif p_kind = 'venue' then
    select jsonb_build_object('name', name, 'kind', kind) into old from public.venues where id = p_id;
    if old is null then raise exception 'That venue has gone.'; end if;
    owner := null; delete from public.venues where id = p_id;
  else raise exception 'Pick what to remove.';
  end if;
  get diagnostics n = row_count;
  if owner is not null and private.held(owner) and old is not null then insert into private.held_records (user_id, kind, data) values (owner, p_kind || ' (removed by admin)', old); end if;
  perform private.log_admin('removed_' || p_kind, case when owner is null then jsonb_build_object('venue_name', old->>'name') else private.who_is(p_id) end || jsonb_build_object('reason', why, 'new_username', v_new, 'old_username', case when p_kind = 'username' then old->>'username' end));
  return jsonb_build_object('ok', true, 'changed', n, 'username', v_new);
end $f$;
revoke all on function public.admin_remove_content(text, uuid, text) from public, anon;
grant execute on function public.admin_remove_content(text, uuid, text) to authenticated;

-- ---------------------------------------------------------------- 6. word filter
-- Letters only, with look-alike numbers and symbols turned into letters (5h1t -> shit).
create or replace function private.plain_text(t text) returns text language sql immutable as $f$
  select translate(lower(coalesce(t, '')), '013457@$!|', 'oieastasii') $f$;
-- Slurs: refused anywhere, even run into other words or a username. Rude words: refused as their own word, so
-- Scunthorpe, cocktail, grape and Dickson are fine.
create or replace function private.rude(t text) returns boolean language sql immutable as $f$
  select regexp_replace(private.plain_text(t), '[^a-z]', '', 'g') ~ '(nigger|nigga|faggot|retard|tranny|trannie|wetback|coonass|boong|hitler|paedo|pedo(ph|f)ile|killyourself|fuck|motherf)'
      or regexp_replace(private.plain_text(t), '[^a-z]+', ' ', 'g') ~ '(^| )(cunt|cunts|kike|kikes|gook|gooks|nazi|nazis|rapist|rapists|kys|chink|chinks|spic|spics|coon|coons|fag|fags|dyke|abo|abos|boongs|gin|shit|shits|shitty|bullshit|bitch|bitches|whore|whores|slut|sluts|dick|dicks|dickhead|cock|cocks|pussy|pussies|wank|wanker|wankers|twat|twats|bastard|bastards|arsehole|asshole|prick|pricks|rape|raped|raping|rapes|porn|porno|nudes|cum|jizz|tits|titties|boobs|anal|dildo|nonce)( |$)' $f$;
create or replace function private.check_words() returns trigger language plpgsql security definer set search_path = public, private as $f$
declare bad boolean := false; j jsonb := to_jsonb(new); o jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) else '{}'::jsonb end; c text;
begin
  foreach c in array tg_argv loop
    if j->>c is not null and (j->>c) is distinct from (o->>c) and private.rude(j->>c) then bad := true; end if;
  end loop;
  if bad then raise exception 'That has a word Cruzy doesn''t allow. Try something else.' using errcode = 'check_violation'; end if;
  return new;
end $f$;
drop trigger if exists check_words on public.profiles;
create trigger check_words before insert or update of name, about on public.profiles for each row execute function private.check_words('name', 'about');
drop trigger if exists check_words on public.account_logins;
create trigger check_words before insert or update of username on public.account_logins for each row execute function private.check_words('username');
drop trigger if exists check_words on public.nicknames;
create trigger check_words before insert or update of nickname on public.nicknames for each row execute function private.check_words('nickname');
drop trigger if exists check_words on public.seshes;
create trigger check_words before insert or update of name, about on public.seshes for each row execute function private.check_words('name', 'about');
drop trigger if exists check_words on private.crews;
create trigger check_words before insert or update of name on private.crews for each row execute function private.check_words('name');
drop trigger if exists check_words on public.deals;
create trigger check_words before insert or update of title on public.deals for each row execute function private.check_words('title');

-- ---------------------------------------------------------------- 7. review queue for venue deals and events
alter table public.deals add column if not exists in_review boolean not null default false;
alter table public.deals add column if not exists want_active boolean;
-- A venue account adding a deal or event, or changing what it says or when, sends it for review. It stays hidden
-- until approved. Pausing or showing an already-approved one again needs no review. Admins skip the queue.
create or replace function private.deal_review() returns trigger language plpgsql security definer set search_path = public, private as $f$
begin
  if coalesce(private.role_of(auth.uid()), '') <> 'venue' then return new; end if;
  if tg_op = 'INSERT' or new.title is distinct from old.title or new.type is distinct from old.type or new.start_time is distinct from old.start_time
     or new.end_time is distinct from old.end_time or new.is_alcohol is distinct from old.is_alcohol or new.discount_pct is distinct from old.discount_pct or old.in_review then
    new.want_active := new.active; new.active := false; new.in_review := true;
  end if;
  return new;
end $f$;
drop trigger if exists zz_deal_review on public.deals;
create trigger zz_deal_review before insert or update on public.deals for each row execute function private.deal_review();

create or replace function public.admin_review_queue() returns jsonb language plpgsql stable security definer set search_path = public, private as $f$
begin
  perform private.require_admin();
  return jsonb_build_object(
    'items', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'venue', v.name, 'venue_id', v.id, 'type', d.type, 'title', d.title, 'is_alcohol', d.is_alcohol, 'discount_pct', d.discount_pct,
      'start_time', to_char(d.start_time, 'HH24:MI'), 'end_time', to_char(d.end_time, 'HH24:MI'), 'show', coalesce(d.want_active, true)) order by v.name, d.title)
      from public.deals d join public.venues v on v.id = d.venue_id where d.in_review), '[]'::jsonb),
    'claims', (select count(*) from private.venue_claims where status = 'pending'));
end $f$;
create or replace function public.admin_review_deal(p_deal uuid, p_ok boolean, p_note text default null) returns jsonb language plpgsql security definer set search_path = public, private as $f$
declare d public.deals; vn text;
begin
  perform private.require_admin();
  select * into d from public.deals where id = p_deal and in_review;
  if d.id is null then raise exception 'That one has already been checked.'; end if;
  select name into vn from public.venues where id = d.venue_id;
  if p_ok then
    update public.deals set active = coalesce(want_active, true), in_review = false, want_active = null where id = p_deal;
  else
    delete from public.deals where id = p_deal;
  end if;
  perform private.log_admin(case when p_ok then 'deal_approved' else 'deal_declined' end, jsonb_build_object('title', d.title, 'type', d.type, 'venue_name', vn, 'reason', nullif(btrim(coalesce(p_note, '')), '')));
  return jsonb_build_object('ok', true);
end $f$;
-- Which of my venue's deals and events are waiting for Cruzy, for the venue's own pages.
create or replace function public.venue_in_review() returns jsonb language sql stable security definer set search_path = public, private as $f$
  select coalesce(jsonb_agg(d.id), '[]'::jsonb) from public.deals d where d.in_review
    and (exists (select 1 from public.venue_staff s where s.venue_id = d.venue_id and s.user_id = auth.uid()) or private.is_admin()) $f$;

-- ---------------------------------------------------------------- permissions
revoke all on function private.check_words(), private.deal_review(), public.admin_review_queue(), public.admin_review_deal(uuid, boolean, text), public.venue_in_review() from public, anon;
grant execute on function public.admin_review_queue(), public.admin_review_deal(uuid, boolean, text), public.venue_in_review() to authenticated;
revoke all on function private.check_words(), private.deal_review() from authenticated;
revoke all on function private.who_is(uuid), private.log_role_change(), private.log_admin_made(), private.log_claim(), private.note_came_back(), private.held(uuid), private.held_in_sesh(uuid), private.keep_held(), private.hold_snapshot(uuid) from public, anon, authenticated;
revoke all on function public.admin_moderation_log(timestamptz), public.event_tally(uuid, text), public.admin_growth_more(), public.admin_hold(uuid, text), public.admin_lift_hold(uuid), public.admin_holds(), public.admin_hold_records(uuid) from public, anon;
grant execute on function public.admin_moderation_log(timestamptz), public.event_tally(uuid, text), public.admin_growth_more(), public.admin_hold(uuid, text), public.admin_lift_hold(uuid), public.admin_holds(), public.admin_hold_records(uuid) to authenticated;

insert into private.migration_log (file) values ('0071_moderation_log_holds');
