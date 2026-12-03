-- 0075: karaoke on the map. The phone app gives any venue whose kind says "karaoke" a microphone pin, and the
-- Map tab's Filters get a Karaoke button. This marks real Perth karaoke spots. Safe to run more than once.
-- Sources: perthisok.com/best-of-wa/perth-karaoke-bars (June 2026), theurbanlist.com/perth/a-list/best-karaoke-bars-perth,
-- strikebowling.com.au/karaoke, OpenStreetMap (positions; © OpenStreetMap contributors, ODbL).
-- Already in the map as "Karaoke" from OpenStreetMap: Ferrara Karaoke Bar, Koin Karaoke, VIP Lounge.

alter table public.venues add column if not exists osm_id text;
create unique index if not exists venues_osm_id_key on public.venues (osm_id);

-- Venues already on the map that have karaoke.
update public.venues set kind = 'Karaoke' where osm_id = 'node/6919986725';          -- Paradise Karaoke, Northbridge (OpenStreetMap)
update public.venues set kind = 'Pub (Karaoke)' where osm_id = 'node/738800690';     -- The Royal, 531 Wellington St, East Perth: karaoke room (perthisok)
update public.venues set kind = 'Pub (Karaoke)' where osm_id = 'node/339627647';     -- Cottesloe Beach Hotel: Fishbowl Karaoke booth at Tigerfish (perthisok)

-- Strike's karaoke rooms (strikebowling.com.au/karaoke), placed on the OpenStreetMap bowling alley.
insert into public.venues (osm_id, name, kind, lat, lng) values
  ('node/11399241096', 'Strike Karrinyup', 'Bowling & karaoke', -31.877175, 115.777226),
  ('node/13208288166', 'Strike Carousel', 'Bowling & karaoke', -32.020676, 115.937759),
  ('node/9837984916', 'Strike Fremantle', 'Bowling & karaoke', -32.05427, 115.749135)
on conflict (osm_id) do update set kind = excluded.kind;

-- Karaoke places not in OpenStreetMap, placed on their street address.
insert into public.venues (name, kind, lat, lng)
select x.name, 'Karaoke', x.lat, x.lng from (values
  ('Galaxy Lounge', -31.947717, 115.8587),     -- 65 Francis St, Northbridge (perthisok, urbanlist)
  ('H.O.E Perth', -31.946632, 115.861076)      -- 310 William St, Northbridge: rooftop karaoke (perthisok)
) as x (name, lat, lng)
where not exists (select 1 from public.venues v where lower(v.name) = lower(x.name));

insert into private.migration_log (file) values ('0075_karaoke_venues');
