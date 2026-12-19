// "What's new": after an update reaches this phone (over the air or a new APK), a card lists what changed since the
// person last looked. It is shown once per new note, then again any time from You > How Cruzy works > What's new.
//
// HOW TO ADD A NOTE: when a change people will notice is merged, put a new entry at the TOP of NOTES with a new id
// (the date, plus -2, -3 for more on the same day). Keep it short and friendly: a title and one to four points.
// Small fixes don't need a note. Phones that already saw older notes only get the new ones.
// A brand new account doesn't get the card (it has the welcome tour instead); it starts from the latest note.
import AsyncStorage from '@react-native-async-storage/async-storage';
import React, { useEffect, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { pauseTips } from './tips';
import { C, F, fade, themed } from './theme';

export type Note = { id: string; date: string; title: string; points: string[]; staff?: boolean };   // staff: only shown to Cruzy staff accounts

export const NOTES: Note[] = [
  {
    id: '2026-12-19-crew-catch-ups', date: '19 Dec', title: 'Crew catch-ups use the crew chat',
    points: ['Start or link a catch-up in a crew chat and that crew chat becomes its chat.', 'The chat stays on your phones after the catch-up ends.']
  },
  {
    id: '2026-12-17-crew-chats', date: '17 Dec', title: 'Crew group chats',
    points: ['Every crew now has its own group chat in Messages, locked like your friend chats.', 'Tap Catch-up in a crew chat to start, plan or link a catch-up. It shows in the chat as a card.']
  },
  {
    id: '2026-12-18-cruzy-icons', date: '18 Dec', title: 'No more emoji',
    points: ['Cruzy now uses its own icons, lit with the red, amber and green lights, instead of the phone\'s emoji.', 'Catch-ups and private events get a colour or photo now, not an emoji.']
  },
  {
    id: '2026-12-18-calendar-hide', date: '18 Dec', title: 'Tidier calendar and map',
    points: ['Tap a phone calendar item in Your plans to hide it from Cruzy, or hide all its repeats. Your phone calendar isn\'t changed.', 'Once your calendar is connected, its settings live under the calendar cog.', 'Your photo pin now sits on top of venue pins on the map.', 'Tap a catch-up in Notifications to see it.']
  },
  {
    id: '2026-12-18-live-tile', date: '18 Dec', title: 'Home stays put',
    points: ['During a catch-up, Home keeps your card and switch. Your catch-up sits as a tile above Start; tap it to open.']
  },
  {
    id: '2026-12-18-profile-tidy', date: '18 Dec',
    title: 'Tidier profiles',
    points: ['Your bio sits right under your name.', 'Profiles show your level, not your XP.', 'Earned badges come first; locked ones are dimmed with a small progress bar.']
  },
  {
    id: '2026-12-18-holo-badges', date: '18 Dec', title: 'New hologram badges',
    points: ['Every badge has new artwork, glowing like a hologram on frosted glass.', 'Show up to 5 badges and set their order in You > Your page.', 'Tap your photo on Home to open your profile.', 'New friends row on Home: tap green, amber or the rest of your friends to see just them.']
  },
  {
    id: '2026-12-18-cover-card', date: '18 Dec', title: 'Your status card, your way',
    points: ['Your cover photo, your photo and your best 3 badges now sit behind the switch on Home.', 'The switch is see-through, so your cover shows behind it.', 'Prefer words with the lights? Turn on Colourblind help in You > Look.']
  },
  {
    id: '2026-12-18-lights', date: '18 Dec', title: 'Status lights like a traffic light',
    points: ['Only your colour is lit and glowing. The other two sit dark until you pick them.', 'Changing your status is quicker: the lights switch the moment you tap or slide.']
  },
  {
    id: '2026-12-17-brand-look', date: '17 Dec', title: 'Everything in the Cruzy look',
    points: ['No more pink: catch-up cards, tiles, chats and events now use the Cruzy navy and plum with your status colour.', 'Your other catch-ups show their own names, and "Get the crew out" shows which mates are keen.']
  },
  {
    id: '2026-12-17-place-mode', date: '17 Dec', title: 'One place, a crawl, or a vote',
    points: ['When you plan a catch-up, pick One place, A crawl or Friends vote.', 'The catch-up page then only shows what you picked.']
  },
  {
    id: '2026-12-17-many-catch-ups', date: '17 Dec', title: 'More than one catch-up a night',
    points: ['Coffee in the arvo, dinner, then out later: you can now have more than one catch-up going at once.', 'Switch between them on Home, and each one has its own chat in Chats.']
  },
  {
    id: '2026-12-17-home-green', date: '17 Dec', title: 'Home shows who\'s green',
    points: ['The friends row on Home now shows only friends who are green right now, besties first.', 'All your friends are still on the Friends page.']
  },
  {
    id: '2026-12-17-login-first', date: '17 Dec', title: 'Log in comes first',
    points: ['The app now opens on Log in, with the big Cruzy logo, like cruzy.au.', 'Create an account and Are you a venue? are just under it.']
  },
  {
    id: '2026-12-17-catch-up-in-chats', date: '17 Dec', title: 'Catch-up chat in Messages',
    points: ["Your live catch-up's chat now sits in Messages like any other chat, with the newest message and a light when there's something new."]
  },
  {
    id: '2026-12-17-private-event-fix', date: '17 Dec', title: 'Private events work properly',
    points: ['Making a private event no longer gets stuck: the time starts after now, and it tells you what is missing.', 'Give your event a photo, a colour and an emoji.', 'Post updates to your event, like "running late", and everyone invited gets a notification.']
  },
  {
    id: '2026-12-17-connect-calendar', date: '17 Dec', title: 'Connect your calendar',
    points: [
      'Open Your plans and tap Connect to see your Google, Samsung or Outlook events in grey next to your plans.',
      "Cruzy only reads them, on your phone. Nothing is sent or saved, and you can turn it off any time.",
      'Tap Calendars to pick which ones show, so you can leave out a work calendar.'
    ]
  },
  {
    id: '2026-12-17-quiet-green', date: '17 Dec', title: 'Go green quietly',
    points: ['You > Going green: switch off "Tell friends when I go green" and nobody gets a ping when you go green.', 'Friends still see you as green on their Home.']
  },
  {
    id: '2026-12-17-event-photos', date: '17 Dec', title: 'Events have photos',
    points: ['Every event now shows a photo that fits it, like dinosaurs for a museum show or lanterns for a Lunar New Year market.', "Venues' own event photos show the same way.", "The little map on an event shows the event's own icon."]
  },
  {
    id: '2026-12-17-plan-search', date: '17 Dec', title: 'Find any place for your catch-up',
    points: ['On a catch-up\'s page, search places by name, suburb or type, not just what\'s close on the map.']
  },
  {
    id: '2026-12-17-plan-steps-2', date: '17 Dec', title: 'Planning a catch-up, step by step',
    points: ['Planning now asks one thing at a time: What, When, Where, then Who.', 'Tap a big tile for the kind of catch-up. A name, an event, a birthday, a note or a colour are plainly labelled and optional.']
  },
  {
    id: '2026-12-17-admin-portal', date: '17 Dec', title: 'Admin on your phone', staff: true,
    points: [
      'Tap Admin at the top of the app to open the Admin portal: Dashboard, Reports, Review queue, Announce, Venues, Events, People, Settings and the rest, the same as on the website.',
      'Tap App at the top to switch back. Only Cruzy staff accounts see the switch.'
    ]
  },
  {
    id: '2026-12-17-map-filters', date: '17 Dec', title: 'More places and better filters',
    points: [
      'Pick more than one type in the map filters, and only those show. Each type has its own icon.',
      'New: Activities like climbing, ice skating, go-karts and trampolines, plus Gyms & yoga (shown only when you pick it).',
      'Train/bus opens the route in Google Maps again.'
    ]
  },
  {
    id: '2026-12-17-launch-app', date: '17 Dec', title: 'The new Cruzy app',
    points: [
      'New home screen icon with the green, amber and red lights, and the name under it is now Cruzy.',
      'The map is steadier: old pins and circles no longer get left behind when you move around.'
    ]
  },
  {
    id: '2026-12-16-verify-button', date: '16 Dec', title: 'One-tap login emails',
    points: ['Login and confirm-email emails have a new look and a button: tap it on any phone or computer and Cruzy carries on by itself. The code still works too.']
  },
  {
    id: '2026-12-16-name', date: '16 Dec', title: 'Change your name',
    points: ['You > Your name: change the name friends see on your page and in chats.', 'Changing your username now updates your name too, if they were the same.']
  },
  {
    id: '2026-12-15-dock-lights', date: '15 Dec', title: 'Sleeker status lights',
    points: ['Tap the lights in the bottom bar: red, amber and green now glow flat and neon to match the rest of Cruzy.']
  },
  {
    id: '2026-12-15-drag-circle', date: '15 Dec', title: 'Drag the circle to change distance',
    points: ['On the Map, hold the knob on the edge of the circle and drag it out or in to make the distance bigger or smaller.']
  },
  {
    id: '2026-12-15-holidays', date: '15 Dec', title: 'Holidays on your calendar',
    points: [
      'Your plans calendar now shows public holidays for your state, worked out from your phone. Pick another state or All of Australia under the settings cog.',
      "Special days are there too: Mother's and Father's Day, International Women's Day, and religious and cultural days like Easter, Eid, Diwali, Lunar New Year and Hanukkah.",
      'Each month lists its holidays under the calendar. Tap one to jump to that day and plan something.'
    ]
  },
  {
    id: '2026-12-15-levels-badges', date: '15 Dec', title: 'Levels, rewards and new badges',
    points: [
      'Tap your level on your page to see every level and what it unlocks: new themes, animated frames, chat bubble colours, a reaction pack and more.',
      'Eight new badges, and Regular, Ringleader, Planner and Social now go bronze, silver and gold. Every badge adds XP.',
      'One of the first 1,000 on Cruzy? You have a numbered Founder badge.'
    ]
  },
  {
    id: '2026-12-15-home-icons', date: '15 Dec', title: 'Fresh look for "What\'s the move?"',
    points: [
      'New Cruzy icons on Home, no more emojis.',
      'Each option glows with one of the red, amber or green lights, and Start a catch-up is bright green.',
      'The This week and Chats boxes are gone from Home, so it\'s tidier. Your calendar and chats are still a tap away.'
    ]
  },
  {
    id: '2026-12-15-cruzy-mini-maps', date: '15 Dec', title: 'Cruzy maps on event and venue pages',
    points: [
      'The little map on event and venue pages now has the Cruzy look and pin, in your status colour.',
      'Walk opens Google Maps straight away, with no extra blank tab.'
    ]
  },
  {
    id: '2026-12-14-map-all-venues', date: '14 Dec', title: 'Every venue on the map',
    points: [
      'The Map now shows every venue in your circle. Venues close together share one pin with a number: tap it to zoom in.',
      'Pins keep your status colour when you search or filter.',
      'Search finds suburbs too, even if you spell them a bit wrong: try "Wanneroo" and tap Go.'
    ]
  },
  {
    id: '2026-12-14-chats-look', date: '14 Dec', title: 'Chats got a glow-up',
    points: [
      'Chats now sits right next to your lights on the bottom bar.',
      'Messages and Notifications have a new look that glows in your status colour.',
      'The typing lights are smooth now, and look the same in friend chats and catch-up chats.'
    ]
  },
  {
    id: '2026-12-13-dock-colour', date: '13 Dec', title: 'Your colour, all the way down',
    points: [
      'The icons on the bottom bar now glow in your status colour too: green, amber or red.',
      'Pop-up messages now sit above the bottom bar, so you can read them.'
    ]
  },
  {
    id: '2026-12-14-account-off', date: '14 Dec', title: 'Take a break or leave',
    points: [
      'You > Your account now has Deactivate: you\'re hidden from everyone and logged out, and logging in brings you straight back.',
      'Delete my account now waits 24 hours before removing everything for good, so you can log in to change your mind.'
    ]
  },
  {
    id: '2026-12-15-missing-venue', date: '15 Dec', title: 'Missing a place?',
    points: ['If a Map search can\'t find a venue, tap "Tell us" and we\'ll add it.', 'New venues now arrive by themselves every month.']
  },
  {
    id: '2026-12-14-all-australia', date: '14 Dec', title: 'Cruzy, all over Australia',
    points: [
      'The Map now has venues right across Australia, from Hobart to Darwin, and loads the ones around wherever you look.',
      'Search any suburb or town, like "Bondi, NSW" or "Fitzroy, VIC", to jump there.',
      'Opening hours now use each venue\'s own local time.'
    ]
  },
  {
    id: '2026-12-13-logo', date: '13 Dec', title: 'A bolder Cruzy logo',
    points: [
      'Cruzy has a new, cleaner logo: bold capitals over a glowing red, amber and green strip.',
      'Tap a colour on the strip to change your status. Your colour stays lit.'
    ]
  },
  {
    id: '2026-12-13-venue-extras', date: '13 Dec', title: 'Featured events and venue offers',
    points: [
      'A tick next to a venue\'s name means it\'s run by the venue itself.',
      'Venues can show food and entry offers on their pop-up and venue page. Never drink offers.',
      'Some events are marked Featured. Venues pay for that spot, so it\'s always labelled.'
    ]
  },
  {
    id: '2026-12-13-venues', date: '13 Dec', title: 'Venues tell their own story',
    points: [
      'Tap a venue on the map to see its own photo, a few words from the venue, tags like Live music or Beer garden, and quick Book, Call and Website buttons.',
      'Venue pages show more photos and what\'s on there this week.',
      'Trivia, karaoke, DJ and gig nights posted by venues now show on the Events tab.'
    ]
  },
  {
    id: '2026-12-07-switch-2', date: '7 Dec', title: 'A smoother switch',
    points: [
      'The Home switch is now quick and smooth: it moves the moment you touch it and lands where you leave it.',
      'A single glowing light slides between three small colour lights, blending its colour as it goes.'
    ]
  },
  {
    id: '2026-12-07-logo', date: '7 Dec', title: 'A new look for Cruzy',
    points: [
      'A new Cruzy logo, with the red, amber and green lights sitting above the letters.',
      'The Home switch now has three colour circles. As you flick between them, the switch fades through the colours, and the one you land on lights up and glows.',
      'The colour lights in the bottom bar are now plain glowing lights, with no words.'
    ]
  },
  {
    id: '2026-12-07-theatre', date: '7 Dec', title: 'Theatre and ballet in Events',
    points: [
      "Shows from His Majesty's Theatre, Crown Theatre and Perth's smaller theatre companies are now in Events.",
      'New Theatre and Ballet filters, starting with The Nutcracker and the Christmas pantos.'
    ]
  },
  {
    id: '2026-12-02-3', date: '2 Dec', title: 'Karaoke, cinemas and games on the map',
    points: [
      'Karaoke spots now have a microphone pin on the Map, and cinemas have a film pin and games venues a dice pin.',
      'Open Filters and tap Karaoke to see only places where you can sing, from Northbridge rooms to Strike in Karrinyup, Carousel and Fremantle.',
      'Or tap Cinemas for a movie catch-up, or Games for escape rooms, bowling, axe throwing, darts, pool and lawn bowls.'
    ]
  },
  {
    id: '2026-12-02-catch-up', date: '2 Dec', title: 'Seshes are now catch-ups',
    points: [
      'Cruzy is for every kind of hangout, not just nights out, so a sesh is now called a catch-up.',
      'Start a catch-up, chat in the Catch-up chat and plan stops on the Catch-up map. Everything works the same.'
    ]
  },
  {
    id: '2026-12-02-privacy', date: '2 Dec', title: 'What Cruzy never keeps',
    points: [
      'We never keep your location, your full date of birth, or selfies and ID photos from the age check.',
      "Friend messages are scrambled so even we can't read them, and catch-up chats are wiped when the catch-up ends.",
      'The Privacy Policy is updated. Find it in You.'
    ]
  },
  {
    id: '2026-12-02-2', date: '2 Dec', title: 'Continue with Google',
    points: [
      'New friends can sign up with their Google account: one tap, then pick a name and username.',
      'Already signed up with Google? Tap Continue with Google on the log in screen.'
    ]
  },
  {
    id: '2026-12-02', date: '2 Dec', title: 'Private events',
    points: [
      'Having a party or a birthday? Go to Events and tap Private event.',
      'Invite all your friends in one tap, or pick friends and crews. Only the people you invite can see it, up to 150 people.',
      'A private catch-up is now 10 people max, you included. Make it live to all friends for no limit.',
      'Guests can say Going, Maybe or Can\'t make it, and everyone invited sees who is coming.'
    ]
  },
  {
    id: '2026-12-01-5', date: '1 Dec', title: 'Tell us what you think',
    points: [
      'Got an idea, or did something break? Go to You, Send feedback. The Cruzy team reads every one.'
    ]
  },
  {
    id: '2026-12-01-4', date: '1 Dec', title: 'Cruzy news',
    points: [
      'News from the Cruzy team now comes as a phone notification and sits in Chats, Notifications, instead of a banner on Home.',
      'Tap Got it to clear it.'
    ]
  },
  {
    id: '2026-12-01-3', date: '1 Dec', title: 'Smoother all round',
    points: [
      'Tap a message notification and you land right in that chat.',
      'Pull down to refresh on Friends, Crews and You too.',
      'Your friends, invite link, QR code and requests all live on the Friends screen now. Look is near the top of You.'
    ]
  },
  {
    id: '2026-12-01-2', date: '1 Dec', title: 'Report someone',
    points: [
      'You can now report a person from their profile, or from your chat with them (tap their photo).',
      'A real person on the Cruzy team looks at every report within 24 hours.',
      'Safety, reports and complaints is under You, About.',
    ],
  },
  {
    id: '2026-12-01', date: '1 Dec', title: 'Plans got a glow up',
    points: [
      'A planned catch-up now opens its own page: chat first, then The plan, Vote and Settings.',
      'Add a description to your plan and shortlist up to 6 places for your mates to vote on.',
      'This card! After each update you\'ll see what\'s new here.'
    ]
  },
  {
    id: '2026-11-30', date: '30 Nov', title: 'Calendars, birthdays and a better map',
    points: [
      'Your plans now sit on a real month and week calendar, and you can mark free times up to 3 months ahead.',
      'Add your birthday (just day and month) and plan a birthday catch-up with balloons and cake.',
      'The map has a slimmer search, filters, and a richer pop-up with photos, open now and Add to a plan.',
      'Share plans with your partner, only if you both say yes.'
    ]
  },
  {
    id: '2026-11-29', date: '29 Nov', title: 'Hello, Cruzy',
    points: [
      'New name, new logo and a slimmer top bar.',
      'Chats send instantly, with live reactions and typing lights.',
      'Glowing map pins light up as the radar passes, and your own photo marks where you are.',
      'Events now look like ticket stubs, with Add to catch-up and Add to calendar.'
    ]
  }
];

const KEY = 'cruzy-whats-new-seen';
const MAX = 3;   // at most this many notes on the card at once

// Which notes are newer than the one this phone last saw (all of them is capped at MAX).
function unseen(seen: string | null, staff: boolean): Note[] {
  if (seen === 'off') return [];   // the browser checks (tools/live/native.mjs) turn the card off
  const at = seen ? NOTES.findIndex((n) => n.id === seen) : -1;
  return (at < 0 ? NOTES : NOTES.slice(0, at)).filter((n) => staff || !n.staff).slice(0, MAX);
}

// A new account starts from the latest note, so its first open shows the welcome tour, not a list of changes.
export function markWhatsNewSeen() {
  if (NOTES.length) AsyncStorage.setItem(KEY, NOTES[0].id).catch(() => {});
}

// Opened from You > How Cruzy works: shows the latest notes even when they were seen.
let openNow: (() => void) | null = null;
export function showWhatsNew() { if (openNow) openNow(); }

// Sits in the app once someone is signed in. `hold` is true while the welcome tour or thanks card is up.
export function WhatsNewHost({ hold, staff }: { hold: boolean; staff?: boolean }) {
  const [list, setList] = useState<Note[] | null>(null);
  const [checked, setChecked] = useState(false);
  useEffect(() => {
    openNow = () => setList(NOTES.filter((n) => staff || !n.staff).slice(0, MAX));
    return () => { openNow = null; };
  }, [staff]);
  useEffect(() => {
    if (hold) { markWhatsNewSeen(); setChecked(true); return; }
    if (checked) return;
    // A moment's wait, so the welcome tour for a brand new account gets in first.
    const t = setTimeout(() => {
      setChecked(true);
      AsyncStorage.getItem(KEY).then((seen) => {
        const fresh = unseen(seen, !!staff);
        if (fresh.length) setList(fresh);
      }).catch(() => {});
    }, 1500);
    return () => clearTimeout(t);
  }, [hold, checked, staff]);
  useEffect(() => {
    if (!list) return;
    pauseTips(true);
    return () => pauseTips(false);
  }, [list]);
  if (!list || hold) return null;
  const close = () => { markWhatsNewSeen(); setList(null); };
  return (
    <Modal transparent animationType="fade" onRequestClose={close} statusBarTranslucent>
      <View style={styles.dim}>
        <View style={styles.card} accessibilityViewIsModal accessibilityLabel="What's new in Cruzy">
          <Text style={styles.eyebrow}>Fresh in Cruzy</Text>
          <Text style={styles.h1} accessibilityRole="header">What's new</Text>
          <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollIn}>
            {list.map((n, i) => (
              <View key={n.id} style={[styles.note, i === 0 && styles.noteTop]}>
                <View style={styles.noteHead}>
                  <Text style={styles.title}>{n.title}</Text>
                  <Text style={styles.date}>{n.date}</Text>
                </View>
                {n.points.map((p, j) => (
                  <View key={j} style={styles.point}>
                    <View style={[styles.dot, { backgroundColor: [C.on, C.thinking, C.off][j % 3] }]} />
                    <Text style={styles.body}>{p}</Text>
                  </View>
                ))}
              </View>
            ))}
          </ScrollView>
          <Pressable style={styles.btn} onPress={close} accessibilityRole="button" testID="whats-new-ok">
            <Text style={styles.btnText}>Nice, got it</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const styles = themed(() => StyleSheet.create({
  dim: { flex: 1, justifyContent: 'flex-end', alignItems: 'center', padding: 16, backgroundColor: C.dark ? 'rgba(5, 5, 6, 0.82)' : 'rgba(17, 17, 20, 0.55)' },
  card: { width: '100%', maxWidth: 420, maxHeight: '85%', backgroundColor: C.dark ? C.bg : '#FFFFFF', borderWidth: 1, borderColor: C.line, borderRadius: 26, paddingTop: 20, paddingHorizontal: 20, paddingBottom: 20, gap: 12 },
  eyebrow: { fontFamily: F.bodyBold, fontSize: 12, letterSpacing: 1.4, textTransform: 'uppercase', color: C.accent },
  h1: { fontFamily: F.display, fontSize: 28, lineHeight: 31, letterSpacing: -0.5, color: C.fg },
  scroll: { flexGrow: 0 },
  scrollIn: { gap: 10 },
  note: { borderRadius: 18, borderWidth: 1, borderColor: C.line, backgroundColor: C.dark ? C.surface : C.bg, padding: 14, gap: 8 },
  noteTop: { borderColor: C.accent, backgroundColor: fade(C.accent, C.dark ? 0.1 : 0.07) },
  noteHead: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 8 },
  title: { flex: 1, fontFamily: F.bodyBold, fontSize: 16, color: C.fg },
  date: { fontFamily: F.body, fontSize: 12, color: C.muted },
  point: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  dot: { width: 8, height: 8, borderRadius: 4, marginTop: 7 },
  body: { flex: 1, fontFamily: F.body, fontSize: 15, lineHeight: 21, color: C.muted },
  btn: { minHeight: 54, borderRadius: 27, backgroundColor: C.accent, alignItems: 'center', justifyContent: 'center' },
  btnText: { fontFamily: F.bodyBold, fontSize: 16, color: C.accentInk }
}));
