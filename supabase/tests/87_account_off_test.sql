-- Checks for deactivate, pending delete and legal hold (migration 0087).
\set ON_ERROR_STOP on
\set QUIET on
\pset tuples_only on
\pset format unaligned
set client_min_messages = warning;
\set a '''00000000-0000-0000-0000-0000000087a1'''
\set b '''00000000-0000-0000-0000-0000000087a2'''
\set c '''00000000-0000-0000-0000-0000000087a3'''
insert into auth.users (id) values (:a), (:b), (:c);
insert into public.profiles (id, name, adult_confirmed_at, invite_code) values (:a, 'Ana', now(), 'ANAANA87'), (:b, 'Bo', now(), 'BOBOBO87'), (:c, 'Cy', now(), 'CYCYCY87');
insert into public.account_logins (user_id, username, recovery_hash) values (:a, 'ana_87', 'x');
insert into public.friendships (requester, addressee, state) values (:a, :b, 'accepted'), (:c, :b, 'accepted');

set role authenticated;
select set_config('request.jwt.claim.sub', :c, false) \g /dev/null
select public.expect_error($$select public.deactivate_account()$$, 'no username means no deactivate (they could never log back in)');
select set_config('request.jwt.claim.sub', :a, false) \g /dev/null
select public.deactivate_account() \g /dev/null
select set_config('request.jwt.claim.sub', :b, false) \g /dev/null
select public.expect(not exists (select 1 from public.profiles where id = '00000000-0000-0000-0000-0000000087a1'), 'a deactivated friend is hidden');
select public.expect(jsonb_array_length(public.api_state() -> 'friends') = 1, 'they drop off the friends list');
reset role;
select public.expect(public.blocked_between('00000000-0000-0000-0000-0000000087a1', '00000000-0000-0000-0000-0000000087a2'), 'server checks treat them like a block');
select public.expect((select kind from private.account_off where user_id = :a) = 'deactivated', 'it is recorded as deactivated');
insert into auth.sessions (id, user_id) values (gen_random_uuid(), :a);
select public.expect(not exists (select 1 from private.account_off where user_id = :a), 'logging in brings it back');

set role authenticated;
select set_config('request.jwt.claim.sub', :b, false) \g /dev/null
select public.delete_account() \g /dev/null
select set_config('request.jwt.claim.sub', :c, false) \g /dev/null
select public.delete_account() \g /dev/null
reset role;
select public.expect(exists (select 1 from public.profiles where id = :b), 'delete waits 24 hours');
select public.expect(private.purge_deleted_accounts() = 0, 'nothing is removed before 24 hours');
update private.account_off set at = now() - interval '25 hours';
insert into private.legal_holds (user_id, reason) values (:c, 'police notice');
select public.expect(private.purge_deleted_accounts() = 1, 'the clean-up removes one account');
select public.expect(not exists (select 1 from public.profiles where id = :b) and not exists (select 1 from auth.users where id = :b), 'the deleted account is gone for good');
select public.expect(exists (select 1 from public.profiles where id = :c), 'an account on legal hold is kept');
delete from private.legal_holds where user_id = :c;
select public.expect(private.purge_deleted_accounts() = 1, 'once the hold is lifted the clean-up runs');
select public.expect(not exists (select 1 from public.profiles where id = :c), 'and the account is removed');
