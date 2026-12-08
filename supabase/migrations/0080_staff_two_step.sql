-- Staff (admin) accounts must use two-step login. Sarah asked 2026-12-08.
-- Every admin power (private.require_admin and private.is_admin) now also needs:
--   1. two-step login turned on for the account (authenticator app or confirmed email), and
--   2. this sign-in proven with a code (private.session_verified).
-- This is checked inside the database on every admin call, so it holds even if the login hook is switched off.
-- Staff can't skip the code with "remember this phone", and can't turn their last two-step method off.
-- Turning the authenticator app on or off now needs a sign-in that has passed its code (when one is on).
-- Needs 0018, 0019, 0023, 0034, 0050, 0053, 0068. Safe to run more than once.

create or replace function private.staff_two_step_ok(u uuid) returns boolean language sql stable security definer set search_path = public, private as $f$ select u is not null and (exists (select 1 from private.two_step t where t.user_id = u and t.email is not null) or exists (select 1 from private.totp a where a.user_id = u and a.secret is not null)) and private.session_verified(u, private.my_session()) $f$;
revoke all on function private.staff_two_step_ok(uuid) from public, anon, authenticated;

create or replace function private.require_admin() returns void language plpgsql stable security definer set search_path = public, private as $f$
begin
  if auth.uid() is null or private.role_of(auth.uid()) <> 'admin' then raise exception 'Only Cruzy staff can do that.'; end if;
  if not private.staff_two_step_ok(auth.uid()) then raise exception 'Staff accounts need two-step login. Turn on an authenticator app, then log in again with its code.'; end if;
end $f$;
revoke all on function private.require_admin() from public, anon, authenticated;

create or replace function private.is_admin() returns boolean language sql stable security definer set search_path = public, private as $f$ select auth.uid() is not null and coalesce(private.role_of(auth.uid()), '') = 'admin' and private.staff_two_step_ok(auth.uid()) $f$;
revoke all on function private.is_admin() from public, anon, authenticated;

-- Staff: a remembered phone no longer skips the code.
create or replace function public.two_step_use_device(p_token text) returns boolean language plpgsql security definer set search_path = public, private as $f$
declare me uuid := auth.uid();
begin
  if me is null or coalesce(p_token, '') = '' then return false; end if;
  if private.role_of(me) = 'admin' then return false; end if;
  if not exists (select 1 from private.two_step_devices where token_hash = private.device_hash(p_token) and user_id = me and expires_at > now()) then return false; end if;
  perform private.mark_verified(me, private.my_session());
  return true;
end $f$;

-- Starting the app setup when a code is already on needs a sign-in that passed its code.
create or replace function public.totp_start() returns jsonb language plpgsql security definer set search_path = public, private as $f$
declare me uuid := auth.uid(); uname text; alphabet text := 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'; rnd bytea := extensions.gen_random_bytes(32); sec text := '';
begin
  if me is null then raise exception 'Sign in first.'; end if;
  select username into uname from public.account_logins where user_id = me;
  if uname is null then raise exception 'Save a username and password first.'; end if;
  if exists (select 1 from private.totp where user_id = me and secret is not null) then raise exception 'Your authenticator app is already on.'; end if;
  if exists (select 1 from private.two_step where user_id = me and email is not null) and not private.session_verified(me, private.my_session()) then raise exception 'Log in again with your email code first.'; end if;
  for i in 0 .. 31 loop sec := sec || substr(alphabet, (get_byte(rnd, i) % 32) + 1, 1); end loop;
  insert into private.totp (user_id, pending_secret) values (me, sec) on conflict (user_id) do update set pending_secret = excluded.pending_secret, tries = 0;
  return jsonb_build_object('secret', sec, 'uri', 'otpauth://totp/Cruzy:' || uname || '?secret=' || sec || '&issuer=Cruzy&algorithm=SHA1&digits=6&period=30');
end $f$;

-- The first right code turns the app on, and also proves this sign-in (so staff can go straight on).
create or replace function public.totp_confirm(p_code text) returns jsonb language plpgsql security definer set search_path = public, private as $f$
declare me uuid := auth.uid(); t private.totp; st bigint;
begin
  if me is null then raise exception 'Sign in first.'; end if;
  select * into t from private.totp where user_id = me for update;
  if not found or t.pending_secret is null then return jsonb_build_object('ok', false, 'message', 'Start again: tap Set up an authenticator app.'); end if;
  if t.tries >= 5 and t.tries_at > now() - interval '15 minutes' then return jsonb_build_object('ok', false, 'message', 'Too many wrong codes. Wait 15 minutes, then try again.'); end if;
  st := private.totp_step(t.pending_secret, p_code, 0);
  if st is null then
    update private.totp set tries = case when tries_at > now() - interval '15 minutes' then tries + 1 else 1 end, tries_at = now() where user_id = me;
    return jsonb_build_object('ok', false, 'message', 'That code isn''t right. Type the 6 digits the app shows for Cruzy now.');
  end if;
  update private.totp set secret = pending_secret, pending_secret = null, enabled_at = now(), last_step = st, tries = 0 where user_id = me;
  if not exists (select 1 from private.two_step where user_id = me and email is not null) or private.session_verified(me, private.my_session()) then perform private.mark_verified(me, private.my_session()); end if;
  return jsonb_build_object('ok', true);
end $f$;

-- Turning the app off needs a sign-in that passed its code. Staff can't turn off their only two-step method.
create or replace function public.totp_off() returns jsonb language plpgsql security definer set search_path = public, private as $f$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'Sign in first.'; end if;
  if exists (select 1 from private.totp where user_id = me and secret is not null) and not private.session_verified(me, private.my_session()) then raise exception 'Log in again with your code first.'; end if;
  if private.role_of(me) = 'admin' and not exists (select 1 from private.two_step where user_id = me and email is not null) then raise exception 'Staff accounts must keep two-step login on.'; end if;
  delete from private.totp where user_id = me;
  return jsonb_build_object('ok', true);
end $f$;

-- Venue stats and invoices: staff see any venue only with two-step login (others need to be that venue's staff).
create or replace function public.venue_stats(p_venue uuid) returns jsonb language plpgsql stable security definer set search_path = public, private as $f$
declare t date := public.night_of(); r jsonb;
begin
  if not private.is_admin() then perform private.require_my_venue(p_venue); end if;
  select jsonb_build_object(
    'week', (select jsonb_build_object('votes', coalesce(sum(votes), 0), 'picks', coalesce(sum(picks), 0), 'stops', coalesce(sum(stops), 0), 'uses', coalesce(sum(uses), 0)) from private.venue_counts where venue_id = p_venue and night > t - 7),
    'last_week', (select jsonb_build_object('votes', coalesce(sum(votes), 0), 'picks', coalesce(sum(picks), 0), 'stops', coalesce(sum(stops), 0), 'uses', coalesce(sum(uses), 0)) from private.venue_counts where venue_id = p_venue and night > t - 14 and night <= t - 7),
    'nights', (select coalesce(jsonb_agg(jsonb_build_object('night', g::date, 'votes', coalesce(x.votes, 0), 'picks', coalesce(x.picks, 0), 'stops', coalesce(x.stops, 0), 'uses', coalesce(x.uses, 0)) order by g), '[]'::jsonb) from generate_series(t - 27, t, interval '1 day') g left join (select night, sum(votes) votes, sum(picks) picks, sum(stops) stops, sum(uses) uses from private.venue_counts where venue_id = p_venue and night > t - 28 group by night) x on x.night = g::date),
    'busy', (select coalesce(jsonb_agg(jsonb_build_object('dow', dow, 'hour', hour, 'n', n)), '[]'::jsonb) from (select extract(dow from night)::int dow, hour, sum(votes + picks + stops + uses)::int n from private.venue_counts where venue_id = p_venue and night > t - 56 group by 1, 2) b),
    'deals', (select coalesce(jsonb_agg(jsonb_build_object('deal_id', deal_id, 'title', title, 'total', total, 'weeks', weeks) order by total desc), '[]'::jsonb) from (select deal_id, max(title) title, sum(uses)::int total, jsonb_agg(jsonb_build_object('week', (t - night) / 7, 'uses', uses)) weeks from private.deal_counts where venue_id = p_venue and night > t - 56 group by deal_id) d)
  ) into r;
  return r;
end $f$;

create or replace function public.venue_invoices(p_venue uuid) returns jsonb language plpgsql stable security definer set search_path = public, private as $f$
begin
  if not private.is_admin() then perform private.require_my_venue(p_venue); end if;
  return jsonb_build_object(
    'invoices', coalesce((select jsonb_agg(private.invoice_json(i) order by i.sent_at desc) from private.invoices i where i.venue_id = p_venue and i.status <> 'draft'), '[]'::jsonb));
end $f$;

grant execute on function public.two_step_use_device(text) to authenticated, needs_code;
grant execute on function public.totp_start(), public.totp_confirm(text), public.totp_off() to authenticated;
-- Supabase advisor tidy-up: fix the lookup path of six helper functions (no change in behaviour).
alter function private.free_today() set search_path = public, private, extensions;
alter function private.today_perth() set search_path = public, private, extensions;
alter function private.invoice_guard() set search_path = public, private, extensions;
alter function private.payment_guard() set search_path = public, private, extensions;
alter function private.plain_text(text) set search_path = public, private, extensions;
alter function private.rude(text) set search_path = public, private, extensions;

insert into private.migration_log (file) select '0080_staff_two_step' where not exists (select 1 from private.migration_log where file = '0080_staff_two_step');
