-- 0066: a tapped message notification opens that friend's chat, and notifications say Cruzy.
-- private.push_enqueue (0035) now also puts the sender's id ('actor') in the notification's data, so the phone app
-- can open the right chat (mobile/src/push.ts tapTarget). The recipient already sees the sender's name in the title,
-- so nothing new is shared. Older notification texts still said "Crewzy" or "Frendzy": they are swapped for Cruzy here,
-- in the one place every notification goes through, rather than rewriting each trigger.
create or replace function private.push_enqueue(
  p_to uuid, p_kind text, p_actor uuid, p_title text, p_body text, p_screen text, p_key text, p_cooldown interval
) returns boolean
language plpgsql security definer set search_path = public, private as $f$
declare k private.push_kinds; wanted boolean; got boolean;
begin
  if p_to is null or p_to = p_actor then return false; end if;
  select * into k from private.push_kinds where kind = p_kind and live;
  if not found then return false; end if;
  if not exists (select 1 from private.push_tokens where user_id = p_to) then return false; end if;
  select coalesce((select s.enabled from private.push_settings s where s.user_id = p_to and s.kind = p_kind), k.default_on) into wanted;
  if not wanted then return false; end if;
  if p_actor is not null and (public.blocked_between(p_actor, p_to) or private.hidden_for(p_actor, p_to)) then return false; end if;
  if p_key is not null then
    insert into private.push_sent (recipient, kind, dedupe_key) values (p_to, p_kind, p_key)
    on conflict (recipient, kind, dedupe_key) do update set at = now() where private.push_sent.at < now() - p_cooldown
    returning true into got;
    if got is null then return false; end if;
  end if;
  insert into private.push_queue (recipient, kind, title, body, data)
  values (p_to, p_kind,
    left(regexp_replace(p_title, 'Crewzy|Frendzy', 'Cruzy', 'g'), 100),
    left(regexp_replace(p_body, 'Crewzy|Frendzy', 'Cruzy', 'g'), 200),
    jsonb_strip_nulls(jsonb_build_object('kind', p_kind, 'screen', p_screen, 'actor', p_actor::text)));
  return true;
end;
$f$;
revoke all on function private.push_enqueue(uuid, text, uuid, text, text, text, text, interval) from public, anon, authenticated;
insert into private.migration_log (file) values ('0066_push_opens_chat');
