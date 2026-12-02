-- 0076: Continue with Google (Sarah, 2026-12-02). Google sign-in is switched on in Supabase (Authentication >
-- Providers > Google). A Google sign-in makes its own account, so a first-time Google user still picks a first name,
-- date of birth (18+) and username, like everyone else. They log in with Google, so they have no Cruzy password.
-- Safe to run more than once.

-- Signed in with Google? Whether the account is finished yet, and the first name Google gave, to fill in the form.
create or replace function public.google_account_state() returns jsonb
language sql stable security definer set search_path = public, private as $f$
  select jsonb_build_object(
    'google', coalesce(u.raw_app_meta_data->'providers' ? 'google', false) or u.raw_app_meta_data->>'provider' = 'google',
    'profile', exists (select 1 from public.profiles p where p.id = u.id),
    'username', (select username from public.account_logins where user_id = u.id),
    'name', left(btrim(coalesce(u.raw_user_meta_data->>'given_name', split_part(coalesce(u.raw_user_meta_data->>'full_name', u.raw_user_meta_data->>'name', ''), ' ', 1))), 24))
  from auth.users u where u.id = auth.uid() $f$;

-- The username for a Google account. Unlike save_account, this leaves the Google sign-in alone (no password, and the
-- account's email stays the Google one). Friends add them by this username. The recovery code is never shown: Google
-- is how they get back in.
create or replace function public.save_google_username(p_username text) returns jsonb
language plpgsql security definer set search_path = public, private as $f$
declare me uuid := auth.uid(); uname text := lower(btrim(coalesce(p_username, '')));
begin
  if me is null then raise exception 'Sign in first.'; end if;
  if not exists (select 1 from auth.users u where u.id = me and (coalesce(u.raw_app_meta_data->'providers' ? 'google', false) or u.raw_app_meta_data->>'provider' = 'google')) then
    raise exception 'This is only for accounts that sign in with Google.';
  end if;
  if not exists (select 1 from public.profiles where id = me) then raise exception 'Finish signing up first.'; end if;
  if uname !~ '^[a-z0-9_]{3,20}$' then raise exception 'Pick a username of 3 to 20 letters, numbers or _.'; end if;
  if exists (select 1 from public.account_logins where username = uname and user_id <> me)
     or exists (select 1 from auth.users where lower(email) = public.login_email(uname) and id <> me) then
    raise exception 'That username is taken.';
  end if;
  insert into public.account_logins (user_id, username, recovery_hash)
  values (me, uname, extensions.crypt(public.new_recovery_code(), extensions.gen_salt('bf', 8)))
  on conflict (user_id) do update set username = excluded.username, updated_at = now();
  return jsonb_build_object('username', uname);
end $f$;

revoke all on function public.google_account_state(), public.save_google_username(text) from public, anon;
grant execute on function public.google_account_state(), public.save_google_username(text) to authenticated;

insert into private.migration_log (file) values ('0076_google_sign_in') on conflict do nothing;
