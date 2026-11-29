-- Admin: the Events list (festivals, gigs and the like not tied to a venue). See every event, add one, edit it, hide
-- or show it, delete it. Every change goes in private.admin_log. Run in the Supabase SQL editor.
create or replace function public.admin_events() returns jsonb language plpgsql stable security definer set search_path = public, private as $f$
begin
  perform private.require_admin();
  return coalesce((select jsonb_agg(to_jsonb(e) order by e.starts_at) from (select id, title, kind, place, starts_at, ends_at, source_url, active from public.events where ends_at > now() - interval '1 day' order by starts_at limit 300) e), '[]'::jsonb);
end $f$;
create or replace function public.admin_save_event(p_id uuid, p_title text, p_kind text, p_place text, p_starts timestamptz, p_ends timestamptz, p_url text, p_active boolean) returns jsonb language plpgsql security definer set search_path = public, private as $f$
declare i uuid := p_id; u text := nullif(btrim(coalesce(p_url, '')), '');
begin
  perform private.require_admin();
  if p_ends is null or p_starts is null or p_ends <= p_starts then raise exception 'The end has to be after the start.'; end if;
  if u is not null and u not like 'https://%' then raise exception 'The link has to start with https://'; end if;
  begin
    if i is null then insert into public.events (title, kind, place, starts_at, ends_at, source_url, active) values (btrim(p_title), p_kind, btrim(p_place), p_starts, p_ends, u, coalesce(p_active, true)) returning id into i;
    else update public.events set title = btrim(p_title), kind = p_kind, place = btrim(p_place), starts_at = p_starts, ends_at = p_ends, source_url = u, active = coalesce(p_active, active) where id = i;
      if not found then raise exception 'That event is gone.'; end if; end if;
  exception when check_violation then raise exception 'Check the title (3 to 120 letters), the place and the kind.'; end;
  perform private.log_admin(case when p_id is null then 'event_add' else 'event_edit' end, jsonb_build_object('event', i, 'title', btrim(p_title), 'active', p_active));
  return public.admin_events();
end $f$;
create or replace function public.admin_delete_event(p_id uuid) returns jsonb language plpgsql security definer set search_path = public, private as $f$
declare t text;
begin
  perform private.require_admin();
  delete from public.events where id = p_id returning title into t;
  if t is not null then perform private.log_admin('event_delete', jsonb_build_object('event', p_id, 'title', t)); end if;
  return public.admin_events();
end $f$;
revoke all on function public.admin_events(), public.admin_save_event(uuid, text, text, text, timestamptz, timestamptz, text, boolean), public.admin_delete_event(uuid) from public, anon;
grant execute on function public.admin_events(), public.admin_save_event(uuid, text, text, text, timestamptz, timestamptz, text, boolean), public.admin_delete_event(uuid) to authenticated;
notify pgrst, 'reload schema';
insert into private.migration_log (file) values ('0055_admin_events');
