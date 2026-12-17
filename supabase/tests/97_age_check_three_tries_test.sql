-- Checks the 18+ check's 3 tries (migration 0097): walking away doesn't count, the 3rd fail blocks the phone and
-- deletes the half-made sign-up login, and an older account that fails keeps its profile.
\set ON_ERROR_STOP on
\set QUIET on
\pset tuples_only on
\pset format unaligned
set client_min_messages = warning;
\set a '''00000000-0000-0000-0000-000000009701'''
\set b '''00000000-0000-0000-0000-000000009702'''
\set old '''00000000-0000-0000-0000-000000009703'''
insert into auth.users (id) values (:a), (:b), (:old);
insert into public.profiles (id, name, adult_confirmed_at, invite_code) values (:old, 'Olive', now(), 'AGEOLD97');
update public.app_settings set age_check_required = true;

set role service_role;
-- Walking away (abandoned) and starting again doesn't use up a try.
select public.age_check_begin(:a, 'didit', 'a-1', 'dev-a') \g /dev/null
select public.age_check_begin(:a, 'didit', 'a-2', 'dev-a') \g /dev/null
select public.age_check_decide((public.age_check_latest(:a) ->> 'id')::uuid, 'failed', 'abandoned') \g /dev/null
select public.expect((public.age_check_can_start(:a, 'dev-a') ->> 'tries_left')::int = 3, 'walking away does not use a try');
select public.age_check_begin(:a, 'didit', 'a-3', 'dev-a') \g /dev/null
select public.expect((public.age_check_decide((public.age_check_latest(:a) ->> 'id')::uuid, 'failed', null) ->> 'tries_left')::int = 2, 'a declined check leaves 2 tries');
select public.age_check_begin(:a, 'didit', 'a-4', 'dev-a') \g /dev/null
select public.age_check_decide((public.age_check_latest(:a) ->> 'id')::uuid, 'failed', 'face_estimate') \g /dev/null
reset role;
set role authenticated;
select set_config('request.jwt.claim.sub', :a, false) \g /dev/null
select public.expect((public.age_check_state() ->> 'tries_left')::int = 1 and not (public.age_check_state() ->> 'blocked')::boolean, 'the app is told 1 try is left');
reset role;
set role service_role;
select public.age_check_begin(:a, 'didit', 'a-5', 'dev-a') \g /dev/null
select public.expect((public.age_check_decide((public.age_check_latest(:a) ->> 'id')::uuid, 'failed', 'id_document') ->> 'blocked')::boolean, 'the 3rd failed try blocks');
reset role;
select public.expect(not exists (select 1 from auth.users where id = :a), 'no account is left behind after the 3rd fail');
select public.expect(exists (select 1 from private.age_check_blocks where device = 'dev-a'), 'the phone is blocked');

-- A new sign-up on the same phone can't start a check.
set role service_role;
select public.expect_error($$select public.age_check_can_start('00000000-0000-0000-0000-000000009702', 'dev-a')$$, 'a blocked phone cannot try again with a new sign-up');
select public.expect((public.age_check_can_start(:b, 'dev-b') ->> 'tries_left')::int = 3, 'another phone still gets 3 tries');
-- An older account (made before the check) that fails 3 times keeps its profile but can't try again.
select public.age_check_begin(:old, 'didit', 'o-1', 'dev-o') \g /dev/null
select public.age_check_decide((public.age_check_latest(:old) ->> 'id')::uuid, 'failed', null) \g /dev/null
select public.age_check_begin(:old, 'didit', 'o-2', 'dev-o') \g /dev/null
select public.age_check_decide((public.age_check_latest(:old) ->> 'id')::uuid, 'failed', null) \g /dev/null
select public.age_check_begin(:old, 'didit', 'o-3', 'dev-o') \g /dev/null
select public.age_check_decide((public.age_check_latest(:old) ->> 'id')::uuid, 'failed', null) \g /dev/null
select public.expect_error($$select public.age_check_can_start('00000000-0000-0000-0000-000000009703', null)$$, 'an older account is out of tries too');
reset role;
select public.expect(exists (select 1 from public.profiles where id = :old), 'an older account is not deleted');

set role authenticated;
select public.expect_error($$select * from private.age_check_blocks$$, 'nobody reads the block list from the app');
select public.expect_error($$select public.age_check_can_start(auth.uid(), null)$$, 'people cannot call the start check themselves');
reset role;
