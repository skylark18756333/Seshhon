-- Venue extras (Sarah, 2026-12-13): live "heading here" counts and listing views, weekly stats emails, food and entry
-- offers only (never drinks), several staff logins per venue, a Verified badge, paid "Featured" boosts, plus two fixes:
-- new venue sign-ups skip the 18+ check (they can't go green or add friends until approved or checked), and the
-- Admin account list gets a Venues filter. Counts only everywhere: nobody is named and no locations are kept.
-- Re-running is safe.

-- ---- New venue sign-ups skip the age check ----
create table if not exists private.venue_signups (user_id uuid primary key references auth.users (id) on delete cascade, at timestamptz not null default now());
create or replace function public.mark_venue_signup() returns void language plpgsql security definer set search_path = public, private as $f$
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  if exists (select 1 from public.profiles where id = auth.uid()) then return; end if;   -- only while signing up
  insert into private.venue_signups (user_id) values (auth.uid()) on conflict do nothing;
end $f$;
create or replace function private.venue_applicant(u uuid) returns boolean language sql stable security definer set search_path = public, private as $f$
  select exists (select 1 from private.venue_signups where user_id = u) and coalesce(private.role_of(u), 'user') = 'user'
$f$;
create or replace function public.api_sign_up(p_name text, p_birth_date date) returns jsonb language plpgsql security definer set search_path = public as $f$
declare today date := (now() at time zone 'Australia/Perth')::date;
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  if p_birth_date is null or p_birth_date > today or p_birth_date < date '1900-01-01' then raise exception 'Enter your date of birth.'; end if;
  if p_birth_date > (today - interval '18 years')::date then raise exception 'Cruzy is for people aged 18 and over.'; end if;
  if char_length(btrim(coalesce(p_name, ''))) not between 1 and 24 then raise exception 'Enter a first name of up to 24 characters.'; end if;
  if public.age_check_required() and not public.age_check_passed(auth.uid()) and not private.venue_applicant(auth.uid()) then
    raise exception 'Finish the age check first.';
  end if;
  insert into public.profiles (id, name, adult_confirmed_at, age_verified_at)
  values (auth.uid(), btrim(p_name), now(), (select max(decided_at) from public.age_checks where user_id = auth.uid() and result = 'passed'))
  on conflict (id) do update set name = excluded.name;
  return '{}'::jsonb;
end $f$;
-- A venue applicant can't add friends until approved (or until they pass the age check). Going green already needs it.
create or replace function private.applicant_no_friends() returns trigger language plpgsql security definer set search_path = public, private as $f$
begin
  if private.venue_applicant(new.requester) and public.age_check_required() and not public.age_check_passed(new.requester) then
    raise exception 'Venue sign-ups can''t add friends. Use a personal account for going out.';
  end if;
  return new;
end $f$;
drop trigger if exists applicant_no_friends on public.friendships;
create trigger applicant_no_friends before insert on public.friendships for each row execute function private.applicant_no_friends();

-- ---- Admin account list: a Venues filter ----
create or replace function public.admin_list_accounts(p_filter text, p_offset integer) returns jsonb language plpgsql stable security definer set search_path = public, private as $f$
declare f text := coalesce(p_filter, 'active');
begin
  perform private.require_admin();
  return (with b as (
    select p.id, p.name, p.created_at, l.username, st.updated_at last_active, su.at sus_at, su.reason sus_reason, coalesce(private.role_of(p.id), 'user') r
    from public.profiles p left join public.account_logins l on l.user_id = p.id left join public.statuses st on st.user_id = p.id left join private.suspended su on su.user_id = p.id
    where case f when 'venues' then coalesce(private.role_of(p.id), 'user') = 'venue'
      else coalesce(private.role_of(p.id), 'user') = 'user' and case f when 'active' then st.updated_at > now() - interval '7 days' and su.user_id is null when 'suspended' then su.user_id is not null else true end end)
  select jsonb_build_object('total', (select count(*) from b), 'list', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'username', x.username, 'role', x.r, 'created_at', x.created_at, 'me', x.id = auth.uid(),
      'last_active', x.last_active, 'suspended', case when x.sus_at is null then null else jsonb_build_object('at', x.sus_at, 'reason', x.sus_reason) end,
      'venue', (select v.name from public.venue_staff s join public.venues v on v.id = s.venue_id where s.user_id = x.id limit 1),
      'reports', (select count(*) from public.reports r where r.reported = x.id)) order by x.last_active desc nulls last, x.name)
    from (select * from b order by last_active desc nulls last, name offset greatest(coalesce(p_offset, 0), 0) limit 50) x), '[]'::jsonb)));
end $f$;

-- ---- Listing views and the live "heading here" count ----
create table if not exists private.venue_views (venue_id uuid not null references public.venues (id) on delete cascade, night date not null, n integer not null default 0, primary key (venue_id, night));
create or replace function public.venue_seen(p_venue uuid) returns void language plpgsql security definer set search_path = public, private as $f$
begin
  if auth.uid() is null or exists (select 1 from public.venue_staff where venue_id = p_venue and user_id = auth.uid()) then return; end if;
  if not exists (select 1 from public.venues where id = p_venue) then return; end if;
  insert into private.venue_views as w (venue_id, night, n) values (p_venue, public.night_of(), 1) on conflict (venue_id, night) do update set n = least(w.n + 1, 1000000);
end $f$;
-- Counts only. Heading here: people in a catch-up on now that's set to meet here, or has this venue as a stop still to do.
-- Later tonight: people in catch-ups planned here for later tonight. Thinking about it: people who voted for it tonight.
create or replace function public.venue_live(p_venue uuid) returns jsonb language plpgsql stable security definer set search_path = public, private as $f$
declare t date := public.night_of();
begin
  if not private.is_admin() then perform private.require_my_venue(p_venue); end if;
  return jsonb_build_object(
    'heading', (select count(distinct m.user_id) from public.seshes s join public.sesh_members m on m.sesh_id = s.id
      where s.ended_at is null and s.created_at <= now() and s.created_at > now() - interval '8 hours'
        and (s.locked_venue = p_venue or exists (select 1 from public.crawl_stops c where c.sesh_id = s.id and c.venue_id = p_venue and not coalesce(c.done, false)))),
    'later', (select count(distinct m.user_id) from public.seshes s join public.sesh_members m on m.sesh_id = s.id
      where s.ended_at is null and s.created_at > now() and s.created_at < now() + interval '12 hours'
        and (s.locked_venue = p_venue or exists (select 1 from public.crawl_stops c where c.sesh_id = s.id and c.venue_id = p_venue))),
    'voting', (select count(distinct x.user_id) from public.venue_votes x join public.seshes s on s.id = x.sesh_id
      where x.venue_id = p_venue and s.ended_at is null and s.locked_venue is null and s.created_at > now() - interval '8 hours'),
    'views_today', coalesce((select n from private.venue_views where venue_id = p_venue and night = t), 0),
    'views_week', coalesce((select sum(n) from private.venue_views where venue_id = p_venue and night > t - 7), 0),
    'views_last_week', coalesce((select sum(n) from private.venue_views where venue_id = p_venue and night > t - 14 and night <= t - 7), 0));
end $f$;

-- ---- Several staff logins per venue. Existing links are owners; owners add and remove staff. ----
alter table public.venue_staff add column if not exists is_owner boolean not null default true;
create or replace function private.require_venue_owner(p_venue uuid) returns void language plpgsql stable security definer set search_path = public, private as $f$
begin
  if exists (select 1 from public.venue_staff where venue_id = p_venue and user_id = auth.uid() and is_owner) then return; end if;
  if private.is_admin() then return; end if;
  raise exception 'Only the venue''s owner account can manage the team.';
end $f$;
create table if not exists private.venue_contacts (venue_id uuid primary key references public.venues (id) on delete cascade, email text check (email is null or (char_length(email) <= 254 and email ~* '^[^@\s<>]+@[^@\s<>]+\.[a-z]{2,}$')),
  weekly boolean not null default true, last_sent_at timestamptz);
create or replace function public.venue_team(p_venue uuid) returns jsonb language plpgsql stable security definer set search_path = public, private as $f$
begin
  if not private.is_admin() then perform private.require_my_venue(p_venue); end if;
  return jsonb_build_object(
    'me_owner', private.is_admin() or exists (select 1 from public.venue_staff where venue_id = p_venue and user_id = auth.uid() and is_owner),
    'team', coalesce((select jsonb_agg(jsonb_build_object('id', s.user_id, 'name', p.name, 'username', l.username, 'owner', s.is_owner, 'me', s.user_id = auth.uid(),
        'last_login', (select u.last_sign_in_at from auth.users u where u.id = s.user_id)) order by s.is_owner desc, p.name)
      from public.venue_staff s left join public.profiles p on p.id = s.user_id left join public.account_logins l on l.user_id = s.user_id where s.venue_id = p_venue), '[]'::jsonb),
    'email', (select email from private.venue_contacts where venue_id = p_venue),
    'weekly', coalesce((select weekly from private.venue_contacts where venue_id = p_venue), true));
end $f$;
create or replace function public.venue_add_staff(p_venue uuid, p_name text, p_username text, p_password text) returns jsonb language plpgsql security definer set search_path = public, private as $f$
declare uid uuid := gen_random_uuid(); uname text := lower(btrim(coalesce(p_username, ''))); nm text := btrim(coalesce(p_name, '')); mail text; code text := public.new_recovery_code(); col text; val text;
begin
  perform private.require_venue_owner(p_venue);
  if (select count(*) from public.venue_staff where venue_id = p_venue) >= 10 then raise exception 'A venue can have up to 10 logins.'; end if;
  if char_length(nm) not between 1 and 24 or nm ~ '[<>]' or private.rude(nm) then raise exception 'Enter a first name of up to 24 characters.'; end if;
  if uname !~ '^[a-z0-9_]{3,20}$' then raise exception 'Pick a username of 3 to 20 letters, numbers or _.'; end if;
  if private.rude(uname) then raise exception 'Pick a different username.'; end if;
  perform public.check_new_password(p_password);
  mail := public.login_email(uname);
  if exists (select 1 from public.account_logins where username = uname) or exists (select 1 from auth.users where lower(email) = mail) then raise exception 'That username is taken.'; end if;
  insert into auth.users (id, email, encrypted_password, email_confirmed_at, is_anonymous, raw_app_meta_data, created_at, updated_at)
  values (uid, mail, extensions.crypt(p_password, extensions.gen_salt('bf', 10)), now(), false, '{"provider": "email", "providers": ["email"]}'::jsonb, now(), now());
  for col, val in select * from (values ('instance_id', '00000000-0000-0000-0000-000000000000'), ('aud', 'authenticated'), ('role', 'authenticated'), ('raw_user_meta_data', '{}'), ('confirmation_token', ''),
      ('recovery_token', ''), ('email_change_token_new', ''), ('email_change_token_current', ''), ('email_change', ''), ('phone_change', ''), ('phone_change_token', ''), ('reauthentication_token', '')) v(c, x)
  loop
    if exists (select 1 from information_schema.columns where table_schema = 'auth' and table_name = 'users' and column_name = col) then
      execute format('update auth.users set %1$I = %2$L where id = %3$L and %1$I is null', col, val, uid);
    end if;
  end loop;
  insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
  values (uid::text, uid, jsonb_build_object('sub', uid::text, 'email', mail, 'email_verified', true), 'email', null, now(), now());
  insert into public.profiles (id, name, adult_confirmed_at) values (uid, nm, now());
  insert into public.account_logins (user_id, username, recovery_hash) values (uid, uname, extensions.crypt(public.recovery_code_key(code), extensions.gen_salt('bf', 8)));
  insert into private.roles (user_id, role) values (uid, 'venue');
  insert into public.venue_staff (venue_id, user_id, is_owner) values (p_venue, uid, false);
  if private.is_admin() then perform private.log_admin('venue_staff_added', jsonb_build_object('venue', p_venue, 'venue_name', (select name from public.venues where id = p_venue), 'username', uname)); end if;
  return jsonb_build_object('id', uid, 'name', nm, 'username', uname, 'recovery_code', code);
end $f$;
-- Removing a staff login deletes that login (it was made only for this venue). Owners can't be removed here.
create or replace function public.venue_remove_staff(p_venue uuid, p_user uuid) returns void language plpgsql security definer set search_path = public, private as $f$
begin
  perform private.require_venue_owner(p_venue);
  if not exists (select 1 from public.venue_staff where venue_id = p_venue and user_id = p_user and not is_owner) then raise exception 'Only staff logins can be removed here. Ask Cruzy to change an owner.'; end if;
  delete from public.venue_staff where venue_id = p_venue and user_id = p_user;
  if not exists (select 1 from public.venue_staff where user_id = p_user) and coalesce(private.role_of(p_user), '') = 'venue' then
    delete from auth.users where id = p_user;
  end if;
  if private.is_admin() then perform private.log_admin('venue_staff_removed', jsonb_build_object('venue', p_venue, 'venue_name', (select name from public.venues where id = p_venue))); end if;
end $f$;

-- ---- Weekly stats email (sent by the venue-weekly Edge Function each Monday morning, once email sending is set up) ----
create or replace function public.venue_set_weekly(p_venue uuid, p_email text, p_on boolean) returns jsonb language plpgsql security definer set search_path = public, private as $f$
declare m text := nullif(lower(btrim(coalesce(p_email, ''))), '');
begin
  perform private.require_my_venue(p_venue);
  if m is not null and (char_length(m) > 254 or m !~* '^[^@\s<>]+@[^@\s<>]+\.[a-z]{2,}$') then raise exception 'That email address doesn''t look right.'; end if;
  insert into private.venue_contacts (venue_id, email, weekly) values (p_venue, m, coalesce(p_on, true))
  on conflict (venue_id) do update set email = excluded.email, weekly = excluded.weekly;
  return public.venue_team(p_venue);
end $f$;
create table if not exists private.weekly_config (id integer primary key default 1 check (id = 1), url text not null, secret text not null);
insert into private.weekly_config (id, url, secret) values (1, 'https://xfwrhetohauzhqqhkibm.supabase.co/functions/v1/venue-weekly', encode(extensions.gen_random_bytes(24), 'hex')) on conflict (id) do nothing;
-- What the Edge Function sends: one row per venue with an email and weekly on, not sent in the last 6 days.
create or replace function public.venue_weekly_batch(p_secret text) returns jsonb language plpgsql security definer set search_path = public, private as $f$
declare t date := public.night_of();
begin
  if p_secret is null or p_secret is distinct from (select secret from private.weekly_config where id = 1) then raise exception 'Not allowed.'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('venue_id', v.id, 'name', v.name, 'email', c.email,
      'views', coalesce((select sum(n) from private.venue_views w where w.venue_id = v.id and w.night > t - 7), 0),
      'views_before', coalesce((select sum(n) from private.venue_views w where w.venue_id = v.id and w.night > t - 14 and w.night <= t - 7), 0),
      'picks', coalesce((select sum(picks) from private.venue_counts k where k.venue_id = v.id and k.night > t - 7), 0),
      'votes', coalesce((select sum(votes) from private.venue_counts k where k.venue_id = v.id and k.night > t - 7), 0),
      'stops', coalesce((select sum(stops) from private.venue_counts k where k.venue_id = v.id and k.night > t - 7), 0),
      'event_saves', coalesce((select sum(n) from private.event_counts ec join public.events e on e.id = ec.event_id where e.venue_id = v.id and ec.key in ('calendar', 'phone_calendar') and e.ends_at > now() - interval '7 days'), 0),
      'event_opens', coalesce((select sum(n) from private.event_counts ec join public.events e on e.id = ec.event_id where e.venue_id = v.id and ec.key = 'opened' and e.ends_at > now() - interval '7 days'), 0)))
    from private.venue_contacts c join public.venues v on v.id = c.venue_id
    where c.weekly and c.email is not null and (c.last_sent_at is null or c.last_sent_at < now() - interval '6 days')), '[]'::jsonb);
end $f$;
create or replace function public.venue_weekly_sent(p_secret text, p_venues uuid[]) returns void language plpgsql security definer set search_path = public, private as $f$
begin
  if p_secret is null or p_secret is distinct from (select secret from private.weekly_config where id = 1) then raise exception 'Not allowed.'; end if;
  update private.venue_contacts set last_sent_at = now() where venue_id = any (coalesce(p_venues, '{}'));
end $f$;
revoke all on function public.venue_weekly_batch(text), public.venue_weekly_sent(text, uuid[]) from public, anon, authenticated;
create or replace function private.venue_weekly_poke() returns void language plpgsql security definer set search_path = public, private as $f$
declare c private.weekly_config;
begin
  select * into c from private.weekly_config where id = 1;
  if not found or not exists (select 1 from pg_extension where extname = 'pg_net') then return; end if;
  execute 'select net.http_post(url := $1, headers := $2, body := $3)' using c.url, jsonb_build_object('Content-Type', 'application/json'), jsonb_build_object('secret', c.secret);
exception when others then null;
end $f$;
do $d$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('cruzy-venue-weekly', '0 1 * * 1', 'select private.venue_weekly_poke()');   -- Mondays 9 am Perth
  end if;
end $d$;

-- ---- Offers: food and entry only, never drinks ----
create or replace function public.venue_save_deal(p_deal uuid, p_venue uuid, p_type text, p_title text, p_start text, p_end text, p_is_alcohol boolean, p_discount integer, p_active boolean)
returns uuid language plpgsql security definer set search_path = public, private as $f$
declare t public.deal_type; st time; en time; out_id uuid;
begin
  perform private.require_my_venue(p_venue);
  if p_type = 'Drinks' or coalesce(p_is_alcohol, false) then raise exception 'Cruzy only lists food and entry offers, never drinks.'; end if;
  if p_type not in ('Food', 'Entry', 'Events') then raise exception 'Pick food or entry.'; end if;
  t := p_type::public.deal_type;
  if char_length(btrim(coalesce(p_title, ''))) not between 3 and 80 then raise exception 'Give it a title of 3 to 80 characters.'; end if;
  perform private.venue_text_ok(p_title, 'offer');
  begin st := p_start::time; en := p_end::time; exception when others then raise exception 'Pick a start and end time.'; end;
  if en <= st then raise exception 'It has to finish after it starts, on the same night (before midnight).'; end if;
  if p_discount is not null and p_discount not between 0 and 100 then raise exception 'The discount must be between 0 and 100%%.'; end if;
  if p_deal is null then
    insert into public.deals (venue_id, type, title, start_time, end_time, is_alcohol, discount_pct, active) values (p_venue, t, p_title, st, en, false, p_discount, coalesce(p_active, true)) returning id into out_id;
  else
    update public.deals set type = t, title = p_title, start_time = st, end_time = en, is_alcohol = false, discount_pct = p_discount, active = coalesce(p_active, true)
    where id = p_deal and venue_id = p_venue returning id into out_id;
    if out_id is null then raise exception 'That offer is not at this venue.'; end if;
  end if;
  return out_id;
end $f$;
create or replace function public.venue_offers(p_venue uuid) returns jsonb language sql stable security definer set search_path = public as $f$
  select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'type', d.type, 'title', d.title, 'start_time', to_char(d.start_time, 'HH24:MI'), 'end_time', to_char(d.end_time, 'HH24:MI'), 'discount_pct', d.discount_pct) order by d.start_time), '[]'::jsonb)
  from public.deals d where d.venue_id = p_venue and d.active and not coalesce(d.in_review, false) and d.type in ('Food', 'Entry') and not d.is_alcohol and auth.uid() is not null
$f$;

-- ---- Paid boosts: a venue pays to feature an event (or its listing) for 3 or 7 days. Cruzy approves, then invoices. ----
create table if not exists private.boost_prices (id integer primary key default 1 check (id = 1), three_day_cents integer not null default 2000, week_cents integer not null default 5000, max_live integer not null default 3);
insert into private.boost_prices (id) values (1) on conflict (id) do nothing;
create table if not exists private.boosts (
  id uuid primary key default gen_random_uuid(),
  venue_id uuid not null references public.venues (id) on delete cascade,
  event_id uuid references public.events (id) on delete cascade,
  days integer not null check (days in (3, 7)),
  price_cents integer not null,
  status text not null default 'requested' check (status in ('requested', 'approved', 'declined', 'cancelled')),
  starts_at timestamptz not null, ends_at timestamptz not null,
  invoice_id uuid, note text, created_by uuid, created_at timestamptz not null default now(), decided_at timestamptz
);
create index if not exists boosts_live on private.boosts (ends_at) where status = 'approved';
create or replace function private.featured_event(e uuid) returns boolean language sql stable security definer set search_path = public, private as $f$
  select exists (select 1 from private.boosts b where b.event_id = e and b.status = 'approved' and now() between b.starts_at and b.ends_at)
$f$;
create or replace function private.featured_venue(v uuid) returns boolean language sql stable security definer set search_path = public, private as $f$
  select exists (select 1 from private.boosts b where b.venue_id = v and b.event_id is null and b.status = 'approved' and now() between b.starts_at and b.ends_at)
$f$;
create or replace function public.venue_boosts(p_venue uuid) returns jsonb language plpgsql stable security definer set search_path = public, private as $f$
begin
  if not private.is_admin() then perform private.require_my_venue(p_venue); end if;
  return jsonb_build_object('prices', (select jsonb_build_object('three_day', three_day_cents, 'week', week_cents) from private.boost_prices where id = 1),
    'boosts', coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'event_id', b.event_id, 'title', coalesce((select e.title from public.events e where e.id = b.event_id), 'Your venue listing'),
      'days', b.days, 'price_cents', b.price_cents, 'status', b.status, 'starts_at', b.starts_at, 'ends_at', b.ends_at, 'note', b.note) order by b.created_at desc)
      from private.boosts b where b.venue_id = p_venue and (b.status in ('requested', 'approved') and b.ends_at > now() or b.decided_at > now() - interval '14 days')), '[]'::jsonb));
end $f$;
create or replace function public.venue_request_boost(p_venue uuid, p_event uuid, p_days integer, p_start date) returns jsonb language plpgsql security definer set search_path = public, private as $f$
declare pr private.boost_prices; st timestamptz; today date := (now() at time zone 'Australia/Perth')::date;
begin
  perform private.require_my_venue(p_venue);
  if p_days not in (3, 7) then raise exception 'Pick 3 days or a week.'; end if;
  if p_event is not null and not exists (select 1 from public.events where id = p_event and venue_id = p_venue and not in_review and active and ends_at > now()) then
    raise exception 'Feature an event once Cruzy has approved it.';
  end if;
  if exists (select 1 from private.boosts where venue_id = p_venue and event_id is not distinct from p_event and status = 'requested') then raise exception 'That one is already waiting for Cruzy.'; end if;
  if coalesce(p_start, today) < today or coalesce(p_start, today) > today + 90 then raise exception 'Pick a start date in the next 3 months.'; end if;
  select * into pr from private.boost_prices where id = 1;
  st := greatest(now(), (coalesce(p_start, today)::timestamp at time zone 'Australia/Perth'));
  insert into private.boosts (venue_id, event_id, days, price_cents, starts_at, ends_at, created_by)
  values (p_venue, p_event, p_days, case when p_days = 3 then pr.three_day_cents else pr.week_cents end, st, (coalesce(p_start, today) + p_days)::timestamp at time zone 'Australia/Perth', auth.uid());
  return public.venue_boosts(p_venue);
end $f$;
create or replace function public.venue_cancel_boost(p_boost uuid) returns jsonb language plpgsql security definer set search_path = public, private as $f$
declare vid uuid;
begin
  select venue_id into vid from private.boosts where id = p_boost and status = 'requested';
  if vid is null then raise exception 'Only a request still waiting can be cancelled. Ask Cruzy about an approved one.'; end if;
  perform private.require_my_venue(vid);
  update private.boosts set status = 'cancelled', decided_at = now() where id = p_boost;
  return public.venue_boosts(vid);
end $f$;
-- Approving makes it live at its start time and adds a draft invoice in Admin > Invoices to check and send.
create or replace function public.admin_review_boost(p_boost uuid, p_ok boolean, p_note text default null) returns jsonb language plpgsql security definer set search_path = public, private as $f$
declare b private.boosts; pr private.boost_prices; vn text; what text; inv jsonb;
begin
  perform private.require_admin();
  select * into b from private.boosts where id = p_boost and status = 'requested';
  if b.id is null then raise exception 'That one has already been checked.'; end if;
  select * into pr from private.boost_prices where id = 1;
  select name into vn from public.venues where id = b.venue_id;
  what := coalesce('Featured event: ' || (select title from public.events where id = b.event_id), 'Featured venue listing');
  if p_ok then
    if (select count(*) from private.boosts x where x.status = 'approved' and x.starts_at < b.ends_at and x.ends_at > b.starts_at) >= pr.max_live then
      raise exception 'There are already % featured spots taken for those days. Decline it, or ask the venue to pick other days.', pr.max_live;
    end if;
    inv := public.admin_save_invoice(null, b.venue_id, vn, jsonb_build_array(jsonb_build_object('text', what || ', ' || b.days || ' days from ' || to_char(b.starts_at at time zone 'Australia/Perth', 'DD Mon YYYY'), 'qty', 1, 'cents', b.price_cents)),
      'Featured on Cruzy, labelled "Featured".', (select email from private.venue_contacts where venue_id = b.venue_id));
    update private.boosts set status = 'approved', decided_at = now(), invoice_id = (inv->>'id')::uuid, note = nullif(btrim(coalesce(p_note, '')), '') where id = p_boost;
  else
    update private.boosts set status = 'declined', decided_at = now(), note = nullif(btrim(coalesce(p_note, '')), '') where id = p_boost;
  end if;
  perform private.log_admin(case when p_ok then 'boost_approved' else 'boost_declined' end, jsonb_build_object('venue_name', vn, 'title', what, 'days', b.days, 'reason', nullif(btrim(coalesce(p_note, '')), '')));
  return jsonb_build_object('ok', true, 'invoice', inv);
end $f$;
create or replace function public.admin_set_boost_prices(p_three_day integer, p_week integer, p_max integer) returns void language plpgsql security definer set search_path = public, private as $f$
begin
  perform private.require_admin();
  if p_three_day not between 0 and 100000 or p_week not between 0 and 100000 or p_max not between 1 and 10 then raise exception 'Prices must be up to $1,000 and featured spots 1 to 10.'; end if;
  update private.boost_prices set three_day_cents = p_three_day, week_cents = p_week, max_live = p_max where id = 1;
  perform private.log_admin('boost_prices', jsonb_build_object('three_day', p_three_day, 'week', p_week, 'max', p_max));
end $f$;

-- Review queue: everything from 0085 plus boost requests and the prices.
create or replace function public.admin_review_queue() returns jsonb language plpgsql stable security definer set search_path = public, private as $f$
begin
  perform private.require_admin();
  return jsonb_build_object(
    'items', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'venue', v.name, 'venue_id', v.id, 'type', d.type, 'title', d.title, 'is_alcohol', d.is_alcohol, 'discount_pct', d.discount_pct,
      'start_time', to_char(d.start_time, 'HH24:MI'), 'end_time', to_char(d.end_time, 'HH24:MI'), 'show', coalesce(d.want_active, true)) order by v.name, d.title)
      from public.deals d join public.venues v on v.id = d.venue_id where d.in_review), '[]'::jsonb),
    'listings', coalesce((select jsonb_agg(jsonb_build_object('venue_id', v.id, 'venue', v.name, 'about', (select a.about from private.venue_about_pending a where a.venue_id = v.id), 'old_about', v.about,
      'pictures', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'picture', p.picture, 'cover', p.is_cover) order by p.created_at) from public.venue_pictures p where p.venue_id = v.id and p.in_review), '[]'::jsonb)) order by v.name)
      from public.venues v where exists (select 1 from private.venue_about_pending a where a.venue_id = v.id) or exists (select 1 from public.venue_pictures p where p.venue_id = v.id and p.in_review)), '[]'::jsonb),
    'events', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'venue', v.name, 'venue_id', v.id, 'title', e.title, 'kind', e.kind, 'starts_at', e.starts_at, 'ends_at', e.ends_at, 'about', e.about,
      'link', e.source_url, 'picture', e.picture, 'repeats', (select count(*) from public.events x where x.series_id = e.series_id and x.in_review)) order by e.starts_at)
      from public.events e join public.venues v on v.id = e.venue_id where e.in_review and (e.series_id is null or e.id = (select x.id from public.events x where x.series_id = e.series_id and x.in_review order by x.starts_at limit 1))), '[]'::jsonb),
    'boosts', coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'venue', v.name, 'title', coalesce((select e.title from public.events e where e.id = b.event_id), 'Venue listing'),
      'days', b.days, 'price_cents', b.price_cents, 'starts_at', b.starts_at, 'ends_at', b.ends_at,
      'taken', (select count(*) from private.boosts x where x.status = 'approved' and x.starts_at < b.ends_at and x.ends_at > b.starts_at)) order by b.starts_at)
      from private.boosts b join public.venues v on v.id = b.venue_id where b.status = 'requested'), '[]'::jsonb),
    'boost_prices', (select jsonb_build_object('three_day', three_day_cents, 'week', week_cents, 'max', max_live) from private.boost_prices where id = 1),
    'claims', (select count(*) from private.venue_claims where status = 'pending'));
end $f$;

-- ---- Events tab and map: featured flags, verified badge, offers ----
create or replace function public.api_events() returns jsonb language sql stable security definer set search_path = public, private as $f$
  select coalesce(jsonb_agg(row_to_json(x)::jsonb order by x.featured desc, x.starts_at), '[]'::jsonb) from (
    select e.id, e.title, e.kind, e.place, e.lat, e.lng, e.starts_at, e.ends_at, e.source_url, e.time_to_confirm, e.about,
      e.venue_id, (select v.name from public.venues v where v.id = e.venue_id) venue_name, e.picture is not null has_picture, private.featured_event(e.id) featured
    from public.events e where e.active and not e.in_review and e.ends_at > now()) x
$f$;
create or replace function public.api_venues() returns jsonb language sql stable security definer set search_path = public, private as $f$
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', v.id, 'name', v.name, 'kind', v.kind, 'closes', v.closes, 'is_example', v.is_example,
      'average', t.average, 'ratings', coalesce(t.ratings, 0), 'my_stars', coalesce(mine.stars, 0), 'my_tags', coalesce(to_jsonb(mine.tags), '[]'::jsonb))
    || case when v.about is not null or cardinality(v.tags) > 0 or v.price_level is not null or v.accent is not null or vs.venue_id is not null
         then jsonb_build_object('tags', to_jsonb(v.tags), 'price', v.price_level, 'accent', v.accent, 'listed', true, 'verified', vs.venue_id is not null,
           'offers', (select count(*) from public.deals d where d.venue_id = v.id and d.active and not coalesce(d.in_review, false) and d.type in ('Food', 'Entry') and not d.is_alcohol),
           'featured', private.featured_venue(v.id)) else '{}'::jsonb end
    order by v.name), '[]'::jsonb)
  from public.venues v
  left join (select distinct venue_id from public.venue_staff) vs on vs.venue_id = v.id
  left join public.venue_ratings t on t.venue_id = v.id
  left join public.ratings mine on mine.venue_id = v.id and mine.user_id = auth.uid();
$f$;
revoke all on function public.api_venues() from public, anon;
grant execute on function public.api_venues() to authenticated;

revoke all on function public.mark_venue_signup(), public.venue_seen(uuid), public.venue_live(uuid), public.venue_team(uuid), public.venue_add_staff(uuid, text, text, text),
  public.venue_remove_staff(uuid, uuid), public.venue_set_weekly(uuid, text, boolean), public.venue_offers(uuid), public.venue_boosts(uuid),
  public.venue_request_boost(uuid, uuid, integer, date), public.venue_cancel_boost(uuid), public.admin_review_boost(uuid, boolean, text), public.admin_set_boost_prices(integer, integer, integer) from public, anon;
grant execute on function public.mark_venue_signup(), public.venue_seen(uuid), public.venue_live(uuid), public.venue_team(uuid), public.venue_add_staff(uuid, text, text, text),
  public.venue_remove_staff(uuid, uuid), public.venue_set_weekly(uuid, text, boolean), public.venue_offers(uuid), public.venue_boosts(uuid),
  public.venue_request_boost(uuid, uuid, integer, date), public.venue_cancel_boost(uuid), public.admin_review_boost(uuid, boolean, text), public.admin_set_boost_prices(integer, integer, integer) to authenticated;
revoke all on function private.venue_applicant(uuid), private.require_venue_owner(uuid), private.featured_event(uuid), private.featured_venue(uuid), private.venue_weekly_poke() from public, anon, authenticated;

notify pgrst, 'reload schema';
-- ---- Editing a repeat: copy title, kind, description, link and picture to every later date in the series ----
create or replace function public.venue_edit_series(p_event uuid) returns integer language plpgsql security definer set search_path = public, private as $f$
declare e public.events; n integer;
begin
  select * into e from public.events where id = p_event;
  if e.id is null or e.venue_id is null then raise exception 'That event isn''t at this venue.'; end if;
  perform private.require_my_venue(e.venue_id);
  if e.series_id is null then return 0; end if;
  update public.events x set title = e.title, kind = e.kind, about = e.about, source_url = e.source_url, picture = e.picture,
      starts_at = ((x.starts_at at time zone 'Australia/Perth')::date + (e.starts_at at time zone 'Australia/Perth')::time) at time zone 'Australia/Perth', ends_at = (((x.starts_at at time zone 'Australia/Perth')::date + (e.starts_at at time zone 'Australia/Perth')::time) at time zone 'Australia/Perth') + (e.ends_at - e.starts_at),
      in_review = e.in_review or x.in_review
    where x.series_id = e.series_id and x.venue_id = e.venue_id and x.id <> e.id and x.starts_at > e.starts_at;
  get diagnostics n = row_count;
  return n;
end $f$;

-- ---- Venue feedback: venues use send_feedback (website box); Admin > Feedback shows which venue sent it ----
create or replace function public.admin_feedback() returns jsonb language plpgsql stable security definer set search_path = public, private as $f$
begin
  perform private.require_admin();
  return coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'kind', f.kind, 'body', f.body, 'version', f.app_version, 'platform', f.platform, 'at', f.created_at, 'done', f.done_at is not null,
      'name', p.name, 'username', (select l.username from public.account_logins l where l.user_id = f.user_id),
      'venue', (select v.name from public.venue_staff s join public.venues v on v.id = s.venue_id where s.user_id = f.user_id limit 1)) order by (f.done_at is not null), f.created_at desc)
    from (select * from public.feedback where done_at is null or done_at > now() - interval '30 days' order by created_at desc limit 300) f left join public.profiles p on p.id = f.user_id), '[]'::jsonb);
end $f$;
revoke all on function public.venue_edit_series(uuid) from public, anon;
grant execute on function public.venue_edit_series(uuid) to authenticated;

insert into private.migration_log (file) select '0086_venue_extras' where not exists (select 1 from private.migration_log where file = '0086_venue_extras');
