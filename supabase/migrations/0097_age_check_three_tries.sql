-- 18+ age check: the last step of sign-up, 3 tries, then blocked (Sarah, 2026-12-17).
-- No account (profile) is made until the check is passed (api_sign_up already refuses before that).
-- Each person gets 3 tries. A try counts when the provider decides it (declined, or too young). Walking away
-- from the provider's page half way (expired or abandoned) doesn't use up a try. After the 3rd failed try:
--   * this phone or browser is blocked from starting another check (private.age_check_blocks, a one-way hash
--     made by the age-check Edge Function, never the raw id),
--   * the half-made sign-up login is deleted if no account was made, so nothing is left behind,
--   * the Edge Function also adds the face to Didit's own face blocklist, so a new phone doesn't get round it.
-- They see "Contact support" in case it was a genuine mistake. Staff can clear a block in the SQL editor:
--   delete from private.age_check_blocks where device = '...';
-- Needs 0005, 0084. Safe to run more than once.

alter table public.age_checks add column if not exists device text;

create table if not exists private.age_check_blocks (
  device text primary key,
  blocked_at timestamptz not null default now()
);
revoke all on private.age_check_blocks from public, anon, authenticated;

-- Failed tries that count (walking away from the provider's page half way doesn't).
create or replace function private.age_check_fails(u uuid) returns integer
language sql stable security definer set search_path = public, private as $f$
  select count(*)::int from public.age_checks where user_id = u and result = 'failed' and coalesce(method, '') <> 'abandoned';
$f$;

-- What the app needs to know before and after sign-up (now with tries_left and blocked).
create or replace function public.age_check_state() returns jsonb
language sql stable security definer set search_path = public, private as $f$
  select jsonb_build_object(
    'required', public.age_check_required(),
    'provider', (select age_check_provider from public.app_settings),
    'passed', public.age_check_passed(auth.uid()),
    'pending', exists (select 1 from public.age_checks where user_id = auth.uid() and result = 'pending'),
    'failed_today', (select count(*) from public.age_checks where user_id = auth.uid() and result = 'failed' and created_at > now() - interval '1 day'),
    'tries_left', greatest(0, 3 - private.age_check_fails(auth.uid())),
    'blocked', private.age_check_fails(auth.uid()) >= 3
  );
$f$;

-- Before a new check (Edge Function only): refuses once passed, after 3 failed tries, on a blocked phone or
-- browser, and after 5 starts in a day (each check costs money).
drop function if exists public.age_check_can_start(uuid);
create or replace function public.age_check_can_start(p_user uuid, p_device text) returns jsonb
language plpgsql security definer set search_path = public, private as $f$
begin
  if public.age_check_passed(p_user) then raise exception 'You have already passed the age check.'; end if;
  if private.age_check_fails(p_user) >= 3 or (p_device is not null and exists (select 1 from private.age_check_blocks where device = p_device)) then
    raise exception 'You have used all 3 age check tries, so we can''t make a Cruzy account. If you think this is a mistake, contact support@cruzy.au.';
  end if;
  if (select count(*) from public.age_checks where user_id = p_user and created_at > now() - interval '1 day') >= 5 then
    raise exception 'Too many age check attempts today. Try again tomorrow.';
  end if;
  return jsonb_build_object('provider', (select age_check_provider from public.app_settings), 'tries_left', 3 - private.age_check_fails(p_user));
end $f$;

drop function if exists public.age_check_begin(uuid, text, text);
create or replace function public.age_check_begin(p_user uuid, p_provider text, p_session text, p_device text) returns jsonb
language plpgsql security definer set search_path = public as $f$
declare new_id uuid;
begin
  -- An older unfinished attempt is dropped (doesn't use up a try): only the newest one counts.
  update public.age_checks set result = 'failed', method = 'abandoned', decided_at = now() where user_id = p_user and result = 'pending';
  insert into public.age_checks (user_id, provider, provider_session, device) values (p_user, p_provider, p_session, p_device)
  returning id into new_id;
  return jsonb_build_object('id', new_id);
end $f$;

-- The outcome. After the 3rd failed try: block the phone/browser and delete a half-made sign-up login.
create or replace function public.age_check_decide(p_check uuid, p_result text, p_method text) returns jsonb
language plpgsql security definer set search_path = public, private as $f$
declare who uuid; dev text; fails integer := 0; gone boolean := false;
begin
  if p_result not in ('passed', 'failed') then raise exception 'Unknown result %', p_result; end if;
  update public.age_checks set result = p_result, method = p_method, decided_at = now()
  where id = p_check and result = 'pending' returning user_id, device into who, dev;
  if who is not null and p_result = 'passed' then
    update public.profiles set age_verified_at = now() where id = who and age_verified_at is null;
  end if;
  if who is not null and p_result = 'failed' then
    fails := private.age_check_fails(who);
    if fails >= 3 then
      insert into private.age_check_blocks (device)
        select distinct device from public.age_checks where user_id = who and device is not null
        on conflict do nothing;
      -- No account was made, so the sign-up login goes too (an older account that never passed stays, hidden).
      if not exists (select 1 from public.profiles where id = who) then
        delete from auth.users where id = who;
        gone := true;
      end if;
    end if;
  end if;
  return jsonb_build_object('result', p_result, 'tries_left', greatest(0, 3 - fails), 'blocked', fails >= 3, 'deleted', gone);
end $f$;

revoke all on function private.age_check_fails(uuid), public.age_check_can_start(uuid, text),
  public.age_check_begin(uuid, text, text, text), public.age_check_decide(uuid, text, text) from public, anon, authenticated;
grant execute on function public.age_check_state() to authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.age_check_can_start(uuid, text), public.age_check_begin(uuid, text, text, text),
      public.age_check_decide(uuid, text, text) to service_role;
  end if;
end $$;

insert into private.migration_log (file) select '0097_age_check_three_tries' where not exists (select 1 from private.migration_log where file = '0097_age_check_three_tries');
