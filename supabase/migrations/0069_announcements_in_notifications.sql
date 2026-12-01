-- Announcements go to Notifications, not a banner (Sarah, 2026-12-01).
-- 1. The phone notification now also reaches admin accounts (admins use the phone app like everyone else); only
--    venue accounts and suspended people are left out. Tapping it opens Chats > Notifications.
-- 2. my_announcements(): the live announcements, for the "Cruzy news" group in the phone's Notifications list.
--    The "banner" column now means "listed in Notifications" until ends_at.
create or replace function public.admin_announce(p_title text, p_body text, p_push boolean, p_banner boolean, p_days integer) returns jsonb language plpgsql security definer set search_path = public, private as $f$
declare a public.announcements; u record; n integer := 0;
begin
  perform private.require_admin();
  if char_length(btrim(coalesce(p_title, ''))) not between 3 and 60 then raise exception 'Give it a title of 3 to 60 characters.'; end if;
  if char_length(btrim(coalesce(p_body, ''))) not between 3 and 200 then raise exception 'Keep the message between 3 and 200 characters.'; end if;
  if not coalesce(p_push, false) and not coalesce(p_banner, false) then raise exception 'Pick a phone notification, Notifications, or both.'; end if;
  insert into public.announcements (by, title, body, banner, push, ends_at) values (auth.uid(), btrim(p_title), btrim(p_body), coalesce(p_banner, false), coalesce(p_push, false), now() + make_interval(days => greatest(1, least(coalesce(p_days, 3), 14)))) returning * into a;
  if a.push then
    for u in select distinct t.user_id from private.push_tokens t where coalesce(private.role_of(t.user_id), 'user') in ('user', 'admin') and not exists (select 1 from private.suspended s where s.user_id = t.user_id) loop
      if private.push_enqueue(u.user_id, 'announcement', null, a.title, a.body, 'notifications', 'ann:' || a.id, interval '1 day') then n := n + 1; end if;
    end loop;
    update public.announcements set pushed = n where id = a.id;
    perform private.push_poke();
  end if;
  perform private.log_admin('announcement', jsonb_build_object('title', a.title, 'push', a.push, 'banner', a.banner, 'pushed', n));
  return jsonb_build_object('id', a.id, 'pushed', n, 'reach', (select count(distinct user_id) from private.push_tokens));
end $f$;
create or replace function public.my_announcements() returns jsonb language sql stable security definer set search_path = public, private as $f$
  select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'title', a.title, 'body', a.body, 'at', a.at) order by a.at desc), '[]'::jsonb)
  from (select * from public.announcements where banner and ends_at > now() and auth.uid() is not null order by at desc limit 10) a $f$;
revoke all on function public.my_announcements() from public, anon;
grant execute on function public.my_announcements() to authenticated;
