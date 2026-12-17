-- Private events, round two (Sarah, 2026-12-17): the host can give their event a look (a colour, an emoji and a cover
-- picture, the same choices as the catch-up planner) and post updates to everyone invited ("Running 20 min late",
-- "Moved to the back yard"). Guests who haven't said no get a phone notification for each update.
-- Covers are small JPEG data addresses (720x400, at most 150,000 characters), like plan covers in 0041.
-- Updates go when the event goes (a day after it ends, see 0072). Needs 0072. Safe to run more than once.

alter table private.my_events add column if not exists colour text;
alter table private.my_events add column if not exists emoji text;
alter table private.my_events add column if not exists cover text;
alter table private.my_events drop constraint if exists my_events_colour_check;
alter table private.my_events add constraint my_events_colour_check check (colour is null or colour in ('sunset', 'ocean', 'violet', 'gold', 'forest', 'pop'));
alter table private.my_events drop constraint if exists my_events_emoji_check;
alter table private.my_events add constraint my_events_emoji_check check (emoji is null or char_length(emoji) <= 8);
alter table private.my_events drop constraint if exists my_events_cover_check;
alter table private.my_events add constraint my_events_cover_check check (cover is null or (char_length(cover) <= 150000 and cover like 'data:image/jpeg;base64,%'));

create table if not exists private.my_event_updates (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references private.my_events (id) on delete cascade,
  body text not null check (char_length(body) between 1 and 300),
  created_at timestamptz not null default now()
);
create index if not exists my_event_updates_event on private.my_event_updates (event_id, created_at desc);
alter table private.my_event_updates enable row level security;
revoke all on private.my_event_updates from public, anon, authenticated;

-- Checks a look before it's saved. Unknown colours are dropped rather than refused, so an older app never fails.
create or replace function private.my_event_look_ok(p_colour text, p_emoji text, p_cover text) returns void
language plpgsql immutable set search_path = public, private as $f$
begin
  if p_emoji is not null and char_length(p_emoji) > 8 then raise exception 'Pick one emoji.'; end if;
  if p_cover is not null and (char_length(p_cover) > 150000 or p_cover not like 'data:image/jpeg;base64,%') then raise exception 'That picture is too big. Try a different one.'; end if;
end $f$;
revoke all on function private.my_event_look_ok(text, text, text) from public, anon, authenticated;

drop function if exists public.create_private_event(text, text, text, timestamptz, timestamptz, boolean, uuid[], uuid[]);
create or replace function public.create_private_event(p_title text, p_place text, p_about text, p_starts_at timestamptz, p_ends_at timestamptz,
  p_all boolean, p_people uuid[], p_crews uuid[], p_colour text default null, p_emoji text default null, p_cover text default null) returns jsonb
language plpgsql security definer set search_path = public, private as $f$
declare me uuid := auth.uid(); e private.my_events; n integer; col text;
begin
  if me is null then raise exception 'Log in first.'; end if;
  if char_length(btrim(coalesce(p_title, ''))) not between 3 and 80 then raise exception 'Give it a name of 3 to 80 characters.'; end if;
  if char_length(btrim(coalesce(p_place, ''))) not between 2 and 120 then raise exception 'Say where it is.'; end if;
  if p_starts_at is null or p_starts_at < now() - interval '5 minutes' then raise exception 'Pick a time that is still to come.'; end if;
  if p_starts_at > now() + interval '6 months' then raise exception 'You can plan up to 6 months ahead.'; end if;
  if p_ends_at is null or p_ends_at <= p_starts_at or p_ends_at > p_starts_at + interval '3 days' then raise exception 'It needs to end after it starts, within 3 days.'; end if;
  if (select count(*) from private.my_events where host = me and ends_at > now()) >= 10 then raise exception 'You have 10 events coming up already. Cancel one first.'; end if;
  if not coalesce(p_all, false) and coalesce(cardinality(p_people), 0) = 0 and coalesce(cardinality(p_crews), 0) = 0 then raise exception 'Invite someone: all your friends, or pick some.'; end if;
  perform private.my_event_look_ok(p_colour, p_emoji, p_cover);
  col := case when p_colour in ('sunset', 'ocean', 'violet', 'gold', 'forest', 'pop') then p_colour end;
  insert into private.my_events (host, title, place, about, starts_at, ends_at, colour, emoji, cover)
  values (me, btrim(p_title), btrim(p_place), nullif(btrim(coalesce(p_about, '')), ''), p_starts_at, p_ends_at, col, nullif(p_emoji, ''), nullif(p_cover, '')) returning * into e;
  insert into private.my_event_guests (event_id, user_id, answer) values (e.id, me, 'going');
  n := private.my_event_invite(e.id, me, p_all, p_people, p_crews);
  return jsonb_build_object('id', e.id, 'invited', n);
end $f$;
revoke all on function public.create_private_event(text, text, text, timestamptz, timestamptz, boolean, uuid[], uuid[], text, text, text) from public, anon;
grant execute on function public.create_private_event(text, text, text, timestamptz, timestamptz, boolean, uuid[], uuid[], text, text, text) to authenticated;

-- The host changes the look later. p_keep_cover true leaves the cover as it is (so the picture isn't sent again).
create or replace function public.set_private_event_look(p_event uuid, p_colour text, p_emoji text, p_cover text, p_keep_cover boolean default false) returns void
language plpgsql security definer set search_path = public, private as $f$
begin
  perform private.my_event_look_ok(p_colour, p_emoji, p_cover);
  update private.my_events set
    colour = case when p_colour in ('sunset', 'ocean', 'violet', 'gold', 'forest', 'pop') then p_colour end,
    emoji = nullif(p_emoji, ''),
    cover = case when coalesce(p_keep_cover, false) then cover else nullif(p_cover, '') end
  where id = p_event and host = auth.uid() and ends_at > now();
  if not found then raise exception 'Only the host can change it.'; end if;
end $f$;
revoke all on function public.set_private_event_look(uuid, text, text, text, boolean) from public, anon;
grant execute on function public.set_private_event_look(uuid, text, text, text, boolean) to authenticated;

-- The host posts an update. Everyone invited who hasn't said no gets a notification. 30 updates per event at most.
create or replace function public.post_private_event_update(p_event uuid, p_body text) returns void
language plpgsql security definer set search_path = public, private as $f$
declare e private.my_events; u uuid; b text := btrim(coalesce(p_body, '')); upd uuid;
begin
  select * into e from private.my_events where id = p_event and host = auth.uid() and ends_at > now();
  if not found then raise exception 'Only the host can post updates.'; end if;
  if char_length(b) not between 1 and 300 then raise exception 'Write an update of up to 300 characters.'; end if;
  if (select count(*) from private.my_event_updates where event_id = p_event) >= 30 then raise exception 'That is 30 updates already. Delete an old one first.'; end if;
  insert into private.my_event_updates (event_id, body) values (p_event, b) returning id into upd;
  for u in select g.user_id from private.my_event_guests g where g.event_id = p_event and g.user_id <> e.host and g.answer <> 'no' loop
    begin
      perform private.push_enqueue(u, 'private_event', e.host, e.title || ': update from ' || private.push_name(e.host), b, 'events', 'peu:' || upd, interval '1 day');
    exception when others then null;
    end;
  end loop;
  begin perform private.push_poke(); exception when others then null; end;
end $f$;
revoke all on function public.post_private_event_update(uuid, text) from public, anon;
grant execute on function public.post_private_event_update(uuid, text) to authenticated;

create or replace function public.delete_private_event_update(p_update uuid) returns void
language plpgsql security definer set search_path = public, private as $f$
begin
  delete from private.my_event_updates u using private.my_events e where u.id = p_update and e.id = u.event_id and e.host = auth.uid();
  if not found then raise exception 'Only the host can delete it.'; end if;
end $f$;
revoke all on function public.delete_private_event_update(uuid) from public, anon;
grant execute on function public.delete_private_event_update(uuid) to authenticated;

-- Same as 0072, plus the look and the updates (newest first).
create or replace function public.my_private_events() returns jsonb
language plpgsql security definer set search_path = public, private as $f$
declare me uuid := auth.uid();
begin
  if me is null then return '[]'::jsonb; end if;
  delete from private.my_events where ends_at < now() - interval '1 day';
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', e.id, 'title', e.title, 'place', e.place, 'about', e.about, 'starts_at', e.starts_at, 'ends_at', e.ends_at,
      'colour', e.colour, 'emoji', e.emoji, 'cover', e.cover,
      'host', jsonb_build_object('id', h.id, 'name', h.name), 'mine', e.host = me, 'answer', g.answer,
      'guests', coalesce((
        select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'answer', o.answer)
          order by case o.answer when 'going' then 0 when 'maybe' then 1 when 'invited' then 2 else 3 end, p.name)
        from private.my_event_guests o join public.profiles p on p.id = o.user_id
        where o.event_id = e.id and (p.id = me or not public.blocked_between(me, p.id))
      ), '[]'::jsonb),
      'updates', coalesce((
        select jsonb_agg(jsonb_build_object('id', u.id, 'body', u.body, 'at', u.created_at) order by u.created_at desc)
        from private.my_event_updates u where u.event_id = e.id
      ), '[]'::jsonb)
    ) order by e.starts_at)
    from private.my_events e
    join private.my_event_guests g on g.event_id = e.id and g.user_id = me
    join public.profiles h on h.id = e.host
    where e.ends_at > now() and not public.blocked_between(me, e.host)
  ), '[]'::jsonb);
end $f$;
revoke all on function public.my_private_events() from public, anon;
grant execute on function public.my_private_events() to authenticated;

insert into private.migration_log (file) select '0095_private_event_look_updates' where not exists (select 1 from private.migration_log where file = '0095_private_event_look_updates');
