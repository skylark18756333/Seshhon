-- Checks going green quietly (migration 0096). Statuses are written directly (as the app's set_status does) so the
-- age-check switch left by earlier tests doesn't matter; the push trigger is what is being checked.
\set ON_ERROR_STOP on
\set QUIET on
\pset tuples_only on
\pset format unaligned
set client_min_messages = warning;
\set amy '''00000000-0000-0000-0000-000000009601'''
\set bob '''00000000-0000-0000-0000-000000009602'''
insert into auth.users (id) values (:amy), (:bob);
insert into public.profiles (id, name, adult_confirmed_at, invite_code) values (:amy, 'Amy', now(), 'QUIETAM1'), (:bob, 'Bob', now(), 'QUIETBO1');
insert into public.friendships (requester, addressee, state) values (:amy, :bob, 'accepted');

set role authenticated;
select public.expect_error($$select * from private.quiet_green$$, 'nobody reads the setting table from the app');
select set_config('request.jwt.claim.sub', :bob, false) \g /dev/null
select public.register_push_token('ExponentPushToken[bobbobbobbobbobbobbob1]', 'android') \g /dev/null
select public.set_push_setting('friend_green', true) \g /dev/null
reset role;
insert into public.statuses (user_id, colour, expires_at) values (:bob, 'on', now() + interval '3 hours') on conflict (user_id) do update set colour = excluded.colour, expires_at = excluded.expires_at;
set role authenticated;
select set_config('request.jwt.claim.sub', :amy, false) \g /dev/null
select public.expect(public.my_green_alert(), 'the alert is on by default');
select public.expect(not public.set_green_alert(false), 'Amy switches it off');
reset role;
insert into public.statuses (user_id, colour, expires_at) values (:amy, 'on', now() + interval '3 hours') on conflict (user_id) do update set colour = excluded.colour, expires_at = excluded.expires_at;
select public.expect(not exists (select 1 from private.push_queue where recipient = :bob and kind = 'friend_green'), 'Bob gets no push when Amy goes green quietly');
select public.expect((select colour from public.statuses where user_id = :amy) = 'on', 'but Amy is still green');
set role authenticated;
select set_config('request.jwt.claim.sub', :bob, false) \g /dev/null
select public.expect(public.my_green_alert(), 'Bob''s own setting is untouched');
select set_config('request.jwt.claim.sub', :amy, false) \g /dev/null
select public.expect(public.set_green_alert(true), 'Amy switches it back on');
reset role;
update public.statuses set colour = 'off' where user_id = :amy;
update public.statuses set colour = 'on' where user_id = :amy;
select public.expect((select count(*) from private.push_queue where recipient = :bob and kind = 'friend_green') = 1, 'now Bob is told again');
