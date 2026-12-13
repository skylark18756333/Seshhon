-- Event "About": a short summary from the event's own listing (who's playing, what to expect). Shown on the event screen
-- in the phone app. Admins write it on the website (Admin > Events). Run in the Supabase SQL editor.
alter table public.events add column if not exists time_to_confirm boolean not null default false;
alter table public.events add column if not exists about text check (about is null or char_length(about) <= 1200);
create or replace function public.api_events() returns jsonb language sql stable set search_path = public as $f$ select coalesce(jsonb_agg(row_to_json(x)::jsonb order by x.starts_at), '[]'::jsonb) from (select id, title, kind, place, lat, lng, starts_at, ends_at, source_url, time_to_confirm, about from public.events where active and ends_at > now()) x; $f$;
create or replace function public.admin_events() returns jsonb language plpgsql stable security definer set search_path = public, private as $f$ begin perform private.require_admin(); return coalesce((select jsonb_agg(to_jsonb(e) order by e.starts_at) from (select id, title, kind, place, starts_at, ends_at, source_url, active, about from public.events where ends_at > now() - interval '1 day' order by starts_at limit 300) e), '[]'::jsonb); end $f$;
create or replace function public.admin_event_about(p_id uuid, p_about text) returns jsonb language plpgsql security definer set search_path = public, private as $f$ begin perform private.require_admin(); update public.events set about = nullif(left(btrim(coalesce(p_about, '')), 1200), '') where id = p_id; if not found then raise exception 'That event is gone.'; end if; perform private.log_admin('event_about', jsonb_build_object('event', p_id)); return public.admin_events(); end $f$;
revoke all on function public.admin_event_about(uuid, text) from public, anon;
grant execute on function public.admin_event_about(uuid, text) to authenticated;
notify pgrst, 'reload schema';
insert into private.migration_log (file) values ('0063_event_about');
