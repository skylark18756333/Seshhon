-- 0094: events across Australia (Sarah, 2026-12-17: "100+ actual events in each city", "Must be real events",
-- "create a daily reoccuring workflow for events").
-- * A first hand-checked batch for Sydney, Melbourne, Brisbane, Canberra, Adelaide, Hobart and Darwin. Every row was
--   read off its source page on 2026-12-17 and keeps that page as its link. Times not on the page say "time to confirm".
-- * Daily feed: the "Refresh Australian events" GitHub workflow saves Ticketmaster's listings (once the TICKETMASTER_KEY
--   secret exists) to the events-feed branch; pg_cron loads them every day at 3 am Perth. Feed rows carry feed_id, so a
--   re-run updates them instead of adding copies, rows with no map spot are skipped (they would show in every city), and feed shows that vanish from the file (cancelled) are taken down.
-- * Daily tidy: events that ended more than 30 days ago are deleted (they already stopped showing when they ended).
-- Re-running this file changes nothing twice.

alter table public.events add column if not exists feed_id text;
create unique index if not exists events_feed_id_key on public.events (feed_id);

-- Hand-checked batch (idempotent by title + start). Local times are turned into the right offset per city.
insert into public.events (title, kind, place, lat, lng, starts_at, ends_at, source_url, time_to_confirm)
select v.title, v.kind, v.place, v.lat, v.lng, v.s::timestamp at time zone v.tz, v.e::timestamp at time zone v.tz, v.url, v.ttc from (values
('The Very Cranky Bear','Theatre','Playhouse, Sydney Opera House',-33.8568,151.2153,'2026-12-15 10:00','2026-12-23 16:00','Australia/Sydney','https://www.sydneyoperahouse.com/kids-families/very-cranky-bear',false),
('Christmas Carol Goes Wrong','Theatre','Concert Hall, Sydney Opera House',-33.8568,151.2153,'2026-12-17 19:30','2026-12-29 22:30','Australia/Sydney','https://www.sydneyoperahouse.com/theatre/christmas-carol-goes-wrong',true),
('Storytime Ballet: Cinderella','Ballet','Drama Theatre, Sydney Opera House',-33.8568,151.2153,'2026-12-17 10:00','2027-01-03 16:00','Australia/Sydney','https://www.sydneyoperahouse.com/the-australian-ballet/2026-season/storytime-ballet-cinderella',false),
('Lessons and Carols','Concert','St Philip''s Church, York St, Sydney',-33.865,151.2058,'2026-12-17 19:30','2026-12-18 22:30','Australia/Sydney','https://www.sydneyoperahouse.com/sydney-philharmonia-choirs/2026-season/lessons-carols',true),
('The Choir of Man','Theatre','Studio, Sydney Opera House',-33.8568,151.2153,'2026-12-17 19:30','2027-01-31 22:30','Australia/Sydney','https://www.sydneyoperahouse.com/musical-theatre-cabaret/choir-man',true),
('New Currents','Concert','Utzon Room, Sydney Opera House',-33.8568,151.2153,'2026-12-19 19:30','2026-12-19 22:30','Australia/Sydney','https://www.sydneyoperahouse.com/classical-music/new-currents',true),
('Great Opera Hits 2026','Theatre','Joan Sutherland Theatre, Sydney Opera House',-33.8568,151.2153,'2026-10-18 19:30','2026-12-28 22:30','Australia/Sydney','https://www.sydneyoperahouse.com/opera-australia/2026-season/great-opera-hits-2026',true),
('New Year''s Eve on the Forecourt','Holiday','Forecourt, Sydney Opera House',-33.8568,151.2153,'2026-12-31 19:30','2027-01-01 00:30','Australia/Sydney','https://www.sydneyoperahouse.com/experiences/new-years-eve-forecourt',true),
('NYE Under the Stars','Holiday','Western Broadwalk, Sydney Opera House',-33.8568,151.2153,'2026-12-31 19:30','2027-01-01 00:30','Australia/Sydney','https://www.sydneyoperahouse.com/experiences/nye-under-stars',true),
('ABC New Year''s Eve (18+)','Concert','Northern Broadwalk, Sydney Opera House',-33.8568,151.2153,'2026-12-31 19:30','2027-01-01 00:30','Australia/Sydney','https://www.sydneyoperahouse.com/contemporary-music/abc-new-years-eve-2026',true),
('New Year''s Eve Opera Gala 2026','Concert','Concert Hall, Sydney Opera House',-33.8568,151.2153,'2026-12-31 19:30','2026-12-31 22:30','Australia/Sydney','https://www.sydneyoperahouse.com/opera/new-years-eve-opera-gala-2026',true),
('La Bohème on New Year''s Eve','Theatre','Joan Sutherland Theatre, Sydney Opera House',-33.8568,151.2153,'2026-12-31 19:30','2026-12-31 22:30','Australia/Sydney','https://www.sydneyoperahouse.com/opera-australia/2027-season/boheme-nye',true),
('Studio ''27 New Year''s Eve Party','Club night','Yallamundi Rooms, Sydney Opera House',-33.8568,151.2153,'2026-12-31 19:30','2027-01-01 01:00','Australia/Sydney','https://www.sydneyoperahouse.com/experiences/studio-27-new-years-eve-party',true),
('Great Opera Hits 2027','Theatre','Joan Sutherland Theatre, Sydney Opera House',-33.8568,151.2153,'2027-01-01 19:30','2027-03-21 22:30','Australia/Sydney','https://www.sydneyoperahouse.com/opera-australia/2027-season/great-opera-hits-2027',true),
('All You Need Is Love','Concert','Concert Hall, Sydney Opera House',-33.8568,151.2153,'2027-01-01 19:30','2027-01-03 22:30','Australia/Sydney','https://www.sydneyoperahouse.com/contemporary-music/all-you-need-love-2027',true),
('Mrs. Doubtfire: The Musical','Theatre','Princess Theatre, Spring St, Melbourne',-37.8108,144.9732,'2026-11-25 19:30','2027-02-14 22:30','Australia/Melbourne','https://marrinergroup.com.au/shows/mrs-doubtfire-the-musical',true),
('The Nutcracker','Ballet','Regent Theatre, Collins St, Melbourne',-37.8156,144.9678,'2026-12-05 19:30','2026-12-24 22:30','Australia/Melbourne','https://marrinergroup.com.au/shows/the-nutcracker',true),
('Christmas Proms by The 60 Four','Concert','Comedy Theatre, Exhibition St, Melbourne',-37.8106,144.9708,'2026-12-19 19:30','2026-12-19 22:30','Australia/Melbourne','https://marrinergroup.com.au/shows/christmas-proms',true),
('Dinosaur World Live','Theatre','Comedy Theatre, Exhibition St, Melbourne',-37.8106,144.9708,'2026-12-31 10:00','2027-01-03 16:00','Australia/Melbourne','https://marrinergroup.com.au/shows/dinosaur-world-live',false),
('Comedy Extravaganza','Comedy','Club Voltaire, North Melbourne',-37.8005,144.9493,'2027-01-02 19:30','2027-01-03 22:30','Australia/Melbourne','https://whatson.melbourne.vic.gov.au/things-to-do/comedy-extravaganza',true),
('James and the Giant Peach','Theatre','Comedy Theatre, Exhibition St, Melbourne',-37.8106,144.9708,'2027-01-09 10:00','2027-01-17 16:00','Australia/Melbourne','https://marrinergroup.com.au/shows/james-and-the-giant-peach',false),
('Storytime Ballet: Cinderella','Ballet','Comedy Theatre, Exhibition St, Melbourne',-37.8106,144.9708,'2027-01-20 10:00','2027-01-23 16:00','Australia/Melbourne','https://marrinergroup.com.au/shows/storytime-ballet-cinderella',false),
('Cosentino: TRICKED','Other','Comedy Theatre, Exhibition St, Melbourne',-37.8106,144.9708,'2027-01-30 19:30','2027-01-31 22:30','Australia/Melbourne','https://marrinergroup.com.au/shows/cosentino-tricked',true),
('Parsifal','Theatre','Regent Theatre, Collins St, Melbourne',-37.8156,144.9678,'2027-02-03 19:30','2027-02-07 22:30','Australia/Melbourne','https://marrinergroup.com.au/shows/parsifal',true),
('The Roar Deal Podcast: A Chris Fagan Celebration','Other','Comedy Theatre, Exhibition St, Melbourne',-37.8106,144.9708,'2027-03-06 19:30','2027-03-06 22:30','Australia/Melbourne','https://marrinergroup.com.au/shows/the-roar-deal-podcast',true),
('Private Lives','Theatre','Princess Theatre, Spring St, Melbourne',-37.8108,144.9732,'2027-03-18 19:30','2027-04-18 22:30','Australia/Melbourne','https://marrinergroup.com.au/shows/private-lives',true),
('Luke McGregor: GOOOOOD','Comedy','Comedy Theatre, Exhibition St, Melbourne',-37.8106,144.9708,'2027-03-25 19:30','2027-04-04 22:30','Australia/Melbourne','https://marrinergroup.com.au/shows/luke-mcgregor',true),
('Tommy Little: Shafted','Comedy','Comedy Theatre, Exhibition St, Melbourne',-37.8106,144.9708,'2027-03-25 19:30','2027-04-08 22:30','Australia/Melbourne','https://marrinergroup.com.au/shows/tommy-little',true),
('Judith Lucy: Well Well Well, The Book Tour','Comedy','Comedy Theatre, Exhibition St, Melbourne',-37.8106,144.9708,'2027-03-27 19:30','2027-03-27 22:30','Australia/Melbourne','https://marrinergroup.com.au/shows/judith-lucy',true),
('The Katering Show: The 12 1/4-Year Anniversary Special','Comedy','Comedy Theatre, Exhibition St, Melbourne',-37.8106,144.9708,'2027-03-27 19:30','2027-04-10 22:30','Australia/Melbourne','https://marrinergroup.com.au/shows/kate-mccartney-kate-mclennan',true),
('The Enchanted Garden','Light show','Roma Street Parkland, Brisbane',-27.4627,153.0186,'2026-11-20 18:30','2026-12-19 21:15','Australia/Brisbane','https://enchantedgarden.com.au/',false),
('Queensland Ballet: The Nutcracker','Ballet','Glasshouse Theatre, QPAC, South Bank, Brisbane',-27.4747,153.0201,'2026-12-09 19:30','2026-12-19 22:30','Australia/Brisbane','https://www.qpac.com.au/whats-on/christmas-at-qpac',true),
('A Christmas Carol','Theatre','Playhouse, QPAC, South Bank, Brisbane',-27.4747,153.0201,'2026-12-12 19:30','2026-12-24 22:30','Australia/Brisbane','https://www.qpac.com.au/whats-on/christmas-at-qpac',true),
('Disney''s The Lion King','Theatre','QPAC, South Bank, Brisbane',-27.4747,153.0201,'2026-11-15 19:30','2027-03-07 22:30','Australia/Brisbane','https://www.qpac.com.au/whats-on/2026/the-lion-king/',true),
('Spirit of Christmas on Digital Stage','Holiday','Digital Stage, QPAC, South Bank, Brisbane',-27.4747,153.0201,'2026-12-24 10:00','2026-12-26 20:00','Australia/Brisbane','https://www.qpac.com.au/whats-on/2026/spirit-of-christmas-on-digital-stage/',false),
('Brisbane International','Sport','Queensland Tennis Centre, Tennyson',-27.5133,153.0021,'2027-01-03 10:00','2027-01-10 22:00','Australia/Brisbane','https://www.tennis.com.au/brisbane-international',false),
('Cirque Empire','Theatre','Glasshouse Theatre, QPAC, South Bank, Brisbane',-27.4747,153.0201,'2027-02-05 19:30','2027-02-14 22:30','Australia/Brisbane','https://www.qpac.com.au/whats-on/2027/cirque-empire/',true),
('An Evening with Martin Clunes','Other','Concert Hall, QPAC, South Bank, Brisbane',-27.4747,153.0201,'2027-03-11 19:30','2027-03-11 22:30','Australia/Brisbane','https://www.qpac.com.au/whats-on/2027/an-evening-with-martin-clunes/',true),
('Eireborne','Concert','Concert Hall, QPAC, South Bank, Brisbane',-27.4747,153.0201,'2027-03-23 19:30','2027-03-23 22:30','Australia/Brisbane','https://www.qpac.com.au/whats-on/2027/eireborne/',true),
('THRONE','Theatre','Studio Theatre, Theatre Royal, Hobart',-42.8806,147.3335,'2026-12-19 19:30','2026-12-19 22:30','Australia/Hobart','https://www.theatreroyal.com.au/shows/throne',true),
('The Wind in the Willows','Theatre','Royal Tasmanian Botanical Gardens, Hobart',-42.8645,147.3307,'2026-12-29 10:00','2027-01-17 16:00','Australia/Hobart','https://www.theatreroyal.com.au/shows/wind-willows-0',false),
('The Comedy of Errors','Theatre','Rosny Farm, Rosny Park',-42.8722,147.3598,'2027-01-08 19:30','2027-01-30 22:30','Australia/Hobart','https://www.theatreroyal.com.au/shows/comedy-errors-4',true),
('Whispering Sky: Infinite Space of Possibilities','Concert','Ian Potter Recital Hall, The Hedberg, Hobart',-42.8806,147.3335,'2027-01-09 19:30','2027-01-09 22:30','Australia/Hobart','https://www.theatreroyal.com.au/shows/whispering-sky-infinite-space-possibilities',true),
('An Evening with David Sedaris','Other','Theatre Royal, Campbell St, Hobart',-42.8806,147.3335,'2027-01-17 19:30','2027-01-17 22:30','Australia/Hobart','https://www.theatreroyal.com.au/shows/evening-david-sedaris-1',true),
('Mamma Mia!','Theatre','Theatre Royal, Campbell St, Hobart',-42.8806,147.3335,'2027-01-22 19:30','2027-01-30 22:30','Australia/Hobart','https://www.theatreroyal.com.au/shows/mamma-mia-0',true),
('Antipodean Odyssey: The Long Way Home','Concert','Theatre Royal, Campbell St, Hobart',-42.8806,147.3335,'2027-02-07 19:30','2027-02-08 22:30','Australia/Hobart','https://www.theatreroyal.com.au/shows/antipodean-odyssey-long-way-home',true),
('Mice and Men','Theatre','Theatre Royal, Campbell St, Hobart',-42.8806,147.3335,'2027-02-10 19:30','2027-02-10 22:30','Australia/Hobart','https://www.theatreroyal.com.au/shows/mice-and-men',true),
('Van Diemen''s Band and Bertrand Cuiller','Concert','Ian Potter Recital Hall, The Hedberg, Hobart',-42.8806,147.3335,'2027-02-11 19:30','2027-02-12 22:30','Australia/Hobart','https://www.theatreroyal.com.au/shows/van-diemens-band-and-bertrand-cuiller',true),
('I Hide in Bathrooms','Theatre','Studio Theatre, Theatre Royal, Hobart',-42.8806,147.3335,'2027-02-12 19:30','2027-02-13 22:30','Australia/Hobart','https://www.theatreroyal.com.au/shows/i-hide-bathrooms',true),
('Toni Childs','Concert','Theatre Royal, Campbell St, Hobart',-42.8806,147.3335,'2027-02-12 19:30','2027-02-12 22:30','Australia/Hobart','https://www.theatreroyal.com.au/shows/toni-childs-0',true),
('Vika and Linda: Where Do You Come From?','Concert','Theatre Royal, Campbell St, Hobart',-42.8806,147.3335,'2027-02-14 19:30','2027-02-14 22:30','Australia/Hobart','https://www.theatreroyal.com.au/shows/vika-linda-where-do-you-come',true),
('Darwin Waterfront Christmas Light Trail','Light show','Darwin Waterfront, Darwin',-12.4686,130.8459,'2026-11-28 18:30','2027-01-03 21:30','Australia/Darwin','https://www.waterfront.nt.gov.au/christmas-light-trail-program',false),
('Christmas Wonderland','Holiday','Palmerston Recreation Centre, Palmerston',-12.4797,130.9833,'2026-12-16 17:00','2026-12-23 21:00','Australia/Darwin','https://palmerston.nt.gov.au/events/christmas-wonderland-2026-whole-new-christmas-experience',false),
('Santa''s Village','Holiday','The Darwin Galleria, Darwin City',-12.4628,130.8418,'2026-12-18 09:00','2026-12-23 13:30','Australia/Darwin','https://www.darwin.nt.gov.au/explore/whats-on/santas-village-0',false),
('Darwin Social Chess Club','Other','Casuarina Library, 17 Bradshaw Tce, Casuarina',-12.3747,130.8822,'2026-12-20 16:15','2026-12-20 18:15','Australia/Darwin','https://www.darwin.nt.gov.au/explore/whats-on/darwin-social-chess-club',false),
('Geektacular 2027','Other','Casuarina Library, 17 Bradshaw Tce, Casuarina',-12.3747,130.8822,'2027-01-16 14:00','2027-01-16 18:00','Australia/Darwin','https://launchdarwin.com.au/geektacular-2027/',false),
('Christmas Test: Australia vs New Zealand','Sport','Adelaide Oval, North Adelaide',-34.9156,138.5961,'2026-12-17 10:30','2026-12-21 18:30','Australia/Adelaide','https://southaustralia.com/products/adelaide/event/nrma-insurance-christmas-test-vs-new-zealand',false),
('BBL: Adelaide Strikers v Sydney Thunder','Sport','Adelaide Oval, North Adelaide',-34.9156,138.5961,'2026-12-23 19:30','2026-12-23 22:30','Australia/Adelaide','https://southaustralia.com/products/adelaide/event/bbl16-adelaide-strikers-v-sydney-thunder-tickets',true),
('140th Bay Sheffield Carnival','Sport','Colley Reserve, Glenelg',-34.9806,138.5133,'2026-12-27 10:00','2026-12-28 18:00','Australia/Adelaide','https://southaustralia.com/products/adelaide/event/140th-bay-sheffield-carnival',false),
('BBL: Adelaide Strikers v Melbourne Stars','Sport','Adelaide Oval, North Adelaide',-34.9156,138.5961,'2026-12-31 19:30','2026-12-31 22:30','Australia/Adelaide','https://southaustralia.com/products/adelaide/event/bbl16-adelaide-strikers-v-melbourne-stars-tickets',true),
('Our Sound: Festival of Bass 2027','Festival','Elder Park, Adelaide',-34.9196,138.5986,'2027-01-02 13:30','2027-01-02 23:00','Australia/Adelaide','https://www.ticketfairy.com/event/oursound2027',false),
('Adelaide International','Sport','Memorial Drive Tennis Centre, Adelaide',-34.915,138.593,'2027-01-11 10:00','2027-01-16 22:00','Australia/Adelaide','https://southaustralia.com/products/adelaide/event/adelaide-international',false),
('Tour Down Under: City of Adelaide Tour Village','Festival','City of Adelaide Tour Village, Adelaide CBD',-34.9285,138.6007,'2027-01-16 10:00','2027-01-24 20:00','Australia/Adelaide','https://southaustralia.com/products/adelaide/event/santos-tour-down-under-city-of-adelaide-tour-village',false),
('Adelaide Fringe','Festival','Venues across Adelaide CBD',-34.9285,138.6007,'2027-02-19 12:00','2027-03-21 23:30','Australia/Adelaide','https://southaustralia.com/products/adelaide/event/adelaide-fringe',false),
('Adelaide Festival 2027','Festival','Venues across Adelaide CBD',-34.9285,138.6007,'2027-02-26 12:00','2027-03-14 23:00','Australia/Adelaide','https://southaustralia.com/products/adelaide/event/adelaide-festival-2027',false),
('WOMADelaide','Festival','Botanic Park, Adelaide',-34.9172,138.61,'2027-03-05 12:00','2027-03-08 23:00','Australia/Adelaide','https://southaustralia.com/products/adelaide/event/womadelaide',false),
('Dinosaur World Live','Theatre','Canberra Theatre Centre, Civic',-35.2797,149.131,'2027-01-08 19:30','2027-01-10 22:30','Australia/Sydney','https://canberratheatrecentre.com.au/show/dinosaur-world-live-2027/',true),
('Cirque Nouvelle','Theatre','Canberra Theatre Centre, Civic',-35.2797,149.131,'2027-01-12 19:30','2027-01-12 22:30','Australia/Sydney','https://canberratheatrecentre.com.au/show/cirque-nouvelle-2027/',true),
('The Bubble Spectacular','Theatre','Canberra Theatre Centre, Civic',-35.2797,149.131,'2027-01-13 19:30','2027-01-13 22:30','Australia/Sydney','https://canberratheatrecentre.com.au/show/the-bubble-spectacular-2027/',true),
('An Evening with David Sedaris','Other','Canberra Theatre Centre, Civic',-35.2797,149.131,'2027-01-14 19:30','2027-01-14 22:30','Australia/Sydney','https://canberratheatrecentre.com.au/show/an-evening-with-david-sedaris-2027/',true),
('Abracadabra','Theatre','Canberra Theatre Centre, Civic',-35.2797,149.131,'2027-01-15 19:30','2027-01-15 22:30','Australia/Sydney','https://canberratheatrecentre.com.au/show/abracadabra-2027/',true),
('You Am I: Strung Up','Concert','Canberra Theatre Centre, Civic',-35.2797,149.131,'2027-01-15 19:30','2027-01-15 22:30','Australia/Sydney','https://canberratheatrecentre.com.au/show/you-am-i-2027/',true),
('Hook''s Neverland','Theatre','Canberra Theatre Centre, Civic',-35.2797,149.131,'2027-01-21 19:30','2027-01-30 22:30','Australia/Sydney','https://canberratheatrecentre.com.au/show/hooks-neverland-2027/',true),
('The Almighty Sometimes','Theatre','Canberra Theatre Centre, Civic',-35.2797,149.131,'2027-01-29 19:30','2027-02-06 22:30','Australia/Sydney','https://canberratheatrecentre.com.au/show/the-almighty-sometimes-2027/',true),
('Judith Lucy: Well Well Well, In Conversation','Comedy','Canberra Theatre Centre, Civic',-35.2797,149.131,'2027-01-30 19:30','2027-01-30 22:30','Australia/Sydney','https://canberratheatrecentre.com.au/show/judith-lucy-2027/',true),
('Randy Feltface: Gimmick','Comedy','Canberra Theatre Centre, Civic',-35.2797,149.131,'2027-02-05 19:30','2027-02-05 22:30','Australia/Sydney','https://canberratheatrecentre.com.au/show/randy-feltface-gimmick-2027/',true),
('The Neil Diamond Story: Beautiful Noise Tour 2027','Concert','Canberra Theatre Centre, Civic',-35.2797,149.131,'2027-02-06 19:30','2027-02-06 22:30','Australia/Sydney','https://canberratheatrecentre.com.au/show/the-neil-diamond-story-2027/',true),
('Black Is the Color of My Voice','Theatre','Canberra Theatre Centre, Civic',-35.2797,149.131,'2027-02-09 19:30','2027-02-13 22:30','Australia/Sydney','https://canberratheatrecentre.com.au/show/black-is-the-color-of-my-voice-2027/',true),
('Cosentino: TRICKED, An Evening of Wonder','Other','Canberra Theatre Centre, Civic',-35.2797,149.131,'2027-02-13 19:30','2027-02-13 22:30','Australia/Sydney','https://canberratheatrecentre.com.au/show/cosentino-tricked-an-evening-of-wonder-2027/',true),
('Coping With Winter by David Williamson','Theatre','Canberra Theatre Centre, Civic',-35.2797,149.131,'2027-02-15 19:30','2027-02-15 22:30','Australia/Sydney','https://canberratheatrecentre.com.au/show/coping-with-winter-2027/',true),
('Dracula: Ballet at its Darkest','Ballet','Canberra Theatre Centre, Civic',-35.2797,149.131,'2027-02-17 19:30','2027-02-21 22:30','Australia/Sydney','https://canberratheatrecentre.com.au/show/dracula-2027/',true),
('The Guilty Feminist Live','Comedy','Canberra Theatre Centre, Civic',-35.2797,149.131,'2027-02-18 19:30','2027-02-18 22:30','Australia/Sydney','https://canberratheatrecentre.com.au/show/the-guilty-feminist-live-2027/',true),
('Ian Moss and Troy Cassar-Daley: Together Alone','Concert','Canberra Theatre Centre, Civic',-35.2797,149.131,'2027-02-19 19:30','2027-02-19 22:30','Australia/Sydney','https://canberratheatrecentre.com.au/show/ian-moss-and-troy-cassar-daley-27/',true),
('Choirboys: Great Australian Rock N Roll Stories','Concert','Canberra Theatre Centre, Civic',-35.2797,149.131,'2027-02-20 19:30','2027-02-20 22:30','Australia/Sydney','https://canberratheatrecentre.com.au/show/choirboys-2027/',true),
('Dan Sultan: Little Miracles','Concert','Canberra Theatre Centre, Civic',-35.2797,149.131,'2027-02-25 19:30','2027-02-25 22:30','Australia/Sydney','https://canberratheatrecentre.com.au/show/dan-sultan-2027/',true),
('Anh Do: The Happiest Refugee Live!','Other','Canberra Theatre Centre, Civic',-35.2797,149.131,'2027-02-25 19:30','2027-02-25 22:30','Australia/Sydney','https://canberratheatrecentre.com.au/show/anh-do-2027/',true),
('Sixpence None The Richer','Concert','Canberra Theatre Centre, Civic',-35.2797,149.131,'2027-03-02 19:30','2027-03-02 22:30','Australia/Sydney','https://canberratheatrecentre.com.au/show/sixpence-none-the-richer-2027/',true),
('ALOK: Eat Pray Leave','Comedy','Canberra Theatre Centre, Civic',-35.2797,149.131,'2027-03-03 19:30','2027-03-03 22:30','Australia/Sydney','https://canberratheatrecentre.com.au/show/alok-2027/',true),
('Truthmachine','Theatre','Canberra Theatre Centre, Civic',-35.2797,149.131,'2027-03-03 19:30','2027-03-07 22:30','Australia/Sydney','https://canberratheatrecentre.com.au/show/truthmachine-2027/',true),
('Jameela Jamil: A Low Desire to Please','Comedy','Canberra Theatre Centre, Civic',-35.2797,149.131,'2027-03-04 19:30','2027-03-04 22:30','Australia/Sydney','https://canberratheatrecentre.com.au/show/jameela-jamil-2027/',true),
('Jimmy Barnes: Behind The Songs','Concert','Canberra Theatre Centre, Civic',-35.2797,149.131,'2027-03-05 19:30','2027-03-05 22:30','Australia/Sydney','https://canberratheatrecentre.com.au/show/jimmy-barnes-2027/',true),
('Lucy Darling: Cheers','Comedy','Canberra Theatre Centre, Civic',-35.2797,149.131,'2027-03-06 19:30','2027-03-06 22:30','Australia/Sydney','https://canberratheatrecentre.com.au/show/lucy-darling-2027/',true),
('Smokie: Greatest Hits Tour','Concert','Canberra Theatre Centre, Civic',-35.2797,149.131,'2027-03-07 19:30','2027-03-07 22:30','Australia/Sydney','https://canberratheatrecentre.com.au/show/smokie-2027/',true),
('Class Clowns','Comedy','Canberra Theatre Centre, Civic',-35.2797,149.131,'2027-03-10 19:30','2027-03-10 22:30','Australia/Sydney','https://canberratheatrecentre.com.au/show/class-clowns-2027/',true),
('A (Modern) Australian Story','Theatre','Canberra Theatre Centre, Civic',-35.2797,149.131,'2027-03-10 19:30','2027-03-11 22:30','Australia/Sydney','https://canberratheatrecentre.com.au/show/a-modern-australian-story-2027/',true),
('Lewis Garnham: Can They Just Be Moments?','Comedy','Canberra Theatre Centre, Civic',-35.2797,149.131,'2027-03-11 19:30','2027-03-12 22:30','Australia/Sydney','https://canberratheatrecentre.com.au/show/lewis-garnham-2027/',true),
('Tonight''s Guest: Rove McManus','Comedy','Canberra Theatre Centre, Civic',-35.2797,149.131,'2027-03-12 19:30','2027-03-13 22:30','Australia/Sydney','https://canberratheatrecentre.com.au/show/rove-mcmanus-2027/',true),
('Festival Club','Comedy','Canberra Theatre Centre, Civic',-35.2797,149.131,'2027-03-12 19:30','2027-03-13 22:30','Australia/Sydney','https://canberratheatrecentre.com.au/show/festival-club-2027/',true),
('Lizzy Hoo: Hoo Does That','Comedy','Canberra Theatre Centre, Civic',-35.2797,149.131,'2027-03-13 19:30','2027-03-13 22:30','Australia/Sydney','https://canberratheatrecentre.com.au/show/lizzy-hoo-2027/',true),
('An Evening with Martin Clunes','Other','Canberra Theatre Centre, Civic',-35.2797,149.131,'2027-03-14 19:30','2027-03-14 22:30','Australia/Sydney','https://canberratheatrecentre.com.au/show/martin-clunes-2027/',true),
('Bread Revue: Crumbs, The Greatest Hits','Comedy','Canberra Theatre Centre, Civic',-35.2797,149.131,'2027-03-14 19:30','2027-03-14 22:30','Australia/Sydney','https://canberratheatrecentre.com.au/show/bread-revue-2027/',true),
('Canberra Comedy Festival Gala 2027','Comedy','Canberra Theatre Centre, Civic',-35.2797,149.131,'2027-03-16 19:30','2027-03-16 22:30','Australia/Sydney','https://canberratheatrecentre.com.au/show/canberra-comedy-festival-gala-2027/',true),
('Celtic Thunder','Concert','Canberra Theatre Centre, Civic',-35.2797,149.131,'2027-03-17 19:30','2027-03-17 22:30','Australia/Sydney','https://canberratheatrecentre.com.au/show/celtic-thunder-2027/',true),
('MC Hammersmith: LIVE','Comedy','Canberra Theatre Centre, Civic',-35.2797,149.131,'2027-03-18 19:30','2027-03-20 22:30','Australia/Sydney','https://canberratheatrecentre.com.au/show/mc-hammersmith-2027/',true),
('The Grats: Sammy J, Andrew Hanson, Gatesy, Rusty Berther and Tom Gleeson','Comedy','Canberra Theatre Centre, Civic',-35.2797,149.131,'2027-03-19 19:30','2027-03-20 22:30','Australia/Sydney','https://canberratheatrecentre.com.au/show/the-grats-2027/',true),
('Rhys Nicholson: Here We All Are','Comedy','Canberra Theatre Centre, Civic',-35.2797,149.131,'2027-03-19 19:30','2027-03-19 22:30','Australia/Sydney','https://canberratheatrecentre.com.au/show/rhys-nicholson-2027/',true),
('Arj Barker: The Eleventh Hour','Comedy','Canberra Theatre Centre, Civic',-35.2797,149.131,'2027-03-20 19:30','2027-03-20 22:30','Australia/Sydney','https://canberratheatrecentre.com.au/show/arj-barker-2027/',true),
('Aunty Donna Presents: Most Upsetting Guessing Game','Comedy','Canberra Theatre Centre, Civic',-35.2797,149.131,'2027-03-20 19:30','2027-03-20 22:30','Australia/Sydney','https://canberratheatrecentre.com.au/show/aunty-donna-2027/',true)
) v(title, kind, place, lat, lng, s, e, tz, url, ttc)
where not exists (select 1 from public.events x where x.title = v.title and x.starts_at = v.s::timestamp at time zone v.tz);

-- Feed step 1: ask GitHub for the newest file (pg_net answers in the background).
create or replace function private.import_events_fetch() returns text language plpgsql security definer set search_path = public, private as $f$
begin
  perform net.http_get(url := 'https://raw.githubusercontent.com/skylark18756333/Seshhon/events-feed/supabase/events/au.json', timeout_milliseconds := 120000);
  return 'Fetching. Wait a minute, then run: select private.import_events_finish();';
end $f$;

-- Feed step 2: load the newest answer from the last 6 hours, then tidy. Returns how many rows it loaded and removed.
create or replace function private.import_events_finish() returns jsonb language plpgsql security definer set search_path = public, private, net as $f$
declare j jsonb; n integer := 0; gone integer := 0; old integer := 0;
begin
  select x.content::jsonb into j from net._http_response x
    where x.created > now() - interval '6 hours' and x.status_code = 200 and left(x.content, 16) = '{"cruzy_events":'
    order by x.id desc limit 1;
  if j is not null and jsonb_array_length(j->'rows') > 0 then
    with r as (
      select x.*, ((x.day || ' ' || coalesce(x.time, '19:30'))::timestamp at time zone coalesce(x.tz, 'Australia/Perth')) s
      from jsonb_to_recordset(j->'rows') x(id text, title text, kind text, place text, venue text, lat double precision, lng double precision,
        day text, time text, end_day text, end_time text, tz text, hours integer, url text)
      where x.id is not null and x.lat is not null and x.lng is not null and x.url like 'https://%' and char_length(x.title) between 3 and 120 and x.day ~ '^\d{4}-\d{2}-\d{2}$'
    ), rows as (
      select r.*, greatest(coalesce(case when r.end_day ~ '^\d{4}-\d{2}-\d{2}$' then (r.end_day || ' ' || coalesce(r.end_time, '23:00'))::timestamp at time zone coalesce(r.tz, 'Australia/Perth') end, r.s),
          r.s + make_interval(hours => coalesce(r.hours, 3))) e,
        (select v.id from public.venues v where r.lat is not null and r.venue <> '' and lower(v.name) = lower(r.venue)
           and abs(v.lat - r.lat) < 0.003 and abs(v.lng - r.lng) < 0.003 limit 1) venue_id
      from r
    ), up as (
      insert into public.events (feed_id, title, kind, place, lat, lng, starts_at, ends_at, source_url, time_to_confirm, venue_id)
      select id, title, case when kind in ('Concert','Festival','Gig','Comedy','Theatre','Ballet','Sport','Art') then kind else 'Other' end,
        left(coalesce(nullif(place, ''), 'Australia'), 120), lat, lng, s, e, url, time is null, venue_id from rows
      on conflict (feed_id) do update set title = excluded.title, kind = excluded.kind, place = excluded.place, lat = excluded.lat, lng = excluded.lng,
        starts_at = excluded.starts_at, ends_at = excluded.ends_at, source_url = excluded.source_url, time_to_confirm = excluded.time_to_confirm,
        venue_id = coalesce(public.events.venue_id, excluded.venue_id)
      returning 1
    ) select count(*) into n from up;
    -- Feed shows no longer listed (cancelled or sold off) come down, but only future ones.
    delete from public.events e where e.feed_id like 'tm:%' and e.starts_at > now()
      and not exists (select 1 from jsonb_array_elements(j->'rows') x where x->>'id' = e.feed_id);
    get diagnostics gone = row_count;
  end if;
  old := private.events_tidy();
  return jsonb_build_object('loaded', n, 'taken_down', gone, 'old_deleted', old);
end $f$;

-- Old listings: gone from the app the moment they end; deleted from the table 30 days later.
create or replace function private.events_tidy() returns integer language plpgsql security definer set search_path = public, private as $f$
declare n integer;
begin
  -- Events a venue paid to boost are kept, so the boost and its invoice stay on record.
  delete from public.events e where e.ends_at < now() - interval '30 days' and not exists (select 1 from private.boosts b where b.event_id = e.id);
  get diagnostics n = row_count;
  return n;
end $f$;
revoke all on function private.import_events_fetch(), private.import_events_finish(), private.events_tidy() from public, anon, authenticated;

-- Every day: fetch at 3:00 am Perth (19:00 UTC), load and tidy at 3:10 am.
do $d$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('cruzy-events-fetch', '0 19 * * *', 'select private.import_events_fetch()');
    perform cron.schedule('cruzy-events-load', '10 19 * * *', 'select private.import_events_finish()');
  end if;
end $d$;

notify pgrst, 'reload schema';
insert into private.migration_log (file) select '0094_events_australia_daily' where not exists (select 1 from private.migration_log where file = '0094_events_australia_daily');
