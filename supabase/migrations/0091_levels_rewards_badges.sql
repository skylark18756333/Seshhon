-- 0091 Levels, rewards and badges (Sarah, 2026-12-15).
-- Still only meeting up counts: nothing here knows about drinks, venues or places, and there are no streaks.
--  * Founder badge, numbered, for the first 1,000 people to sign up (venue accounts don't count; 0092 lets staff in).
--    Everyone already signed up gets one in join order. Once 1,000 are given out, no more, ever.
--  * Bronze, silver and gold on Regular (catch-ups joined 10/25/50), Ringleader (friends joined yours 5/25/100),
--    Planner (3/15/50) and Social (friends 10/25/50).
--  * New badges: Crew Up (own a crew of 3+), Bestie, Recruiter (3 friends who joined Cruzy from your invite),
--    Big Group (in a catch-up of 6+), Daylight (5 daytime catch-ups), Birthday Hero (join a friend's birthday
--    catch-up), One Year (a year on Cruzy). Counters are plain totals, never which catch-up or where.
--  * Each badge step earned adds XP on top: +100 for bronze (or a one-step badge), +100 silver, +250 gold.
--  * Level rewards the database checks: themes Aurora and Ember from level 3, frames Pulse (2), Spectrum (5), Holo (10).
-- Needs 0040 and 0041 (and works without 0031 crews/besties, 0057 occasions, 0019 roles). Safe to run more than once.

alter table private.xp add column if not exists big integer not null default 0;
alter table private.xp add column if not exists daytime integer not null default 0;
alter table private.xp add column if not exists birthday integer not null default 0;

create table if not exists private.xp_big_seen (
  sesh_id uuid not null references public.seshes (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  primary key (sesh_id, user_id)
);
alter table private.xp_big_seen enable row level security;
revoke all on private.xp_big_seen from public, anon, authenticated;

-- Founders: a number each, in sign-up order.
create table if not exists private.founders (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  number integer not null unique,
  given_at timestamptz not null default now()
);
alter table private.founders enable row level security;
revoke all on private.founders from public, anon, authenticated;

do $f$ begin
  if not exists (select 1 from private.founders) then
    if to_regclass('private.roles') is not null then
      execute 'insert into private.founders (user_id, number)
               select id, row_number() over (order by created_at, id) from public.profiles p
               where not exists (select 1 from private.roles r where r.user_id = p.id)
               order by created_at, id limit 1000';
    else
      insert into private.founders (user_id, number)
      select id, row_number() over (order by created_at, id) from public.profiles order by created_at, id limit 1000;
    end if;
  end if;
end $f$;

-- New sign-ups get the next number while there are fewer than 1,000. A venue or staff role given later takes it away.
create or replace function private.give_founder() returns trigger language plpgsql security definer set search_path = public, private as $f$
begin
  begin
    perform pg_advisory_xact_lock(91001);
    if (select count(*) from private.founders) < 1000 then
      insert into private.founders (user_id, number) select new.id, coalesce(max(number), 0) + 1 from private.founders on conflict do nothing;
    end if;
  exception when others then return new;
  end;
  return new;
end $f$;
revoke all on function private.give_founder() from public, anon, authenticated;
drop trigger if exists profiles_founder on public.profiles;
create trigger profiles_founder after insert on public.profiles for each row execute function private.give_founder();

do $f$ begin
  if to_regclass('private.roles') is not null then
    execute $q$create or replace function private.drop_founder() returns trigger language plpgsql security definer set search_path = public, private as $g$
      begin delete from private.founders where user_id = new.user_id; return new; end $g$$q$;
    execute 'revoke all on function private.drop_founder() from public, anon, authenticated';
    execute 'drop trigger if exists roles_founder on private.roles';
    execute 'create trigger roles_founder after insert on private.roles for each row execute function private.drop_founder()';
    delete from private.founders f where exists (select 1 from private.roles r where r.user_id = f.user_id);
  end if;
end $f$;

-- Same as 0040, plus the Big Group, Daylight and Birthday counters. If anything goes wrong the join still works.
create or replace function private.xp_on_join() returns trigger
language plpgsql security definer set search_path = public, private as $f$
declare s public.seshes; n integer; members integer; at timestamptz; hr integer; bday boolean := false;
begin
  begin
    select * into s from public.seshes where id = new.sesh_id;
    if not found or new.user_id = s.creator then return new; end if;
    insert into private.xp_seen (sesh_id, user_id) values (new.sesh_id, new.user_id) on conflict do nothing;
    get diagnostics n = row_count;
    if n = 0 then return new; end if;
    perform private.add_xp(new.user_id, 50, 1, 0, 0);
    -- Daytime: the catch-up's time (planned ones) or now, 7 am to before 5 pm Perth time.
    at := greatest(s.created_at, now());
    hr := extract(hour from at at time zone 'Australia/Perth');
    if hr >= 7 and hr < 17 then update private.xp set daytime = daytime + 1 where user_id = new.user_id; end if;
    begin bday := (to_jsonb(s) ->> 'occasion') = 'birthday'; exception when others then bday := false; end;
    if bday then update private.xp set birthday = birthday + 1 where user_id = new.user_id; end if;
    select count(*) into members from public.sesh_members where sesh_id = new.sesh_id;
    if members >= 6 then
      -- Everyone in it counts once per catch-up (the marker goes when the catch-up is deleted).
      with fresh as (insert into private.xp_big_seen (sesh_id, user_id) select new.sesh_id, m.user_id from public.sesh_members m where m.sesh_id = new.sesh_id
                     on conflict do nothing returning user_id),
           rows as (insert into private.xp (user_id) select user_id from fresh on conflict do nothing)
      update private.xp set big = big + 1 where user_id in (select user_id from fresh);
    end if;
    insert into private.xp_seen (sesh_id, user_id) values (new.sesh_id, s.creator) on conflict do nothing;
    get diagnostics n = row_count;
    if s.created_at > now() then
      perform private.add_xp(s.creator, 20, 0, 0, n);
    else
      perform private.add_xp(s.creator, 20, 0, n, 0);
    end if;
  exception when others then
    return new;
  end;
  return new;
end $f$;
revoke all on function private.xp_on_join() from public, anon, authenticated;

-- Badge steps for a count: 0 none, 1 bronze, 2 silver, 3 gold.
create or replace function private.tier(n bigint, b integer, s integer, g integer) returns integer language sql immutable as $f$
  select case when n >= g then 3 when n >= s then 2 when n >= b then 1 else 0 end;
$f$;

-- Level n needs 50 x (n-1)^2 XP (as in 0040), counted on meet-up XP plus badge XP.
create or replace function private.level_json(u uuid) returns jsonb
language plpgsql stable security definer set search_path = public, private as $f$
declare x private.xp; pts integer; fr integer; crew integer := 0; bestie integer := 0; recruits integer; founder integer; joined_at timestamptz;
  t_reg integer; t_ring integer; t_plan integer; t_soc integer; badges text[] := '{}'; bonus integer := 0; total integer; lvl integer;
begin
  select * into x from private.xp where user_id = u;
  select count(*) into fr from public.friendships where state = 'accepted' and (requester = u or addressee = u);
  if to_regclass('private.crews') is not null then
    execute 'select count(*) from private.crews c where c.owner = $1 and (select count(*) from private.crew_members m where m.crew_id = c.id and m.state = ''member'') >= 3' into crew using u;
    execute 'select count(*) from private.besties where state = ''accepted'' and (requester = $1 or addressee = $1)' into bestie using u;
  end if;
  -- Friends who added you within 2 days of joining Cruzy: they came in on your invite.
  select count(*) into recruits from public.friendships f join public.profiles p on p.id = f.requester
    where f.addressee = u and f.state = 'accepted' and f.created_at < p.created_at + interval '2 days';
  select number into founder from private.founders where user_id = u;
  select created_at into joined_at from public.profiles where id = u;
  pts := coalesce(x.points, 0);
  t_reg := private.tier(coalesce(x.seshes, 0), 10, 25, 50);
  t_ring := private.tier(coalesce(x.hosted, 0), 5, 25, 100);
  t_plan := private.tier(coalesce(x.planned, 0), 3, 15, 50);
  t_soc := private.tier(fr, 10, 25, 50);
  if founder is not null then badges := array_append(badges, 'founder'); end if;
  if coalesce(x.seshes, 0) >= 1 then badges := array_append(badges, 'first_round'); end if;
  if t_reg > 0 then badges := array_append(badges, 'regular'); end if;
  if t_ring > 0 then badges := array_append(badges, 'ringleader'); end if;
  if t_plan > 0 then badges := array_append(badges, 'planner'); end if;
  if t_soc > 0 then badges := array_append(badges, 'social'); end if;
  if crew > 0 then badges := array_append(badges, 'crew_up'); end if;
  if bestie > 0 then badges := array_append(badges, 'bestie'); end if;
  if recruits >= 3 then badges := array_append(badges, 'recruiter'); end if;
  if coalesce(x.big, 0) >= 1 then badges := array_append(badges, 'big_group'); end if;
  if coalesce(x.daytime, 0) >= 5 then badges := array_append(badges, 'daylight'); end if;
  if coalesce(x.birthday, 0) >= 1 then badges := array_append(badges, 'birthday_hero'); end if;
  if joined_at < now() - interval '1 year' then badges := array_append(badges, 'one_year'); end if;
  -- +100 per one-step badge and per bronze, +100 silver, +250 gold.
  bonus := 100 * (cardinality(badges) - (t_reg > 0)::int - (t_ring > 0)::int - (t_plan > 0)::int - (t_soc > 0)::int)
    + (select coalesce(sum(case t when 1 then 100 when 2 then 200 when 3 then 450 else 0 end), 0) from unnest(array[t_reg, t_ring, t_plan, t_soc]) t);
  total := pts + bonus;
  lvl := floor(sqrt(total / 50.0))::integer + 1;
  return jsonb_build_object(
    'level', lvl, 'xp', total, 'next', 50 * lvl * lvl, 'from', 50 * (lvl - 1) * (lvl - 1), 'bonus', bonus,
    'seshes', coalesce(x.seshes, 0) + coalesce(x.hosted, 0) + coalesce(x.planned, 0), 'friends', fr,
    'founder', founder,
    'counts', jsonb_build_object('joined', coalesce(x.seshes, 0), 'hosted', coalesce(x.hosted, 0), 'planned', coalesce(x.planned, 0), 'friends', fr,
      'crew', crew, 'bestie', bestie, 'recruits', recruits, 'big', coalesce(x.big, 0), 'daytime', coalesce(x.daytime, 0),
      'birthday', coalesce(x.birthday, 0), 'days', greatest(0, floor(extract(epoch from now() - joined_at) / 86400))::int),
    'tiers', jsonb_build_object('regular', t_reg, 'ringleader', t_ring, 'planner', t_plan, 'social', t_soc),
    'badges', to_jsonb(badges));
end $f$;
revoke all on function private.level_json(uuid) from public, anon, authenticated;

-- Your own level, for the parts of the app it unlocks (reaction pack, bubble colour).
create or replace function public.my_level() returns jsonb language plpgsql stable security definer set search_path = public, private as $f$
declare j jsonb;
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  j := private.level_json(auth.uid());
  return jsonb_build_object('level', j -> 'level', 'founder', j -> 'founder');
end $f$;
revoke all on function public.my_level() from public, anon;
grant execute on function public.my_level() to authenticated;

-- New themes and frames, unlocked by level.
alter table private.profile_style drop constraint if exists profile_style_theme_check;
alter table private.profile_style add constraint profile_style_theme_check check (theme in ('neon', 'sunset', 'ocean', 'pop', 'lime', 'mono', 'aurora', 'ember'));
alter table private.profile_style drop constraint if exists profile_style_frame_check;
alter table private.profile_style add constraint profile_style_frame_check check (frame in ('glow', 'neon', 'gold', 'rainbow', 'none', 'pulse', 'spectrum', 'holo'));
alter table private.profile_style drop constraint if exists profile_style_badges_check;
alter table private.profile_style add constraint profile_style_badges_check check (cardinality(badges) <= 3);

create or replace function public.set_profile_style(p_theme text default null, p_frame text default null, p_badges text[] default null) returns jsonb
language plpgsql security definer set search_path = public, private as $f$
declare me uuid := auth.uid(); lvl integer;
begin
  if me is null then raise exception 'Sign in first.'; end if;
  lvl := (private.level_json(me) ->> 'level')::integer;
  if p_theme is not null and p_theme not in ('neon', 'sunset', 'ocean', 'pop', 'lime', 'mono', 'aurora', 'ember') then raise exception 'Pick one of the themes.'; end if;
  if p_theme in ('aurora', 'ember') and lvl < 3 then raise exception 'That theme unlocks at level 3.'; end if;
  if p_frame is not null and p_frame not in ('glow', 'neon', 'gold', 'rainbow', 'none', 'pulse', 'spectrum', 'holo') then raise exception 'Pick one of the frames.'; end if;
  if p_frame = 'pulse' and lvl < 2 then raise exception 'That frame unlocks at level 2.'; end if;
  if p_frame = 'spectrum' and lvl < 5 then raise exception 'That frame unlocks at level 5.'; end if;
  if p_frame = 'holo' and lvl < 10 then raise exception 'That frame unlocks at level 10.'; end if;
  if p_badges is not null and cardinality(p_badges) > 3 then raise exception 'Pick up to 3 badges to show.'; end if;
  insert into private.profile_style (user_id) values (me) on conflict do nothing;
  update private.profile_style set theme = coalesce(p_theme, theme), frame = coalesce(p_frame, frame),
    badges = coalesce(p_badges, badges), updated_at = now()
  where user_id = me;
  return public.profile_style(me);
end $f$;
revoke all on function public.set_profile_style(text, text, text[]) from public, anon;
grant execute on function public.set_profile_style(text, text, text[]) to authenticated;

notify pgrst, 'reload schema';
insert into private.migration_log (file) select '0091_levels_rewards_badges' where not exists (select 1 from private.migration_log where file = '0091_levels_rewards_badges');
