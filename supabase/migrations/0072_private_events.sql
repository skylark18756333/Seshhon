-- Private events (Sarah, 2026-12-02): anyone can make their own event (a house party, a birthday, a footy day) that only
-- the people they invite can see. Invite all your friends in one tap, or pick friends and crews. 150 people max, host included.
-- Private events live in the private schema with no direct access, so they can never reach api_events (the public
-- Events list) or anyone who wasn't invited. Only friends can be invited, and never someone you've blocked.
-- The place is plain text the host types; no location is stored. An event and its guest list are deleted a day after it ends.
-- Needs 0004, 0031 and 0035. Safe to run more than once.

create table if not exists private.my_events (
  id uuid primary key default gen_random_uuid(),
  host uuid not null references public.profiles (id) on delete cascade,
  title text not null check (char_length(title) between 3 and 80),
  place text not null check (char_length(place) between 2 and 120),
  about text check (about is null or char_length(about) <= 500),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  created_at timestamptz not null default now(),
  check (ends_at > starts_at)
);
create index if not exists my_events_host on private.my_events (host);
create table if not exists private.my_event_guests (
  event_id uuid not null references private.my_events (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  answer text not null default 'invited' check (answer in ('invited', 'going', 'maybe', 'no')),
  created_at timestamptz not null default now(),
  primary key (event_id, user_id)
);
create index if not exists my_event_guests_user on private.my_event_guests (user_id);
alter table private.my_events enable row level security;
alter table private.my_event_guests enable row level security;
revoke all on private.my_events, private.my_event_guests from public, anon, authenticated;

insert into private.push_kinds (kind, label, hint, default_on, live, sort) values
  ('private_event', 'Private event invites', 'When a friend invites you to their private event.', true, true, 2)
on conflict (kind) do update set label = excluded.label, hint = excluded.hint, default_on = excluded.default_on, live = true;

-- Adds guests to an event: all friends, and/or picked friends, and/or the members of picked crews you're in.
-- Only accepted friends, never blocked. Each new guest gets a phone notification. Returns how many were added.
create or replace function private.my_event_invite(p_event uuid, p_host uuid, p_all boolean, p_people uuid[], p_crews uuid[]) returns integer
language plpgsql security definer set search_path = public, private as $f$
declare u uuid; n integer := 0; e private.my_events;
begin
  select * into e from private.my_events where id = p_event;
  for u in
    select distinct x.id from (
      select case when f.requester = p_host then f.addressee else f.requester end as id
        from public.friendships f where f.state = 'accepted' and p_host in (f.requester, f.addressee) and coalesce(p_all, false)
      union select unnest(coalesce(p_people, '{}'::uuid[]))
      union select m.user_id from private.crew_members m
        where m.crew_id = any(coalesce(p_crews, '{}'::uuid[])) and m.state = 'member'
          and exists (select 1 from private.crew_members me where me.crew_id = m.crew_id and me.user_id = p_host and me.state = 'member')
    ) x
    where x.id <> p_host and private.friends_pair(p_host, x.id) and not public.blocked_between(p_host, x.id)
  loop
    insert into private.my_event_guests (event_id, user_id) values (p_event, u) on conflict do nothing;
    if found then
      n := n + 1;
      begin
        perform private.push_enqueue(u, 'private_event', p_host, private.push_name(p_host) || ' invited you to ' || e.title,
          'A private event, just for the people invited. Open Cruzy to see it and say if you are going.', 'events', 'pe:' || p_event, interval '1 day');
      exception when others then null;
      end;
    end if;
  end loop;
  if (select count(*) from private.my_event_guests where event_id = p_event) > 150 then raise exception 'A private event is 150 people max, you included.'; end if;
  if n > 0 then begin perform private.push_poke(); exception when others then null; end; end if;
  return n;
end $f$;
revoke all on function private.my_event_invite(uuid, uuid, boolean, uuid[], uuid[]) from public, anon, authenticated;

create or replace function public.create_private_event(p_title text, p_place text, p_about text, p_starts_at timestamptz, p_ends_at timestamptz,
  p_all boolean, p_people uuid[], p_crews uuid[]) returns jsonb
language plpgsql security definer set search_path = public, private as $f$
declare me uuid := auth.uid(); e private.my_events; n integer;
begin
  if me is null then raise exception 'Log in first.'; end if;
  if char_length(btrim(coalesce(p_title, ''))) not between 3 and 80 then raise exception 'Give it a name of 3 to 80 characters.'; end if;
  if char_length(btrim(coalesce(p_place, ''))) not between 2 and 120 then raise exception 'Say where it is.'; end if;
  if p_starts_at is null or p_starts_at < now() - interval '5 minutes' then raise exception 'Pick a time that is still to come.'; end if;
  if p_starts_at > now() + interval '6 months' then raise exception 'You can plan up to 6 months ahead.'; end if;
  if p_ends_at is null or p_ends_at <= p_starts_at or p_ends_at > p_starts_at + interval '3 days' then raise exception 'It needs to end after it starts, within 3 days.'; end if;
  if (select count(*) from private.my_events where host = me and ends_at > now()) >= 10 then raise exception 'You have 10 events coming up already. Cancel one first.'; end if;
  if not coalesce(p_all, false) and coalesce(cardinality(p_people), 0) = 0 and coalesce(cardinality(p_crews), 0) = 0 then raise exception 'Invite someone: all your friends, or pick some.'; end if;
  insert into private.my_events (host, title, place, about, starts_at, ends_at)
  values (me, btrim(p_title), btrim(p_place), nullif(btrim(coalesce(p_about, '')), ''), p_starts_at, p_ends_at) returning * into e;
  insert into private.my_event_guests (event_id, user_id, answer) values (e.id, me, 'going');
  n := private.my_event_invite(e.id, me, p_all, p_people, p_crews);
  return jsonb_build_object('id', e.id, 'invited', n);
end $f$;
revoke all on function public.create_private_event(text, text, text, timestamptz, timestamptz, boolean, uuid[], uuid[]) from public, anon;
grant execute on function public.create_private_event(text, text, text, timestamptz, timestamptz, boolean, uuid[], uuid[]) to authenticated;

-- The host invites more people later (all friends again picks up anyone added since).
create or replace function public.invite_to_private_event(p_event uuid, p_all boolean, p_people uuid[], p_crews uuid[]) returns jsonb
language plpgsql security definer set search_path = public, private as $f$
begin
  if not exists (select 1 from private.my_events where id = p_event and host = auth.uid() and ends_at > now()) then raise exception 'Only the host can invite people.'; end if;
  return jsonb_build_object('invited', private.my_event_invite(p_event, auth.uid(), p_all, p_people, p_crews));
end $f$;
revoke all on function public.invite_to_private_event(uuid, boolean, uuid[], uuid[]) from public, anon;
grant execute on function public.invite_to_private_event(uuid, boolean, uuid[], uuid[]) to authenticated;

create or replace function public.answer_private_event(p_event uuid, p_answer text) returns void
language plpgsql security definer set search_path = public, private as $f$
begin
  if p_answer not in ('going', 'maybe', 'no') then raise exception 'Going, maybe or no.'; end if;
  update private.my_event_guests set answer = p_answer where event_id = p_event and user_id = auth.uid()
    and not exists (select 1 from private.my_events e where e.id = p_event and e.host = auth.uid());
  if not found then raise exception 'That event is not there any more.'; end if;
end $f$;
revoke all on function public.answer_private_event(uuid, text) from public, anon;
grant execute on function public.answer_private_event(uuid, text) to authenticated;

-- The host cancels it: it disappears for everyone, with its guest list.
create or replace function public.cancel_private_event(p_event uuid) returns void
language plpgsql security definer set search_path = public, private as $f$
begin
  delete from private.my_events where id = p_event and host = auth.uid();
  if not found then raise exception 'Only the host can cancel it.'; end if;
end $f$;
revoke all on function public.cancel_private_event(uuid) from public, anon;
grant execute on function public.cancel_private_event(uuid) to authenticated;

-- The private events you host or were invited to (ones you said no to stay listed, so you can change your mind),
-- with who's going. Guests blocked with you are left out of the list you see. Old events are cleared out first.
create or replace function public.my_private_events() returns jsonb
language plpgsql security definer set search_path = public, private as $f$
declare me uuid := auth.uid();
begin
  if me is null then return '[]'::jsonb; end if;
  delete from private.my_events where ends_at < now() - interval '1 day';
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', e.id, 'title', e.title, 'place', e.place, 'about', e.about, 'starts_at', e.starts_at, 'ends_at', e.ends_at,
      'host', jsonb_build_object('id', h.id, 'name', h.name), 'mine', e.host = me, 'answer', g.answer,
      'guests', coalesce((
        select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'answer', o.answer)
          order by case o.answer when 'going' then 0 when 'maybe' then 1 when 'invited' then 2 else 3 end, p.name)
        from private.my_event_guests o join public.profiles p on p.id = o.user_id
        where o.event_id = e.id and (p.id = me or not public.blocked_between(me, p.id))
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

insert into private.migration_log (file) values ('0072_private_events');
