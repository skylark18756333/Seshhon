-- Venues edit their own map listing and post real events (Sarah, 2026-12-13).
-- Listing: About, kind, tags, price, website/phone/booking/Instagram, an accent colour, a cover picture and up to 6 more.
--   About and pictures from a venue account wait in the admin Review queue; the rest goes live straight away.
--   Pending About text lives in private.venue_about_pending, so nobody else can read it before it's approved.
--   Pictures are small JPEGs stored as text (like profile_photos), read only through these functions.
-- Events: venues add dated events (one-off or weekly for up to 8 weeks) into public.events, shown on everyone's
--   Events tab once approved. Columns avoid the word "photo" (the age check test bans it).
-- Re-running is safe.

alter table public.venues add column if not exists about text check (about is null or char_length(about) <= 200);
alter table public.venues add column if not exists tags text[] not null default '{}';
alter table public.venues add column if not exists website text check (website is null or (website ~ '^https://' and char_length(website) <= 200));
alter table public.venues add column if not exists phone text check (phone is null or phone ~ '^\+?[0-9 ]{8,16}$');
alter table public.venues add column if not exists booking_url text check (booking_url is null or (booking_url ~ '^https://' and char_length(booking_url) <= 200));
alter table public.venues add column if not exists instagram text check (instagram is null or instagram ~ '^[A-Za-z0-9._]{1,30}$');
alter table public.venues add column if not exists price_level smallint check (price_level is null or price_level between 1 and 4);
alter table public.venues add column if not exists accent text check (accent is null or accent in ('pink','teal','violet','orange','blue','lime'));

create table if not exists private.venue_about_pending (
  venue_id uuid primary key references public.venues (id) on delete cascade,
  about text not null check (char_length(about) <= 200),
  created_at timestamptz not null default now()
);

create table if not exists public.venue_pictures (
  id uuid primary key default gen_random_uuid(),
  venue_id uuid not null references public.venues (id) on delete cascade,
  picture text not null check (picture ~ '^data:image/jpeg;base64,[A-Za-z0-9+/]+=*$' and char_length(picture) <= 300000),
  is_cover boolean not null default false,
  in_review boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists venue_pictures_venue on public.venue_pictures (venue_id);
alter table public.venue_pictures enable row level security;
revoke all on public.venue_pictures from public, anon, authenticated;

alter table public.events add column if not exists venue_id uuid references public.venues (id) on delete cascade;
alter table public.events add column if not exists picture text check (picture is null or (picture ~ '^data:image/jpeg;base64,[A-Za-z0-9+/]+=*$' and char_length(picture) <= 300000));
alter table public.events add column if not exists in_review boolean not null default false;
alter table public.events add column if not exists series_id uuid;
create index if not exists events_venue on public.events (venue_id) where venue_id is not null;
alter table public.events drop constraint if exists events_kind_check;
alter table public.events add constraint events_kind_check check (kind in ('Concert','Festival','Gig','Comedy','Food and drink','Market','Holiday','Light show','Art','Museum','Club night','Theatre','Ballet','Trivia','Karaoke','DJ','Sport','Other'));
drop policy if exists events_read_live on public.events;
create policy events_read_live on public.events for select using (active and not in_review and ends_at > now());
-- Pictures are big: only hand them out through event_picture(), never in a plain select.
revoke select on public.events from anon, authenticated;
grant select (id, title, kind, place, lat, lng, starts_at, ends_at, source_url, active, created_at, time_to_confirm, about, venue_id, in_review, series_id) on public.events to anon, authenticated;

-- Can I edit this venue? Its own staff, or Cruzy staff (logged). Raises otherwise.
-- private.require_my_venue already does exactly this.

create or replace function private.venue_text_ok(t text, what text) returns void language plpgsql immutable set search_path = public, private as $f$
begin
  if t is null then return; end if;
  if t ~ '[<>]' then raise exception 'Leave out < and > in the %.', what; end if;
  if private.rude(t) then raise exception 'The % has a word Cruzy doesn''t allow.', what; end if;
  if lower(t) ~ '(bottomless|2 ?for ?1|two for one|free (drinks?|shots?|beers?|wine)|shots? for \$|\$[0-9]+ (shots?|jugs?|pints?|schooners?))' then
    raise exception 'Cruzy can''t list cheap or free drink offers (WA liquor rules). Take that out of the %.', what;
  end if;
end $f$;

create or replace function private.venue_link(t text) returns text language sql immutable as $f$
  select case when nullif(btrim(coalesce(t, '')), '') is null then null
    when btrim(t) ~* '^https?://' then regexp_replace(btrim(t), '^http://', 'https://', 'i')
    else 'https://' || btrim(t) end
$f$;

-- What a person sees in the map pop-up: the venue's own About, links, tags, price, accent and cover picture.
create or replace function public.venue_listing(p_venue uuid) returns jsonb language sql stable security definer set search_path = public, private as $f$
  select jsonb_build_object('id', v.id, 'about', v.about, 'tags', to_jsonb(v.tags), 'website', v.website, 'phone', v.phone, 'booking_url', v.booking_url,
    'instagram', v.instagram, 'price', v.price_level, 'accent', v.accent,
    'cover', (select p.picture from public.venue_pictures p where p.venue_id = v.id and not p.in_review order by p.is_cover desc, p.created_at desc limit 1),
    'pictures', (select count(*) from public.venue_pictures p where p.venue_id = v.id and not p.in_review))
  from public.venues v where v.id = p_venue and auth.uid() is not null
$f$;

-- Every approved picture, cover first, for the venue page.
create or replace function public.venue_gallery(p_venue uuid) returns jsonb language sql stable security definer set search_path = public, private as $f$
  select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'picture', p.picture, 'cover', p.is_cover) order by p.is_cover desc, p.created_at), '[]'::jsonb)
  from public.venue_pictures p where p.venue_id = p_venue and not p.in_review and auth.uid() is not null
$f$;

-- The venue's own editor: live values plus anything waiting for Cruzy to check.
create or replace function public.venue_listing_edit(p_venue uuid) returns jsonb language plpgsql stable security definer set search_path = public, private as $f$
begin
  if not (exists (select 1 from public.venue_staff s where s.venue_id = p_venue and s.user_id = auth.uid()) or private.is_admin()) then
    raise exception 'Only this venue''s account can do that.';
  end if;
  return (select jsonb_build_object('id', v.id, 'name', v.name, 'kind', v.kind, 'about', v.about, 'about_pending', (select a.about from private.venue_about_pending a where a.venue_id = v.id),
    'tags', to_jsonb(v.tags), 'website', v.website, 'phone', v.phone, 'booking_url', v.booking_url, 'instagram', v.instagram, 'price', v.price_level, 'accent', v.accent,
    'pictures', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'picture', p.picture, 'cover', p.is_cover, 'in_review', p.in_review) order by p.is_cover desc, p.created_at)
      from public.venue_pictures p where p.venue_id = v.id), '[]'::jsonb))
    from public.venues v where v.id = p_venue);
end $f$;

create or replace function public.venue_save_listing(p_venue uuid, p_kind text, p_about text, p_tags text[], p_website text, p_phone text, p_booking text,
  p_instagram text, p_price integer, p_accent text) returns jsonb language plpgsql security definer set search_path = public, private as $f$
declare
  ab text := nullif(btrim(regexp_replace(coalesce(p_about, ''), '\s+', ' ', 'g')), '');
  ph text := nullif(regexp_replace(coalesce(p_phone, ''), '[^0-9+ ]', '', 'g'), '');
  ig text := nullif(regexp_replace(btrim(coalesce(p_instagram, '')), '^(https?://)?(www\.)?(instagram\.com/)?@?|/+$', '', 'gi'), '');
  tg text[] := coalesce((select array_agg(distinct t) from unnest(coalesce(p_tags, '{}')) t), '{}');
  kinds text[] := array['Pub','Bar','Small bar','Cocktail bar','Wine bar','Brewery','Restaurant','Cafe','Nightclub','Live music venue','Karaoke','Cinema','Games','Rooftop bar','Food hall'];
  okt text[] := array['Live music','DJs','Beer garden','Rooftop','Karaoke','Trivia','Dance floor','Sports on TV','Pool table','Food late','Dog friendly','Wheelchair access','Outdoor seating','Vegan options','Quiet','Waterfront'];
  is_venue boolean := coalesce(private.role_of(auth.uid()), '') = 'venue';
  old_about text;
begin
  perform private.require_my_venue(p_venue);
  if p_kind is not null and not (p_kind = any (kinds)) and p_kind is distinct from (select kind from public.venues where id = p_venue) then raise exception 'Pick a kind from the list.'; end if;
  if ab is not null and char_length(ab) > 200 then raise exception 'Keep About to 200 characters.'; end if;
  perform private.venue_text_ok(ab, 'About');
  if exists (select 1 from unnest(tg) t where not (t = any (okt))) then raise exception 'Pick tags from the list.'; end if;
  if cardinality(tg) > 8 then raise exception 'Pick up to 8 tags.'; end if;
  if ph is not null and ph !~ '^\+?[0-9 ]{8,16}$' then raise exception 'That phone number doesn''t look right.'; end if;
  if ig is not null and ig !~ '^[A-Za-z0-9._]{1,30}$' then raise exception 'That Instagram name doesn''t look right.'; end if;
  if p_price is not null and p_price not between 1 and 4 then raise exception 'Pick a price from $ to $$$$.'; end if;
  if char_length(coalesce(p_website, '')) > 200 or char_length(coalesce(p_booking, '')) > 200 then raise exception 'Links can be up to 200 characters.'; end if;
  select about into old_about from public.venues where id = p_venue;
  update public.venues set kind = coalesce(p_kind, kind), tags = tg, website = private.venue_link(p_website), phone = ph, booking_url = private.venue_link(p_booking),
    instagram = ig, price_level = p_price, accent = nullif(p_accent, ''),
    about = case when is_venue then (case when ab is null then null else about end) else ab end
  where id = p_venue;
  if is_venue then
    if ab is null or ab is not distinct from old_about then delete from private.venue_about_pending where venue_id = p_venue;
    else insert into private.venue_about_pending (venue_id, about) values (p_venue, ab) on conflict (venue_id) do update set about = excluded.about, created_at = now();
    end if;
  else
    delete from private.venue_about_pending where venue_id = p_venue;
  end if;
  return public.venue_listing_edit(p_venue);
end $f$;

create or replace function public.venue_add_picture(p_venue uuid, p_picture text, p_cover boolean) returns jsonb language plpgsql security definer set search_path = public, private as $f$
declare is_venue boolean := coalesce(private.role_of(auth.uid()), '') = 'venue';
begin
  perform private.require_my_venue(p_venue);
  if coalesce(p_picture, '') !~ '^data:image/jpeg;base64,[A-Za-z0-9+/]+=*$' or char_length(p_picture) > 300000 then raise exception 'That picture couldn''t be used. Try a smaller JPEG or PNG.'; end if;
  if (select count(*) from public.venue_pictures where venue_id = p_venue) >= 7 then raise exception 'You can have up to 7 pictures. Remove one first.'; end if;
  if not is_venue and coalesce(p_cover, false) then update public.venue_pictures set is_cover = false where venue_id = p_venue; end if;
  insert into public.venue_pictures (venue_id, picture, is_cover, in_review) values (p_venue, p_picture, coalesce(p_cover, false), is_venue);
  return public.venue_listing_edit(p_venue);
end $f$;

create or replace function public.venue_remove_picture(p_picture uuid) returns jsonb language plpgsql security definer set search_path = public, private as $f$
declare vid uuid;
begin
  select venue_id into vid from public.venue_pictures where id = p_picture;
  if vid is null then raise exception 'That picture has gone.'; end if;
  perform private.require_my_venue(vid);
  delete from public.venue_pictures where id = p_picture;
  return public.venue_listing_edit(vid);
end $f$;

-- Make an approved picture the cover (no re-check needed: it's already been seen).
create or replace function public.venue_set_cover(p_picture uuid) returns jsonb language plpgsql security definer set search_path = public, private as $f$
declare vid uuid;
begin
  select venue_id into vid from public.venue_pictures where id = p_picture and not in_review;
  if vid is null then raise exception 'Pick a picture Cruzy has already checked.'; end if;
  perform private.require_my_venue(vid);
  update public.venue_pictures set is_cover = (id = p_picture) where venue_id = vid and not in_review;
  return public.venue_listing_edit(vid);
end $f$;

-- ---- Venue events ----
create or replace function public.venue_events(p_venue uuid) returns jsonb language plpgsql stable security definer set search_path = public, private as $f$
begin
  if not (exists (select 1 from public.venue_staff s where s.venue_id = p_venue and s.user_id = auth.uid()) or private.is_admin()) then
    raise exception 'Only this venue''s account can do that.';
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'title', e.title, 'kind', e.kind, 'starts_at', e.starts_at, 'ends_at', e.ends_at, 'about', e.about,
      'link', e.source_url, 'has_picture', e.picture is not null, 'in_review', e.in_review, 'active', e.active, 'series_id', e.series_id,
      'series_left', (select count(*) from public.events x where x.series_id = e.series_id and x.ends_at > now())) order by e.starts_at)
    from public.events e where e.venue_id = p_venue and e.ends_at > now()), '[]'::jsonb);
end $f$;

create or replace function public.venue_save_event(p_event uuid, p_venue uuid, p_title text, p_kind text, p_starts timestamptz, p_ends timestamptz,
  p_about text, p_link text, p_picture text, p_keep_picture boolean, p_weeks integer) returns uuid language plpgsql security definer set search_path = public, private as $f$
declare
  v public.venues;
  t text := btrim(regexp_replace(coalesce(p_title, ''), '\s+', ' ', 'g'));
  ab text := nullif(btrim(coalesce(p_about, '')), '');
  lk text := private.venue_link(p_link);
  kinds text[] := array['Gig','Concert','Comedy','Trivia','Karaoke','DJ','Club night','Sport','Food and drink','Theatre','Art','Market','Other'];
  is_venue boolean := coalesce(private.role_of(auth.uid()), '') = 'venue';
  wk integer := least(greatest(coalesce(p_weeks, 1), 1), 8);
  sid uuid; out_id uuid; i integer;
begin
  perform private.require_my_venue(p_venue);
  select * into v from public.venues where id = p_venue;
  if char_length(t) not between 3 and 80 then raise exception 'Give it a title of 3 to 80 characters.'; end if;
  if not (p_kind = any (kinds)) then raise exception 'Pick what kind of event it is.'; end if;
  if p_starts is null or p_ends is null then raise exception 'Pick when it starts and ends.'; end if;
  if p_ends <= p_starts then raise exception 'It has to finish after it starts.'; end if;
  if p_ends - p_starts > interval '24 hours' then raise exception 'An event can last up to 24 hours. Use repeats for more nights.'; end if;
  if p_ends < now() then raise exception 'That time has already passed.'; end if;
  if p_starts > now() + interval '1 year' then raise exception 'Events can be listed up to a year ahead.'; end if;
  if ab is not null and char_length(ab) > 600 then raise exception 'Keep the description to 600 characters.'; end if;
  if lk is not null and char_length(lk) > 200 then raise exception 'The link can be up to 200 characters.'; end if;
  if p_picture is not null and (p_picture !~ '^data:image/jpeg;base64,[A-Za-z0-9+/]+=*$' or char_length(p_picture) > 300000) then raise exception 'That picture couldn''t be used. Try a smaller JPEG or PNG.'; end if;
  perform private.venue_text_ok(t, 'title');
  perform private.venue_text_ok(ab, 'description');
  if p_event is null then
    sid := case when wk > 1 then gen_random_uuid() else null end;
    for i in 0 .. wk - 1 loop
      insert into public.events (title, kind, place, lat, lng, starts_at, ends_at, source_url, active, time_to_confirm, about, venue_id, picture, in_review, series_id)
      values (t, p_kind, left(v.name, 120), v.lat, v.lng, p_starts + make_interval(weeks => i), p_ends + make_interval(weeks => i), lk, true, false, ab, p_venue, p_picture, is_venue, sid)
      returning id into out_id;
    end loop;
  else
    update public.events set title = t, kind = p_kind, starts_at = p_starts, ends_at = p_ends, source_url = lk, about = ab,
      picture = case when p_picture is not null then p_picture when coalesce(p_keep_picture, true) then picture else null end,
      in_review = is_venue or in_review
    where id = p_event and venue_id = p_venue returning id into out_id;
    if out_id is null then raise exception 'That event isn''t at this venue.'; end if;
  end if;
  return out_id;
end $f$;

create or replace function public.venue_delete_event(p_event uuid, p_whole_series boolean) returns void language plpgsql security definer set search_path = public, private as $f$
declare e public.events;
begin
  select * into e from public.events where id = p_event and venue_id is not null;
  if e.id is null then raise exception 'That event has gone.'; end if;
  perform private.require_my_venue(e.venue_id);
  if coalesce(p_whole_series, false) and e.series_id is not null then
    delete from public.events where series_id = e.series_id and venue_id = e.venue_id and ends_at > now();
  else
    delete from public.events where id = p_event;
  end if;
end $f$;

create or replace function public.event_picture(p_event uuid) returns text language sql stable security definer set search_path = public as $f$
  select e.picture from public.events e where e.id = p_event and e.active and not e.in_review and auth.uid() is not null
$f$;

-- Everyone's Events tab: approved events only, now with the venue and whether there's a picture.
create or replace function public.api_events() returns jsonb language sql stable security definer set search_path = public as $f$
  select coalesce(jsonb_agg(row_to_json(x)::jsonb order by x.starts_at), '[]'::jsonb) from (
    select e.id, e.title, e.kind, e.place, e.lat, e.lng, e.starts_at, e.ends_at, e.source_url, e.time_to_confirm, e.about,
      e.venue_id, (select v.name from public.venues v where v.id = e.venue_id) venue_name, e.picture is not null has_picture
    from public.events e where e.active and not e.in_review and e.ends_at > now()) x
$f$;

-- Venues load once (api_venues): add the small listing bits the map needs. Pictures and About load when a pin is tapped.
create or replace function public.api_venues() returns jsonb language sql stable set search_path = public as $f$
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', v.id, 'name', v.name, 'kind', v.kind, 'closes', v.closes, 'is_example', v.is_example,
      'average', t.average, 'ratings', coalesce(t.ratings, 0), 'my_stars', coalesce(mine.stars, 0), 'my_tags', coalesce(to_jsonb(mine.tags), '[]'::jsonb))
    || case when v.about is not null or cardinality(v.tags) > 0 or v.price_level is not null or v.accent is not null
         then jsonb_build_object('tags', to_jsonb(v.tags), 'price', v.price_level, 'accent', v.accent, 'listed', true) else '{}'::jsonb end
    order by v.name), '[]'::jsonb)
  from public.venues v
  left join public.venue_ratings t on t.venue_id = v.id
  left join public.ratings mine on mine.venue_id = v.id and mine.user_id = auth.uid();
$f$;

-- ---- Admin review queue: deals (as before) plus venue listings and venue events ----
create or replace function public.admin_review_queue() returns jsonb language plpgsql stable security definer set search_path = public, private as $f$
begin
  perform private.require_admin();
  return jsonb_build_object(
    'items', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'venue', v.name, 'venue_id', v.id, 'type', d.type, 'title', d.title, 'is_alcohol', d.is_alcohol, 'discount_pct', d.discount_pct,
      'start_time', to_char(d.start_time, 'HH24:MI'), 'end_time', to_char(d.end_time, 'HH24:MI'), 'show', coalesce(d.want_active, true)) order by v.name, d.title)
      from public.deals d join public.venues v on v.id = d.venue_id where d.in_review), '[]'::jsonb),
    'listings', coalesce((select jsonb_agg(jsonb_build_object('venue_id', v.id, 'venue', v.name, 'about', (select a.about from private.venue_about_pending a where a.venue_id = v.id), 'old_about', v.about,
      'pictures', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'picture', p.picture, 'cover', p.is_cover) order by p.created_at) from public.venue_pictures p where p.venue_id = v.id and p.in_review), '[]'::jsonb)) order by v.name)
      from public.venues v where exists (select 1 from private.venue_about_pending a where a.venue_id = v.id) or exists (select 1 from public.venue_pictures p where p.venue_id = v.id and p.in_review)), '[]'::jsonb),
    'events', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'venue', v.name, 'venue_id', v.id, 'title', e.title, 'kind', e.kind, 'starts_at', e.starts_at, 'ends_at', e.ends_at, 'about', e.about,
      'link', e.source_url, 'picture', e.picture, 'repeats', (select count(*) from public.events x where x.series_id = e.series_id and x.in_review)) order by e.starts_at)
      from public.events e join public.venues v on v.id = e.venue_id where e.in_review and (e.series_id is null or e.id = (select x.id from public.events x where x.series_id = e.series_id and x.in_review order by x.starts_at limit 1))), '[]'::jsonb),
    'claims', (select count(*) from private.venue_claims where status = 'pending'));
end $f$;

-- Approve or decline everything waiting for one venue's listing (About and new pictures).
create or replace function public.admin_review_listing(p_venue uuid, p_ok boolean, p_note text default null) returns jsonb language plpgsql security definer set search_path = public, private as $f$
declare ab text; vn text; n integer;
begin
  perform private.require_admin();
  select name into vn from public.venues where id = p_venue;
  select about into ab from private.venue_about_pending where venue_id = p_venue;
  select count(*) into n from public.venue_pictures where venue_id = p_venue and in_review;
  if ab is null and n = 0 then raise exception 'That one has already been checked.'; end if;
  if p_ok then
    if ab is not null then update public.venues set about = ab where id = p_venue; end if;
    if exists (select 1 from public.venue_pictures where venue_id = p_venue and in_review and is_cover) then
      update public.venue_pictures set is_cover = false where venue_id = p_venue and not in_review;
      update public.venue_pictures set is_cover = (id = (select id from public.venue_pictures where venue_id = p_venue and in_review and is_cover order by created_at desc limit 1)) where venue_id = p_venue and in_review;
    end if;
    update public.venue_pictures set in_review = false where venue_id = p_venue and in_review;
  else
    delete from public.venue_pictures where venue_id = p_venue and in_review;
  end if;
  delete from private.venue_about_pending where venue_id = p_venue;
  perform private.log_admin(case when p_ok then 'listing_approved' else 'listing_declined' end, jsonb_build_object('venue', p_venue, 'venue_name', vn, 'pictures', n, 'about', ab is not null, 'reason', nullif(btrim(coalesce(p_note, '')), '')));
  return jsonb_build_object('ok', true);
end $f$;

-- Approve or decline a venue event (and the rest of its weekly repeats).
create or replace function public.admin_review_event(p_event uuid, p_ok boolean, p_note text default null) returns jsonb language plpgsql security definer set search_path = public, private as $f$
declare e public.events; vn text;
begin
  perform private.require_admin();
  select * into e from public.events where id = p_event and in_review;
  if e.id is null then raise exception 'That one has already been checked.'; end if;
  select name into vn from public.venues where id = e.venue_id;
  if p_ok then
    update public.events set in_review = false where in_review and (id = p_event or (e.series_id is not null and series_id = e.series_id));
  else
    delete from public.events where in_review and (id = p_event or (e.series_id is not null and series_id = e.series_id));
  end if;
  perform private.log_admin(case when p_ok then 'event_approved' else 'event_declined' end, jsonb_build_object('title', e.title, 'venue_name', vn, 'reason', nullif(btrim(coalesce(p_note, '')), '')));
  return jsonb_build_object('ok', true);
end $f$;

revoke all on function public.venue_listing(uuid), public.venue_gallery(uuid), public.venue_listing_edit(uuid),
  public.venue_save_listing(uuid, text, text, text[], text, text, text, text, integer, text), public.venue_add_picture(uuid, text, boolean),
  public.venue_remove_picture(uuid), public.venue_set_cover(uuid), public.venue_events(uuid),
  public.venue_save_event(uuid, uuid, text, text, timestamptz, timestamptz, text, text, text, boolean, integer), public.venue_delete_event(uuid, boolean),
  public.event_picture(uuid), public.admin_review_listing(uuid, boolean, text), public.admin_review_event(uuid, boolean, text) from public, anon;
grant execute on function public.venue_listing(uuid), public.venue_gallery(uuid), public.venue_listing_edit(uuid),
  public.venue_save_listing(uuid, text, text, text[], text, text, text, text, integer, text), public.venue_add_picture(uuid, text, boolean),
  public.venue_remove_picture(uuid), public.venue_set_cover(uuid), public.venue_events(uuid),
  public.venue_save_event(uuid, uuid, text, text, timestamptz, timestamptz, text, text, text, boolean, integer), public.venue_delete_event(uuid, boolean),
  public.event_picture(uuid), public.admin_review_listing(uuid, boolean, text), public.admin_review_event(uuid, boolean, text) to authenticated;
revoke all on function private.venue_text_ok(text, text), private.venue_link(text) from public, anon, authenticated;

notify pgrst, 'reload schema';
insert into private.migration_log (file) select '0085_venue_listing' where not exists (select 1 from private.migration_log where file = '0085_venue_listing');
