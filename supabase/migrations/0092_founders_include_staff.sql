-- 0092 Staff (admin) accounts count as Founders too (Sarah, 2026-12-15: the team use the phone app like everyone
-- else). Only venue accounts are left out. Founder numbers are given again in sign-up order; nobody had seen them
-- yet (0091 went live the same day). Safe to run more than once.
create or replace function private.drop_founder() returns trigger language plpgsql security definer set search_path = public, private as $f$
begin
  if new.role = 'venue' then delete from private.founders where user_id = new.user_id; end if;
  return new;
end $f$;
revoke all on function private.drop_founder() from public, anon, authenticated;
do $f$ begin
  if not exists (select 1 from private.migration_log where file = '0092_founders_include_staff') then
    delete from private.founders;
    insert into private.founders (user_id, number)
    select id, row_number() over (order by created_at, id) from public.profiles p
    where not exists (select 1 from private.roles r where r.user_id = p.id and r.role = 'venue')
    order by created_at, id limit 1000;
  end if;
end $f$;
insert into private.migration_log (file) select '0092_founders_include_staff' where not exists (select 1 from private.migration_log where file = '0092_founders_include_staff');
