-- 0070: more for the Admin website (Sarah, 2026-12-01 "all please"): Growth, Safety, App health, Costs and a Feedback inbox.
-- Counts only. Nothing here stores or shows anyone's location or messages.
-- 1. private.daily_counts: one number per day per thing (seshes made, invite links made/used, emails sent, push
--    notifications sent/given up, app problems). Seshes are deleted when they end, so they are counted as they start.
-- 2. private.active_days: which day each person opened the app (for weekly/monthly active users). Kept 35 days.
-- 3. private.report_tally: who was reported, when (kept 90 days), so repeat-reported accounts still show after a
--    report is dismissed.
-- 4. public.feedback: ideas and problems people send from the app (You > Send feedback). Separate from Reports.
-- 5. admin_insights(), admin_feedback(), admin_feedback_done(), send_feedback(), seen_today(), app_problem().

create table if not exists private.daily_counts (day date not null, key text not null, n integer not null default 0, primary key (day, key));
create table if not exists private.active_days (user_id uuid not null references public.profiles (id) on delete cascade, day date not null, primary key (day, user_id));
create table if not exists private.report_tally (reported uuid not null references public.profiles (id) on delete cascade, reporter uuid, at timestamptz not null default now());
create index if not exists report_tally_reported on private.report_tally (reported, at);
create table if not exists public.feedback (id uuid primary key default gen_random_uuid(), user_id uuid references public.profiles (id) on delete set null, kind text not null check (kind in ('idea', 'problem', 'other')), body text not null check (char_length(body) between 3 and 1000), app_version text check (char_length(app_version) <= 40), platform text check (char_length(platform) <= 20), created_at timestamptz not null default now(), done_at timestamptz);
alter table private.daily_counts enable row level security;
alter table private.active_days enable row level security;
alter table private.report_tally enable row level security;
alter table public.feedback enable row level security;
revoke all on private.daily_counts, private.active_days, private.report_tally, public.feedback from public, anon, authenticated;

create or replace function private.today_perth() returns date language sql stable as $f$ select (now() at time zone 'Australia/Perth')::date $f$;
create or replace function private.tally(p_key text, p_n integer default 1) returns void language sql security definer set search_path = public, private as $f$
  insert into private.daily_counts as c (day, key, n) values (private.today_perth(), p_key, greatest(coalesce(p_n, 1), 0)) on conflict (day, key) do update set n = least(c.n + excluded.n, 1000000) $f$;
revoke all on function private.tally(text, integer), private.today_perth() from public, anon, authenticated;

-- Counting triggers. Each one swallows its own errors, so counting can never stop the real thing happening.
create or replace function private.count_thing() returns trigger language plpgsql security definer set search_path = public, private as $f$
begin
  begin
    if tg_table_name = 'seshes' then perform private.tally('sesh_made');
    elsif tg_table_name = 'sesh_members' then perform private.tally('sesh_joined');
    elsif tg_table_name = 'quick_invites' then perform private.tally('invite_made');
    elsif tg_table_name in ('two_step_sends', 'reset_sends') then perform private.tally('email');
    elsif tg_table_name = 'blocks' then perform private.tally('block');
    elsif tg_table_name = 'reports' and new.reported is not null then insert into private.report_tally (reported, reporter) values (new.reported, new.reporter);
    end if;
  exception when others then null;
  end;
  return null;
end $f$;
drop trigger if exists count_sesh_made on public.seshes;
create trigger count_sesh_made after insert on public.seshes for each row execute function private.count_thing();
drop trigger if exists count_sesh_joined on public.sesh_members;
create trigger count_sesh_joined after insert on public.sesh_members for each row execute function private.count_thing();
drop trigger if exists count_invite_made on private.quick_invites;
create trigger count_invite_made after insert on private.quick_invites for each row execute function private.count_thing();
drop trigger if exists count_email on private.two_step_sends;
create trigger count_email after insert on private.two_step_sends for each row execute function private.count_thing();
drop trigger if exists count_email on private.reset_sends;
create trigger count_email after insert on private.reset_sends for each row execute function private.count_thing();
drop trigger if exists count_block on public.blocks;
create trigger count_block after insert on public.blocks for each row execute function private.count_thing();
drop trigger if exists count_report on public.reports;
create trigger count_report after insert on public.reports for each row execute function private.count_thing();

-- Invite links used: request_friend (0051) again, plus a count each time a code makes or completes a friendship.
create or replace function public.request_friend(p_code text) returns jsonb language plpgsql security definer set search_path = public as $f$
declare me uuid := auth.uid(); v_code text := upper(btrim(coalesce(p_code, ''))); other public.profiles; f public.friendships; quick boolean := false;
begin
  if me is null then raise exception 'Sign in first.'; end if;
  if not exists (select 1 from public.profiles where id = me) then raise exception 'Finish signing up first.'; end if;
  select p.* into other from private.quick_invites q join public.profiles p on p.id = q.owner where q.code = v_code and q.expires_at > now();
  if found then quick := true; else select * into other from public.profiles where invite_code = v_code; end if;
  if other.id is null then raise exception 'That invite link is not valid or has run out. Ask for a new one.'; end if;
  if other.id = me then raise exception 'That is your own invite link.'; end if;
  select * into f from public.friendships where (requester = me and addressee = other.id) or (requester = other.id and addressee = me);
  if found then
    if f.state = 'blocked' then raise exception 'That invite link is not valid.'; end if;
    if f.state = 'requested' and (f.addressee = me or quick) then
      update public.friendships set state = 'accepted' where id = f.id;
      perform private.tally('invite_used');
      return jsonb_build_object('name', other.name, 'state', 'accepted');
    end if;
    return jsonb_build_object('name', other.name, 'state', f.state);
  end if;
  if private.hidden_from_me(other.id) then raise exception 'That invite link is not valid.'; end if;
  perform private.tally('invite_used');
  if quick then
    -- Sent as a request and accepted at once, so the link's owner gets the usual "accepted" notification.
    insert into public.friendships (requester, addressee) values (me, other.id) returning * into f;
    update public.friendships set state = 'accepted' where id = f.id;
    return jsonb_build_object('name', other.name, 'state', 'accepted');
  end if;
  insert into public.friendships (requester, addressee) values (me, other.id);
  return jsonb_build_object('name', other.name, 'state', 'requested');
end $f$;

-- Push: count notifications handed to Expo, tokens Expo says are dead, and ones given up after 3 tries (0035 again).
create or replace function public.push_take(p_limit integer default 50) returns jsonb
language plpgsql security definer set search_path = public, private as $$
declare out jsonb; n integer;
begin
  delete from private.push_queue q where q.attempts >= 3 and (q.claimed_at is null or q.claimed_at < now() - interval '2 minutes');
  get diagnostics n = row_count;
  if n > 0 then perform private.tally('push_failed', n); end if;
  delete from private.push_queue q
  where not exists (select 1 from private.push_tokens t where t.user_id = q.recipient)
     or not coalesce((select s.enabled from private.push_settings s where s.user_id = q.recipient and s.kind = q.kind),
                     (select k.default_on from private.push_kinds k where k.kind = q.kind), false);
  with picked as (
    select id from private.push_queue
    where claimed_at is null or claimed_at < now() - interval '2 minutes'
    order by id limit least(greatest(coalesce(p_limit, 50), 1), 100) for update skip locked
  ), claimed as (
    update private.push_queue q set claimed_at = now(), attempts = q.attempts + 1
    from picked where q.id = picked.id returning q.*
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', c.id, 'title', c.title, 'body', c.body, 'data', c.data,
    'tokens', (select coalesce(jsonb_agg(t.token), '[]'::jsonb) from private.push_tokens t where t.user_id = c.recipient)
  ) order by c.id), '[]'::jsonb) into out from claimed c;
  return out;
end;
$$;
create or replace function public.push_finish(p_done bigint[], p_dead_tokens text[] default '{}') returns jsonb
language plpgsql security definer set search_path = public, private as $$
declare n integer;
begin
  delete from private.push_queue where id = any (coalesce(p_done, '{}'::bigint[]));
  get diagnostics n = row_count;
  if n > 0 then perform private.tally('push_sent', n); end if;
  delete from private.push_tokens where token = any (coalesce(p_dead_tokens, '{}'::text[]));
  get diagnostics n = row_count;
  if n > 0 then perform private.tally('push_dead', n); end if;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.push_take(integer), public.push_finish(bigint[], text[]) from public, anon, authenticated;
grant execute on function public.push_take(integer), public.push_finish(bigint[], text[]) to service_role;

-- The app says "I'm here" once a day per person (phone and website), for active-user counts. Keeps 35 days.
create or replace function public.seen_today() returns void language plpgsql security definer set search_path = public, private as $f$
begin
  if auth.uid() is null or not exists (select 1 from public.profiles where id = auth.uid()) then return; end if;
  insert into private.active_days (user_id, day) values (auth.uid(), private.today_perth()) on conflict do nothing;
  if random() < 0.02 then delete from private.active_days where day < private.today_perth() - 35; delete from private.report_tally where at < now() - interval '90 days'; end if;
end $f$;

-- The app reports a problem it hit: only the kind, never details. Works before sign-in (failed logins, the human check).
create or replace function public.app_problem(p_kind text) returns void language plpgsql security definer set search_path = public, private as $f$
begin
  if p_kind not in ('crash', 'login_failed', 'signup_failed', 'turnstile') then return; end if;
  if coalesce((select n from private.daily_counts where day = private.today_perth() and key = 'problem_' || p_kind), 0) >= 5000 then return; end if;
  perform private.tally('problem_' || p_kind);
end $f$;

-- Feedback from the app. Up to 10 a day per person.
create or replace function public.send_feedback(p_kind text, p_body text, p_version text default null, p_platform text default null) returns jsonb language plpgsql security definer set search_path = public, private as $f$
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  if coalesce(p_kind, '') not in ('idea', 'problem', 'other') then raise exception 'Pick idea, problem or something else.'; end if;
  if char_length(btrim(coalesce(p_body, ''))) not between 3 and 1000 then raise exception 'Write a few words (up to 1000 characters).'; end if;
  if (select count(*) from public.feedback where user_id = auth.uid() and created_at > now() - interval '1 day') >= 10 then raise exception 'Thanks! That''s plenty for today. Send more tomorrow.'; end if;
  insert into public.feedback (user_id, kind, body, app_version, platform) values (auth.uid(), p_kind, btrim(p_body), left(p_version, 40), left(p_platform, 20));
  return jsonb_build_object('ok', true);
end $f$;

create or replace function public.admin_feedback() returns jsonb language plpgsql stable security definer set search_path = public, private as $f$
begin
  perform private.require_admin();
  return coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'kind', f.kind, 'body', f.body, 'version', f.app_version, 'platform', f.platform, 'at', f.created_at, 'done', f.done_at is not null,
      'name', p.name, 'username', (select l.username from public.account_logins l where l.user_id = f.user_id)) order by (f.done_at is not null), f.created_at desc)
    from (select * from public.feedback where done_at is null or done_at > now() - interval '30 days' order by created_at desc limit 300) f left join public.profiles p on p.id = f.user_id), '[]'::jsonb);
end $f$;
-- Done: mark it handled (kept 30 days, then gone). p_delete removes it straight away.
create or replace function public.admin_feedback_done(p_id uuid, p_delete boolean default false) returns void language plpgsql security definer set search_path = public, private as $f$
begin
  perform private.require_admin();
  if coalesce(p_delete, false) then delete from public.feedback where id = p_id; else update public.feedback set done_at = coalesce(done_at, now()) where id = p_id; end if;
  delete from public.feedback where done_at < now() - interval '30 days';
end $f$;

-- Everything for Growth, Safety, App health and Costs in one call. Days are Perth days, last 30.
create or replace function public.admin_insights() returns jsonb language plpgsql stable security definer set search_path = public, private as $f$
declare t date := private.today_perth();
begin
  perform private.require_admin();
  return jsonb_build_object(
    'days', (select jsonb_agg(jsonb_build_object('day', d::date,
        'signups', (select count(*) from public.profiles p where (p.created_at at time zone 'Australia/Perth')::date = d::date and coalesce(private.role_of(p.id), 'user') = 'user'),
        'active', (select count(*) from private.active_days a where a.day = d::date),
        'age_passed', (select count(*) from public.age_checks a where a.result = 'passed' and (coalesce(a.decided_at, a.created_at) at time zone 'Australia/Perth')::date = d::date),
        'age_failed', (select count(*) from public.age_checks a where a.result = 'failed' and (coalesce(a.decided_at, a.created_at) at time zone 'Australia/Perth')::date = d::date),
        'places', (select coalesce(sum(g.n), 0) from public.google_lookups g where g.day = d::date),
        'c', coalesce((select jsonb_object_agg(c.key, c.n) from private.daily_counts c where c.day = d::date), '{}'::jsonb)) order by d)
      from generate_series(t - 29, t, interval '1 day') d),
    'wau', (select count(distinct user_id) from private.active_days where day > t - 7),
    'wau_before', (select count(distinct user_id) from private.active_days where day > t - 14 and day <= t - 7),
    'mau', (select count(distinct user_id) from private.active_days where day > t - 30),
    'active_since', (select min(day) from private.active_days),
    'people', (select count(*) from public.profiles p where coalesce(private.role_of(p.id), 'user') = 'user'),
    'blocks_total', (select count(*) from public.blocks),
    'suspended', (select count(*) from private.suspended),
    'age_check_on', coalesce((select age_check_required from public.app_settings limit 1), false),
    'age_pending', (select count(*) from public.age_checks where result = 'pending' and created_at > now() - interval '7 days'),
    'repeat_reported', coalesce((select jsonb_agg(x order by (x->>'people')::int desc) from (
      select jsonb_build_object('id', r.reported, 'name', p.name, 'username', (select l.username from public.account_logins l where l.user_id = r.reported),
        'people', count(distinct r.reporter), 'reports', count(*), 'last', max(r.at), 'suspended', exists (select 1 from private.suspended s where s.user_id = r.reported)) x
      from private.report_tally r join public.profiles p on p.id = r.reported where r.at > now() - interval '90 days'
      group by r.reported, p.name having count(distinct r.reporter) >= 2 order by count(distinct r.reporter) desc limit 30) y), '[]'::jsonb),
    'claims_waiting', (select count(*) from private.venue_claims where status = 'pending'),
    'plan_venues', coalesce((select jsonb_agg(x) from (select jsonb_build_object('id', v.id, 'name', v.name, 'stops', sum(c.stops), 'picks', sum(c.picks), 'votes', sum(c.votes)) x
      from private.venue_counts c join public.venues v on v.id = c.venue_id where c.night > t - 30 group by v.id, v.name having sum(c.stops + c.picks) > 0
      order by sum(c.stops) desc, sum(c.picks) desc, v.name limit 10) z), '[]'::jsonb),
    'push_stuck', (select count(*) from private.push_queue where created_at < now() - interval '10 minutes'),
    'push_phones', (select count(distinct user_id) from private.push_tokens),
    'db_bytes', pg_database_size(current_database()),
    'storage_bytes', (select coalesce(sum((metadata->>'size')::bigint), 0) from storage.objects),
    'feedback_new', (select count(*) from public.feedback where done_at is null));
end $f$;

revoke all on function public.seen_today(), public.app_problem(text), public.send_feedback(text, text, text, text), public.admin_feedback(), public.admin_feedback_done(uuid, boolean), public.admin_insights() from public, anon;
grant execute on function public.seen_today(), public.send_feedback(text, text, text, text), public.admin_feedback(), public.admin_feedback_done(uuid, boolean), public.admin_insights() to authenticated;
grant execute on function public.app_problem(text) to anon, authenticated;

insert into private.migration_log (file) values ('0070_admin_insights');
