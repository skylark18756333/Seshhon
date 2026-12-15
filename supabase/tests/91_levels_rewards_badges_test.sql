-- Checks levels, rewards and badges (0091): Founder numbers, badge tiers, badge XP, Big Group, Birthday Hero and the
-- level-locked themes and frames. Any failed check stops the script with an error.
\set ON_ERROR_STOP on
\set QUIET on
\pset tuples_only on
\pset format unaligned
set client_min_messages = warning;

\set a '''00000000-0000-0000-0000-000000009101'''
\set b '''00000000-0000-0000-0000-000000009102'''
\set v '''00000000-0000-0000-0000-000000009103'''
insert into auth.users (id) values (:a), (:b), (:v);
insert into public.profiles (id, name, adult_confirmed_at, invite_code) values
  (:a, 'Ari', now(), 'LVLARI01'), (:b, 'Bea', now(), 'LVLBEA01'), (:v, 'Venue', now(), 'LVLVEN01');
insert into public.friendships (requester, addressee, state) values (:a, :b, 'accepted');

select public.expect((select count(*) from private.founders) <= 1000, 'never more than 1,000 founders');
select public.expect(exists (select 1 from private.founders where user_id = :a), 'a new sign-up gets a Founder number');
insert into private.roles (user_id, role) values (:v, 'venue');
select public.expect(not exists (select 1 from private.founders where user_id = :v), 'venue accounts are not founders');
insert into private.roles (user_id, role) values (:b, 'admin');
select public.expect(exists (select 1 from private.founders where user_id = :b), 'staff accounts stay founders');
select public.expect_error('select * from private.founders', 'nobody reads the founders table from the app') from (select set_config('role', 'authenticated', true)) x;
reset role;

-- Tiers and badge XP.
insert into private.xp (user_id, points, seshes, hosted) values (:a, 0, 26, 5) on conflict (user_id) do update set points = 0, seshes = 26, hosted = 5;
select public.expect((private.level_json(:a) -> 'tiers' ->> 'regular')::int = 2, '26 catch-ups joined is silver Regular');
select public.expect((private.level_json(:a) -> 'tiers' ->> 'ringleader')::int = 1, '5 hosted is bronze Ringleader');
-- founder 100 + first meetup 100 + regular silver 200 + ringleader bronze 100
select public.expect((private.level_json(:a) ->> 'bonus')::int = 500, 'badge XP adds up: +100 each step, silver +100');
select public.expect((private.level_json(:a) ->> 'xp')::int = 500 and (private.level_json(:a) ->> 'level')::int = 4, 'badge XP counts toward the level');
update private.xp set seshes = 50 where user_id = :a;
select public.expect((private.level_json(:a) ->> 'bonus')::int = 750, 'gold adds +250');

-- Level-locked looks.
set role authenticated;
select set_config('request.jwt.claim.sub', :b, false) \g /dev/null
select public.expect_error($$select public.set_profile_style(null, 'holo', null)$$, 'Holo is refused under level 10');
select public.expect_error($$select public.set_profile_style('aurora', null, null)$$, 'Aurora is refused under level 3');
select set_config('request.jwt.claim.sub', :a, false) \g /dev/null
select public.expect(public.set_profile_style('aurora', 'pulse', null) ->> 'theme' = 'aurora', 'level 4 can use Aurora and Pulse');
select public.expect((public.my_level() ->> 'level')::int = 4, 'my_level gives your level');
reset role;

-- Big Group and Birthday Hero: six people in a birthday catch-up.
insert into public.seshes (id, creator, occasion) values ('00000000-0000-0000-0000-000000009150', :a, 'birthday');
insert into auth.users (id) select ('00000000-0000-0000-0000-0000000092' || lpad(g::text, 2, '0'))::uuid from generate_series(1, 5) g;
insert into public.profiles (id, name, adult_confirmed_at, invite_code)
  select ('00000000-0000-0000-0000-0000000092' || lpad(g::text, 2, '0'))::uuid, 'P' || g, now(), 'LVLP000' || g from generate_series(1, 5) g;
insert into public.sesh_members (sesh_id, user_id) values ('00000000-0000-0000-0000-000000009150', :a);
insert into public.sesh_members (sesh_id, user_id) select '00000000-0000-0000-0000-000000009150', ('00000000-0000-0000-0000-0000000092' || lpad(g::text, 2, '0'))::uuid from generate_series(1, 5) g;
select public.expect(private.level_json('00000000-0000-0000-0000-000000009201') -> 'badges' ? 'birthday_hero', 'joining a birthday catch-up earns Birthday Hero');
select public.expect(private.level_json('00000000-0000-0000-0000-000000009201') -> 'badges' ? 'big_group', 'a catch-up of 6 earns Big Group');
select public.expect(private.level_json(:a) -> 'badges' ? 'big_group', 'the host gets Big Group too');
delete from public.seshes where id = '00000000-0000-0000-0000-000000009150';
select public.expect(not exists (select 1 from private.xp_big_seen where sesh_id = '00000000-0000-0000-0000-000000009150'), 'nothing about the catch-up is kept after it is deleted');
