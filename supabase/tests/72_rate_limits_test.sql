-- Checks for the speed limits (migration 0072). Runs after the earlier tests and reuses their helpers.
\set ON_ERROR_STOP on
\set QUIET on
\pset tuples_only on
\pset format unaligned
set client_min_messages = warning;
\set u1 '''00000000-0000-0000-0000-0000000072a1'''
\set u2 '''00000000-0000-0000-0000-0000000072a2'''
insert into auth.users (id, email, is_anonymous, encrypted_password) values
  (:u1, 'rae_72@users.seshon.invalid', false, extensions.crypt('right password 72', extensions.gen_salt('bf', 4))), (:u2, 'sol_72@users.seshon.invalid', false, extensions.crypt('other password 72', extensions.gen_salt('bf', 4)));
insert into public.profiles (id, name, adult_confirmed_at) values (:u1, 'Rae', now()), (:u2, 'Sol', now());
insert into public.account_logins (user_id, username, recovery_hash) values (:u1, 'rae_72', 'x'), (:u2, 'sol_72', 'x');
insert into public.seshes (id, creator) values ('00000000-0000-0000-0000-0000000072b1', :u1);

-- ---- actions: the 31st chat message in a minute is skipped quietly and counted
select set_config('request.jwt.claim.sub', :u1, false) \g /dev/null
do $$ begin for i in 1..31 loop insert into public.messages (sesh_id, sender, body) values ('00000000-0000-0000-0000-0000000072b1', '00000000-0000-0000-0000-0000000072a1', 'hi ' || i); end loop; end $$;
select public.expect((select count(*) from public.messages where sesh_id = '00000000-0000-0000-0000-0000000072b1') = 30, '30 messages a minute go through, the 31st is skipped');
select public.expect((select n from private.daily_counts where day = private.today_perth() and key = 'limit_message') = 1, 'the skipped message is counted for Admin');
select public.expect((select n from private.limit_hits where user_id = '00000000-0000-0000-0000-0000000072a1' and key = 'message') = 1, 'and noted against that account');
select set_config('request.jwt.claim.sub', :u2, false) \g /dev/null
insert into public.messages (sesh_id, sender, body) values ('00000000-0000-0000-0000-0000000072b1', :u2, 'me too');
select public.expect((select count(*) from public.messages where sender = '00000000-0000-0000-0000-0000000072a2') = 1, 'someone else in the same chat is not slowed down');
insert into public.friendships (requester, addressee) values (:u2, :u1);
select public.expect(exists (select 1 from public.friendships where requester = '00000000-0000-0000-0000-0000000072a2'), 'a friend request goes through');
select set_config('request.jwt.claim.sub', '', false) \g /dev/null
do $$ begin for i in 1..40 loop insert into public.messages (sesh_id, sender, body) values ('00000000-0000-0000-0000-0000000072b1', '00000000-0000-0000-0000-0000000072a2', 'server ' || i); end loop; end $$;
select public.expect((select count(*) from public.messages where sender = '00000000-0000-0000-0000-0000000072a2') = 41, 'the server itself is never limited');
set role authenticated;
select public.expect_error($$select * from private.rate_counts$$, 'nobody reads the counts');
reset role;

-- ---- log-ins
set role anon;
select public.expect((public.login_gate(' RAE_72 ', 'right password 72') ->> 'ok') = 'true', 'the right password is ok');
select public.expect((public.login_gate('rae_72', 'nope') ->> 'left') = '4', 'a wrong password says how many tries are left');
select public.expect(public.login_gate('nobody_72', 'nope') ->> 'wrong' = 'true', 'a username with no account gets the same answer');
do $$ begin for i in 1..3 loop perform public.login_gate('rae_72', 'nope'); end loop; end $$;
select public.expect((public.login_gate('rae_72', 'nope') ->> 'locked') = 'true', 'the 5th wrong password locks it');
select public.expect((public.login_gate('rae_72', 'right password 72') ->> 'locked') = 'true', 'while locked, even the right password waits');
select public.expect((public.login_gate('sol_72', 'other password 72') ->> 'ok') = 'true', 'other accounts are not locked');
select public.expect_error($$select * from private.login_tries$$, 'nobody reads the tries');
reset role;
select public.expect((select n from private.daily_counts where day = private.today_perth() and key = 'limit_login') = 1, 'a lock is counted for Admin');
update private.login_tries set at = now() - interval '16 minutes' where username = 'rae_72';
select public.expect((public.login_gate('rae_72', 'right password 72') ->> 'ok') = 'true', 'after 15 minutes the right password works again');
select public.expect(not exists (select 1 from private.login_tries where username = 'rae_72'), 'a good log-in clears the wrong tries');
select set_config('request.headers', '{"x-forwarded-for": "203.0.113.9, 10.0.0.1"}', false) \g /dev/null
do $$ begin for i in 1..40 loop perform public.login_gate('guess_' || i, 'nope'); end loop; end $$;
select public.expect((public.login_gate('sol_72', 'other password 72') ->> 'locked') = 'true', '40 wrong passwords from one address pause that address');
select set_config('request.headers', '{"x-forwarded-for": "198.51.100.7"}', false) \g /dev/null
select public.expect((public.login_gate('sol_72', 'other password 72') ->> 'ok') = 'true', 'other addresses carry on');
select set_config('request.headers', '', false) \g /dev/null
\echo 72 rate limits: ok
