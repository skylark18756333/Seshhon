-- 0097: crew group chats (Sarah, 2026-12-17). Every crew gets a chat for its members, locked the same way as friend
-- messages (0038): each phone locks a copy of the message for every other member with that member's lock (public
-- key), so this database only ever holds scrambled text. A copy sits here only until that member's phone has
-- collected it, then it is deleted; anything never collected is deleted after 7 days. Chat history lives on the
-- phones. A linked catch-up travels inside a locked message as a card, so the server never knows which crew it's in.
-- Only accepted members can read keys, send or collect. Blocks (and turned-off accounts) are skipped both ways.
-- Leaving or being taken out of a crew drops anything waiting to or from you in it. Needs 0031, 0035, 0038, 0066.
-- Safe to run more than once.

create table if not exists private.crew_message_queue (
  id uuid primary key default gen_random_uuid(),
  msg_id uuid not null,                                    -- the same for every member's copy of one message
  crew_id uuid not null references private.crews (id) on delete cascade,
  from_user uuid not null references public.profiles (id) on delete cascade,
  to_user uuid not null references public.profiles (id) on delete cascade,
  sender_key text not null check (char_length(sender_key) between 20 and 100),
  body text not null check (char_length(body) between 1 and 6000),
  created_at timestamptz not null default now()
);
create index if not exists crew_message_queue_to on private.crew_message_queue (to_user, created_at);
create index if not exists crew_message_queue_from on private.crew_message_queue (from_user, created_at);
alter table private.crew_message_queue enable row level security;
revoke all on private.crew_message_queue from public, anon, authenticated;

create or replace function private.crew_member(p_crew uuid, p_user uuid) returns boolean language sql stable security definer set search_path = public, private as $f$ select exists (select 1 from private.crew_members m where m.crew_id = p_crew and m.user_id = p_user and m.state = 'member') $f$;
revoke all on function private.crew_member(uuid, uuid) from public, anon, authenticated;

-- The locks of the other members, so my phone can lock a copy for each. Members only. No lock yet: left out.
create or replace function public.crew_message_keys(p_crew uuid) returns jsonb language sql stable security definer set search_path = public, private as $f$
  select coalesce(jsonb_agg(jsonb_build_object('id', m.user_id, 'key', k.public_key)), '[]'::jsonb)
  from private.crew_members m join private.message_keys k on k.user_id = m.user_id
  where m.crew_id = p_crew and m.state = 'member' and m.user_id <> auth.uid()
    and private.crew_member(p_crew, auth.uid()) and not public.blocked_between(m.user_id, auth.uid()) $f$;

-- Leave one message for the crew: p_items = [{"to": member id, "body": locked text}, ...], one per member.
create or replace function public.send_crew_message(p_crew uuid, p_sender_key text, p_items jsonb) returns uuid language plpgsql security definer set search_path = public, private as $f$
declare me uuid := auth.uid(); mid uuid := gen_random_uuid(); it jsonb; t uuid;
begin
  if me is null then raise exception 'Sign in first.'; end if;
  if not private.crew_member(p_crew, me) then raise exception 'Only people in this crew can write in its chat.'; end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then raise exception 'Nobody else in the crew has opened Messages yet.'; end if;
  if jsonb_array_length(p_items) > 15 then raise exception 'Too many copies.'; end if;
  if (select count(distinct msg_id) from private.crew_message_queue where from_user = me and created_at > now() - interval '1 minute') >= 30 then raise exception 'Slow down a little, then try again.'; end if;
  if random() < 0.05 then delete from private.crew_message_queue where created_at < now() - interval '7 days'; end if;
  for it in select * from jsonb_array_elements(p_items) loop
    t := (it ->> 'to')::uuid;
    if t is null or t = me or not private.crew_member(p_crew, t) or public.blocked_between(t, me) then continue; end if;
    if (select count(*) from private.crew_message_queue where to_user = t and crew_id = p_crew) >= 300 then continue; end if;
    insert into private.crew_message_queue (msg_id, crew_id, from_user, to_user, sender_key, body) values (mid, p_crew, me, t, p_sender_key, it ->> 'body');
  end loop;
  return mid;
end $f$;

-- Crew messages waiting for me (oldest first), only from crews I'm still in.
create or replace function public.my_crew_messages() returns jsonb language sql stable security definer set search_path = public, private as $f$
  select coalesce(jsonb_agg(jsonb_build_object('id', q.id, 'msg', q.msg_id, 'crew', q.crew_id, 'from', q.from_user, 'name', p.name, 'key', q.sender_key, 'body', q.body, 'at', q.created_at) order by q.created_at), '[]'::jsonb)
  from private.crew_message_queue q join public.profiles p on p.id = q.from_user
  where q.to_user = auth.uid() and q.created_at > now() - interval '7 days' and private.crew_member(q.crew_id, auth.uid()) $f$;

-- My phone has them: delete them from here.
create or replace function public.got_crew_messages(p_ids uuid[]) returns void language sql security definer set search_path = public, private as $f$
  delete from private.crew_message_queue where to_user = auth.uid() and id = any (p_ids) $f$;

revoke all on function public.crew_message_keys(uuid), public.send_crew_message(uuid, text, jsonb), public.my_crew_messages(), public.got_crew_messages(uuid[]) from public, anon;
grant execute on function public.crew_message_keys(uuid), public.send_crew_message(uuid, text, jsonb), public.my_crew_messages(), public.got_crew_messages(uuid[]) to authenticated;

-- Out of a crew: drop anything waiting to or from them in it.
create or replace function private.forget_crew_messages() returns trigger language plpgsql security definer set search_path = public, private as $f$
begin
  delete from private.crew_message_queue where crew_id = old.crew_id and (to_user = old.user_id or from_user = old.user_id);
  return old;
end $f$;
revoke all on function private.forget_crew_messages() from public, anon, authenticated;
drop trigger if exists crew_members_forget_messages on private.crew_members;
create trigger crew_members_forget_messages after delete on private.crew_members for each row execute function private.forget_crew_messages();

-- A phone notification: "Sarah wrote in Friday Crew". Never the message. At most one a minute per crew.
insert into private.push_kinds (kind, label, hint, default_on, live, sort) values
  ('crew_chat', 'Crew chats', 'When someone writes in a crew chat. It says who and which crew, never what.', true, true, 4)
on conflict (kind) do update set label = excluded.label, hint = excluded.hint, live = true;
create or replace function private.push_on_crew_message() returns trigger language plpgsql security definer set search_path = public, private as $f$
begin
  begin
    if private.push_enqueue(new.to_user, 'crew_chat', new.from_user, private.push_name(new.from_user) || ' wrote in ' || coalesce((select c.name from private.crews c where c.id = new.crew_id), 'your crew'),
         'Open Cruzy to read it.', 'messages', new.crew_id::text, interval '1 minute') then
      perform private.push_poke();
    end if;
  exception when others then null;
  end;
  return new;
end $f$;
revoke all on function private.push_on_crew_message() from public, anon, authenticated;
drop trigger if exists crew_message_queue_push on private.crew_message_queue;
create trigger crew_message_queue_push after insert on private.crew_message_queue for each row execute function private.push_on_crew_message();

insert into private.migration_log (file) select '0097_crew_chats' where not exists (select 1 from private.migration_log where file = '0097_crew_chats');
