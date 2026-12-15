-- 0088: venues for all of Australia (Sarah, 2026-12-14: "do all AU").
-- * Every venue gets an area: the half-degree square (about 50 km) it sits in, like '-64:231' for Perth CBD
--   (floor(lat * 2) : floor(lng * 2)). The phone asks only for the few squares around its map, so nobody downloads
--   50,000+ venues. The squares are worked out on the phone; nothing about where anyone is gets stored.
-- * api_venues_in(areas) sends the venues in up to 9 squares, with their position and opening hours.
-- * api_venues_by_id(ids) fills in a venue from elsewhere (a catch-up's vote in another city, say).
-- * api_venues() and venue_pins() (older apps and the website) keep sending greater Perth only, as before,
--   so an older phone never gets the whole country in one go.
-- * Opening hours are back in the venue list ('hours'; 0085 left them out by mistake).
-- * private.import_au_fetch() then private.import_au_finish(): loads supabase/venues/au/*.json (made by
--   tools/venues/import-osm.mjs) straight from GitHub. Same rules as the old perth-osm.sql: never deletes venues,
--   never touches hand-added ones, keeps staff hours and hand-set karaoke kinds.

alter table public.venues add column if not exists osm_id text;
create unique index if not exists venues_osm_id_key on public.venues (osm_id);
alter table public.venues add column if not exists opening_hours text;
alter table public.venues add column if not exists hours_source text;
alter table public.venues add column if not exists area text generated always as (
  case when lat is null or lng is null then null else floor(lat * 2)::int::text || ':' || floor(lng * 2)::int::text end) stored;
create index if not exists venues_area_idx on public.venues (area);

-- One list for every way of asking, so the fields stay the same as api_venues().
create or replace function private.venue_list(p_areas text[], p_ids uuid[], p_perth boolean) returns jsonb language sql stable security definer set search_path = public, private as $f$
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', v.id, 'name', v.name, 'kind', v.kind, 'closes', v.closes, 'hours', v.opening_hours, 'is_example', v.is_example, 'lat', v.lat, 'lng', v.lng,
      'average', t.average, 'ratings', coalesce(t.ratings, 0), 'my_stars', coalesce(mine.stars, 0), 'my_tags', coalesce(to_jsonb(mine.tags), '[]'::jsonb))
    || case when v.about is not null or cardinality(v.tags) > 0 or v.price_level is not null or v.accent is not null or vs.venue_id is not null
         then jsonb_build_object('tags', to_jsonb(v.tags), 'price', v.price_level, 'accent', v.accent, 'listed', true, 'verified', vs.venue_id is not null,
           'offers', (select count(*) from public.deals d where d.venue_id = v.id and d.active and not coalesce(d.in_review, false) and d.type in ('Food', 'Entry') and not d.is_alcohol),
           'featured', private.featured_venue(v.id)) else '{}'::jsonb end
    order by v.name), '[]'::jsonb)
  from public.venues v
  left join (select distinct venue_id from public.venue_staff) vs on vs.venue_id = v.id
  left join public.venue_ratings t on t.venue_id = v.id
  left join public.ratings mine on mine.venue_id = v.id and mine.user_id = auth.uid()
  where (p_areas is not null and v.area = any(p_areas))
     or (p_ids is not null and v.id = any(p_ids))
     or (p_perth and (v.lat is null or (v.lat between -32.9 and -31.2 and v.lng between 115.3 and 116.5)));
$f$;
revoke all on function private.venue_list(text[], uuid[], boolean) from public, anon, authenticated;

create or replace function public.api_venues_in(p_areas text[]) returns jsonb language plpgsql stable security definer set search_path = public, private as $f$
begin
  if auth.uid() is null then raise exception 'Log in first.'; end if;
  if p_areas is null or cardinality(p_areas) = 0 then return '[]'::jsonb; end if;
  if cardinality(p_areas) > 9 then raise exception 'Too many areas at once.'; end if;
  -- Hand-added venues with no pin yet come along with every load, as they did before.
  return private.venue_list(p_areas || array[]::text[], (select array_agg(id) from public.venues where lat is null or lng is null), false);
end $f$;
revoke all on function public.api_venues_in(text[]) from public, anon;
grant execute on function public.api_venues_in(text[]) to authenticated;

create or replace function public.api_venues_by_id(p_ids uuid[]) returns jsonb language plpgsql stable security definer set search_path = public, private as $f$
begin
  if auth.uid() is null then raise exception 'Log in first.'; end if;
  if p_ids is null or cardinality(p_ids) = 0 then return '[]'::jsonb; end if;
  return private.venue_list(null, p_ids[1:200], false);
end $f$;
revoke all on function public.api_venues_by_id(uuid[]) from public, anon;
grant execute on function public.api_venues_by_id(uuid[]) to authenticated;

-- Older apps and the website: greater Perth only, as before.
create or replace function public.api_venues() returns jsonb language sql stable security definer set search_path = public, private as $f$
  select private.venue_list(null, null, true);
$f$;
revoke all on function public.api_venues() from public, anon;
grant execute on function public.api_venues() to authenticated;

create or replace function public.venue_pins() returns jsonb language sql stable security invoker set search_path = public as $f$
  select coalesce(jsonb_agg(jsonb_build_object('id', v.id, 'lat', v.lat, 'lng', v.lng)), '[]'::jsonb)
  from public.venues v
  where v.lat between -32.9 and -31.2 and v.lng between 115.3 and 116.5;
$f$;
revoke all on function public.venue_pins() from public, anon, authenticated;
grant execute on function public.venue_pins() to authenticated;

-- ---- The import: rows are [osm_id, name, kind, lat, lng, hours or null] ----
create or replace function private.import_venues(p jsonb) returns integer language plpgsql security definer set search_path = public, private as $f$
declare n integer;
begin
  insert into public.venues (osm_id, name, kind, lat, lng, opening_hours, hours_source)
  select r->>0, r->>1, r->>2, (r->>3)::double precision, (r->>4)::double precision, nullif(r->>5, ''), case when nullif(r->>5, '') is null then null else 'osm' end
    from jsonb_array_elements(p) r
    where jsonb_typeof(r) = 'array' and coalesce(r->>0, '') <> '' and coalesce(r->>1, '') <> '' and coalesce(r->>2, '') <> ''
  on conflict (osm_id) do update set name = excluded.name,
    kind = case when venues.kind ~* 'karaoke' and excluded.kind !~* 'karaoke' then venues.kind else excluded.kind end,
    lat = excluded.lat, lng = excluded.lng,
    opening_hours = case when venues.hours_source = 'staff' then venues.opening_hours else excluded.opening_hours end,
    hours_source = case when venues.hours_source = 'staff' then 'staff' else excluded.hours_source end;
  get diagnostics n = row_count;
  return n;
end $f$;

-- Step 1: ask GitHub for each state's file (pg_net fetches in the background, a few seconds).
create or replace function private.import_au_fetch() returns text language plpgsql security definer set search_path = public, private as $f$
declare s text;
begin
  foreach s in array array['wa', 'nsw', 'vic', 'qld', 'sa', 'tas', 'act', 'nt'] loop
    perform net.http_get(url := 'https://raw.githubusercontent.com/skylark18756333/Seshhon/main/supabase/venues/au/' || s || '.json', timeout_milliseconds := 120000);
  end loop;
  return 'Fetching 8 files. Wait a minute, then run: select private.import_au_finish();';
end $f$;

-- Step 2: load the newest answer for each state. Says which states loaded and how many venues.
create or replace function private.import_au_finish() returns jsonb language plpgsql security definer set search_path = public, private, net as $f$
declare r record; res jsonb := '{}'::jsonb; n integer; j jsonb;
begin
  for r in
    select x.id, x.status_code, x.content from net._http_response x
      where x.created > now() - interval '6 hours' and x.status_code = 200 and left(x.content, 16) = '{"cruzy_venues":'
      order by x.id desc
  loop
    j := r.content::jsonb;
    if not res ? (j->>'state') then   -- newest answer per state only
      n := private.import_venues(j->'rows');
      res := res || jsonb_build_object(j->>'state', n);
    end if;
  end loop;
  return res;
end $f$;
revoke all on function private.import_venues(jsonb), private.import_au_fetch(), private.import_au_finish() from public, anon, authenticated;

insert into private.migration_log (file) select '0088_venues_all_australia' where not exists (select 1 from private.migration_log where file = '0088_venues_all_australia');
notify pgrst, 'reload schema';
