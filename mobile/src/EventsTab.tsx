// The Events tab on the phone: festivals, concerts and gigs from the events table (api_events), in the app's own look
// so it follows You > Look (redesign Sarah picked on 2026-11-29). Each event is a ticket stub with the date up front,
// grouped by day, with quick filters. Tapping one opens Cruzy's own event screen: when, where, a small map, how far
// away it is, Walk/Ride/Train, and what you can do with it: add it to a sesh (plan one for that time, or post it in
// the sesh you're in), add it to your Cruzy calendar (kept on this phone), suggest it to friends or share it.
// Only "Get tickets" leaves the app: it opens the event's listing page (Ticketmaster checkout once that key arrives).
// Your approximate location stays on the phone.
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Image, Linking, Modal, Pressable, ScrollView, Share, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';
import { LinearGradient } from 'expo-linear-gradient';
import { C, F, fade, fmtTime, fmtWhen, themed } from './theme';
import { sendMessage, type Sesh as SeshT } from './api';
import { ask } from './Ask';
import { addToCalendar } from './calendar';
import GettingThere, { openDirections } from './GettingThere';
import Icon from './Icon';
import { sendToFriend } from './Messages';
import { Avatar, Button, FloatHead, TopBar, usePullRefresh } from './Parts';
import { isSaved, saveEvent, unsaveEvent, useSavedEvents } from './savedEvents';
import { rpc } from './session';
import { useEventPicture } from './listing';
import { eventPhoto } from './eventPhotos';
import { newDraft, openPlanner } from './plans';
import type { Frendzy } from './useFrendzy';
import VenueMap from './VenueMap';
import { MapGuard } from './MapGuard';
import { km, useMyPlace } from './venues';
import { MAP_CENTRE } from './config';
import { EventSheet, PrivateScreen, PrivateTicket, statusGlow, usePrivateEvents, type PrivateEvent } from './PrivateEvents';

type Event = {
  id: string; title: string; kind: string; place: string; lat: number | null; lng: number | null;
  starts_at: string; ends_at: string; source_url: string | null; time_to_confirm?: boolean; about?: string | null;
  // Posted by a venue on the website (0085): which venue, and whether it has a picture (loaded when opened).
  venue_id?: string | null; venue_name?: string | null; has_picture?: boolean; featured?: boolean;
};

// Solid icons, one colour pair per kind: a star for festivals, a note for gigs (blue) and concerts (purple), a mic
// for comedy, then community kinds (0065): markets, holiday events, light shows, art, museums, club nights, food;
// theatre (masks) and ballet (pointe shoe) from 0079.
const EVENT_KM = 150;   // events farther than this from you are left out (another city)
const NOTE = 'M19 3v11.3a3.5 3.5 0 1 1-2-3.16V6.2L9 8.1V18a3.5 3.5 0 1 1-2-3.16V6l12-3z';
const MIC = 'M12 2a3.5 3.5 0 0 0-3.5 3.5v5a3.5 3.5 0 0 0 7 0v-5A3.5 3.5 0 0 0 12 2z M5 10.5a1 1 0 0 1 2 0 5 5 0 0 0 10 0 1 1 0 0 1 2 0 7 7 0 0 1-6 6.93V21h3a1 1 0 0 1 0 2H8a1 1 0 0 1 0-2h3v-3.57A7 7 0 0 1 5 10.5z';
const STAR = 'M12 2l2.6 6.2L21 9l-5 4.6L17.4 21 12 17.6 6.6 21 8 13.6 3 9l6.4-.8z';
const SPARK = 'M12 2l2 7 7 3-7 3-2 7-2-7-7-3 7-3z';
const STALL = 'M3 4h18l-1.5 5a3 3 0 0 1-5.25 1A3 3 0 0 1 12 11a3 3 0 0 1-2.25-1A3 3 0 0 1 4.5 9zM5 12.6a4.9 4.9 0 0 0 2 .4V20h3v-4h4v4h3v-7a4.9 4.9 0 0 0 2-.4V22H5z';
const TREE = 'M12 2l5 7h-2.5l4 6h-3l3.5 5H13v2h-2v-2H5l3.5-5h-3l4-6H7z';
const BULB = 'M12 2a7 7 0 0 0-4 12.74V17a1 1 0 0 0 1 1h6a1 1 0 0 0 1-1v-2.26A7 7 0 0 0 12 2zM9 19h6v1a2 2 0 0 1-2 2h-2a2 2 0 0 1-2-2z';
const FRAME = 'M3 3h18v18H3zm2 2v10.6l4-4 3 3 4-5 3 3.6V5zm4 1.5a2 2 0 1 1 0 4 2 2 0 0 1 0-4z';
const COLS = 'M12 2l10 5v2H2V7zM4 10h3v8H4zm6.5 0h3v8h-3zM17 10h3v8h-3zM2 19h20v3H2z';
const DISCO = 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zm0 2a7 7 0 0 1 6.3 4H5.7A7 7 0 0 1 12 5zm-7 6h14a7 7 0 0 1 0 2H5a7 7 0 0 1 0-2zm.7 4h12.6A7 7 0 0 1 12 19a7 7 0 0 1-6.3-4z';
const MASK = 'M3 4h18v3c0 6-4 10-9 10S3 13 3 7zm5 4a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zm8 0a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zm0 4H8a4 4 0 0 0 8 0zM9 19h6v2H9z';
const SHOE = 'M4 15c0-3 3-5 7-5h3l5.5-5.5L21 6l-5 5c1.5 1 2 2.5 2 4 0 2.5-2.5 4-6 4H8c-2.5 0-4-1.5-4-4zM2 21h20v1.5H2z';
const FORK = 'M7 2h1.5v6H10V2h1.5v6H13V2h1.5v7a3.5 3.5 0 0 1-2.75 3.42V22h-2.5v-9.58A3.5 3.5 0 0 1 7 9zm11 0c1.66 0 2.5 2 2.5 5.5V13H18v9h-2.5V5c0-2 1-3 2.5-3z';
type Kind = { from: string; to: string; ink: string; path: string; plural: string };
const KINDS: Record<string, Kind> = {
  Festival: { from: '#FF7A45', to: '#E0407A', ink: '#FF7A45', path: STAR, plural: 'Festivals' },
  Gig: { from: '#2F7BFF', to: '#5AA8FF', ink: '#4D94FF', path: NOTE, plural: 'Gigs' },
  Concert: { from: '#7C4DFF', to: '#C86BFF', ink: '#A97BFF', path: NOTE, plural: 'Concerts' },
  Comedy: { from: '#16B85A', to: '#86EFAC', ink: '#22C55E', path: MIC, plural: 'Comedy' },
  Market: { from: '#F59E0B', to: '#FB7185', ink: '#F59E0B', path: STALL, plural: 'Markets' },
  Holiday: { from: '#E11D48', to: '#22C55E', ink: '#F43F5E', path: TREE, plural: 'Holiday' },
  'Light show': { from: '#06B6D4', to: '#A855F7', ink: '#22D3EE', path: BULB, plural: 'Light shows' },
  Art: { from: '#EC4899', to: '#F97316', ink: '#F472B6', path: FRAME, plural: 'Art' },
  Museum: { from: '#0EA5E9', to: '#6366F1', ink: '#38BDF8', path: COLS, plural: 'Museums' },
  'Club night': { from: '#9333EA', to: '#2563EB', ink: '#C084FC', path: DISCO, plural: 'Club nights' },
  Theatre: { from: '#B91C1C', to: '#F59E0B', ink: '#F87171', path: MASK, plural: 'Theatre' },
  Ballet: { from: '#DB2777', to: '#F9A8D4', ink: '#F9A8D4', path: SHOE, plural: 'Ballet' },
  'Food and drink': { from: '#EA580C', to: '#FACC15', ink: '#FB923C', path: FORK, plural: 'Food' },
  // Venue nights (0085): trivia, karaoke, DJs and sport.
  Trivia: { from: '#0891B2', to: '#34D399', ink: '#2DD4BF', path: BULB, plural: 'Trivia' },
  Karaoke: { from: '#DB2777', to: '#8B5CF6', ink: '#F472B6', path: MIC, plural: 'Karaoke' },
  DJ: { from: '#4F46E5', to: '#EC4899', ink: '#818CF8', path: DISCO, plural: 'DJs' },
  Sport: { from: '#15803D', to: '#84CC16', ink: '#4ADE80', path: STAR, plural: 'Sport' },
  Other: { from: '#8A4DFF', to: '#FF4FA3', ink: '#FF4FA3', path: SPARK, plural: 'Other' }
};
const kindOf = (k: string): Kind => KINDS[k] || KINDS.Other;

const WD = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
const MON = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAY = 86400000;
const midnight = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
const daysAway = (iso: string) => Math.floor((midnight(new Date(iso)) - midnight(new Date())) / DAY);

// The last day an event is on: an end at midnight belongs to the day before (a Sat-Sun festival ends at Mon 00:00).
function lastDay(e: Event): Date {
  const end = new Date(new Date(e.ends_at).getTime() - 1);
  return end.getTime() < new Date(e.starts_at).getTime() ? new Date(e.starts_at) : end;
}
const multiDay = (e: Event) => midnight(lastDay(e)) > midnight(new Date(e.starts_at));
const started = (e: Event) => daysAway(e.starts_at) < 0 || new Date(e.starts_at).getTime() <= Date.now() && !e.time_to_confirm;
const dayName = (d: Date) => WD[d.getDay()].charAt(0) + WD[d.getDay()].slice(1).toLowerCase();
const shortDate = (d: Date) => dayName(d) + ' ' + d.getDate() + ' ' + MONTHS[d.getMonth()].slice(0, 3);

function timeLine(e: Event): string {
  // An event that began on an earlier day and is still on (a weekend festival, say) shows as "On now".
  if (started(e)) return multiDay(e) ? 'On now, till ' + dayName(lastDay(e)) : 'On now';
  if (e.time_to_confirm) return 'Time to confirm';
  return fmtTime(e.starts_at);
}
function whenLine(e: Event): string {
  const d = new Date(e.starts_at);
  if (multiDay(e)) {
    const end = lastDay(e);
    return dayName(d) + ' ' + d.getDate() + (d.getMonth() !== end.getMonth() ? ' ' + MONTHS[d.getMonth()].slice(0, 3) : '') + ' to ' + shortDate(end) +
      (e.time_to_confirm ? ', times to confirm' : ', from ' + fmtTime(e.starts_at));
  }
  if (e.time_to_confirm) return shortDate(d) + ', time to confirm';
  return fmtWhen(e.starts_at);
}
// "On now" (began on an earlier day, still on), "Today", "Tomorrow", "This week", "Next week", then the month.
function groupOf(e: Event): string {
  const n = daysAway(e.starts_at);
  if (n < 0) return 'On now';
  if (n === 0) return 'Today';
  if (n === 1) return 'Tomorrow';
  const sunday = 7 - ((new Date().getDay() + 6) % 7) - 1;   // days left until Sunday, weeks run Monday to Sunday
  if (n <= sunday) return 'This week';
  if (n <= sunday + 7) return 'Next week';
  return MONTHS[d0(e).getMonth()] + (d0(e).getFullYear() !== new Date().getFullYear() ? ' ' + d0(e).getFullYear() : '');
}
const d0 = (e: Event) => new Date(e.starts_at);
function awayLine(away: number | null): string {
  return away == null ? '' : away < 1 ? Math.round(away * 1000) + ' m away' : away.toFixed(1) + ' km away';
}
function hostOf(url: string | null): string {
  if (!url) return '';
  const m = url.match(/^https?:\/\/(?:www\.)?([^/?#]+)/i);
  return m ? m[1] : '';
}
function isLater(s: SeshT): boolean {
  return !!(s.planned && s.starts_at && new Date(s.starts_at).getTime() > Date.now());
}

function KindIcon({ kind, size, colour }: { kind: string; size: number; colour: string }) {
  return <Svg width={size} height={size} viewBox="0 0 24 24"><Path d={kindOf(kind).path} fill={colour} /></Svg>;
}

export default function EventsTab({ f, onOpenWeb }: { f: Frendzy; onOpenWeb: (tab: string) => void }) {
  const [headH, setHeadH] = useState(0);
  const [list, setList] = useState<Event[] | null>(null);
  const [open, setOpen] = useState<Event | null>(null);
  const [failed, setFailed] = useState(false);
  const [filter, setFilter] = useState('all');
  const saved = useSavedEvents();   // redraws the "In your calendar" ticks
  const here = useMyPlace(true);   // asks for location once, the same as the Map; the position stays on the phone

  const load = useCallback(() => rpc<Event[]>('api_events')
    .then((rows) => { setFailed(false); setList(rows || []); })
    .catch(() => { setFailed(true); setList((l) => l || []); }), []);
  useEffect(() => { load(); }, [load]);
  const [mine, loadMine] = usePrivateEvents();   // private events I host or was invited to (only ever mine, never listed publicly)
  const [openId, setOpenId] = useState<string | null>(null);
  const openMine: PrivateEvent | null = mine.find((e) => e.id === openId) || null;   // follows reloads, so answers and guests stay fresh
  const [making, setMaking] = useState(false);
  const pull = usePullRefresh(() => Promise.all([load(), loadMine()]));   // pull down for the newest listings

  const away = (e: Event) => (here && e.lat != null && e.lng != null ? km(here, [e.lat, e.lng]) : null);
  const tint = f.state && f.state.me ? C[f.state.me.colour] : C.on;   // your status colour: the date blocks match it
  // Cruzy is Australia-wide: only events within reach of you (or your capital when the phone hasn't said where you are).
  const from = here || MAP_CENTRE;
  const near = useMemo(() => (list || []).filter((e) => e.lat == null || e.lng == null || km(from, [e.lat, e.lng]) <= EVENT_KM),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [list, from[0], from[1]]);
  // Filters: everything, this week, and one per kind that's listed right now.
  const filters = useMemo(() => {
    const kinds = Array.from(new Set(near.map((e) => (KINDS[e.kind] ? e.kind : 'Other'))));
    const order = ['Club night', 'Gig', 'Concert', 'Festival', 'Market', 'Holiday', 'Light show', 'Art', 'Museum', 'Food and drink', 'Theatre', 'Ballet', 'Comedy', 'Other'];
    kinds.sort((a, b) => order.indexOf(a) - order.indexOf(b));
    return [{ id: 'all', label: 'All' }, { id: 'week', label: 'This week' }].concat(kinds.length > 1 ? kinds.map((k) => ({ id: k, label: kindOf(k).plural })) : []);
  }, [near]);
  const shown = near.filter((e) => filter === 'all' ? true
    : filter === 'week' ? daysAway(e.starts_at) <= 7
    : (KINDS[e.kind] ? e.kind : 'Other') === filter)
    .sort((a, b) => (b.featured ? 1 : 0) - (a.featured ? 1 : 0) || a.starts_at.localeCompare(b.starts_at));   // paid "Featured" ones first, clearly labelled

  if (list === null) {
    return <View style={styles.centre}><ActivityIndicator color={C.muted} /></View>;
  }

  let lastGroup = '';
  return (
    <View style={styles.fill}>
    <ScrollView contentContainerStyle={[styles.page, { paddingTop: 16 + headH }]} showsVerticalScrollIndicator={false} refreshControl={pull}>
      <View style={styles.headRow}>
        <Text style={[styles.heading, styles.main]}>Events</Text>
        <Pressable onPress={() => setMaking(true)} style={styles.make} accessibilityRole="button" accessibilityLabel="Make a private event" testID="private-new">
          <Icon name="lock" size={14} colour={C.fg} /><Text style={styles.makeText}>Private event</Text>
        </Pressable>
      </View>
      <Text style={styles.sub}>Real listings near you. Tap one for details.</Text>
      {mine.length ? <View style={styles.group}><Text style={styles.groupText}>Your private events</Text><View style={styles.groupLine} /></View> : null}
      {mine.map((e) => <PrivateTicket key={e.id} e={e} glow={statusGlow(f)} onPress={() => setOpenId(e.id)} />)}
      {list.length ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips} style={styles.chipRow}>
          {filters.map((x) => {
            const on = filter === x.id;
            return (
              <Pressable key={x.id} onPress={() => setFilter(x.id)} style={[styles.chip, on && styles.chipOn]} accessibilityRole="button" accessibilityState={{ selected: on }} testID={'events-filter-' + x.id}>
                {on && C.accentTo ? <LinearGradient colors={[C.accent, C.accentTo]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={StyleSheet.absoluteFill} /> : null}
                <Text style={[styles.chipText, on && styles.chipTextOn]}>{x.label}</Text>
              </Pressable>
            );
          })}
        </ScrollView>
      ) : null}
      {list.length === 0 || shown.length === 0 ? (
        <View style={styles.empty}>
          <Icon name="events" size={28} colour={C.muted} />
          <Text style={styles.title}>{failed ? "Couldn't load events" : list.length ? 'Nothing here this week' : 'Nothing listed yet'}</Text>
          <Text style={styles.small}>{failed ? 'Check your connection and pull down to try again.' : list.length ? 'Try All to see what is coming up later.' : 'Gigs, festivals and concerts show up here when they are added.'}</Text>
        </View>
      ) : shown.map((e) => {
        const g = e.featured ? 'Featured' : groupOf(e);
        const head = g !== lastGroup ? <View style={styles.group}><Text style={styles.groupText}>{g}</Text><View style={styles.groupLine} /></View> : null;
        lastGroup = g;
        return (
          <React.Fragment key={e.id}>
            {head}
            <Ticket e={e} tint={tint} away={away(e)} saved={saved.some((s) => s.id === e.id)} onPress={() => setOpen(e)} />
          </React.Fragment>
        );
      })}
    </ScrollView>
    <Modal visible={!!open} animationType="slide" onRequestClose={() => setOpen(null)} statusBarTranslucent>
      {open ? <EventScreen f={f} e={open} away={away(open)} onClose={() => setOpen(null)} /> : null}
    </Modal>
    <Modal visible={!!openMine} animationType="slide" onRequestClose={() => setOpenId(null)} statusBarTranslucent>
      {openMine ? <PrivateScreen f={f} e={openMine} onClose={() => setOpenId(null)} onChanged={loadMine} /> : null}
    </Modal>
    <Modal visible={making} animationType="slide" transparent onRequestClose={() => setMaking(false)} statusBarTranslucent>
      {making ? <EventSheet f={f} onClose={() => setMaking(false)} onDone={() => { setMaking(false); loadMine(); }} /> : null}
    </Modal>
    {/* The logo bar stays put and the list slides under it, the same as Home. */}
    <FloatHead colour={f.state && f.state.me ? f.state.me.colour : null} onHeight={setHeadH}><TopBar f={f} onOpenWeb={onOpenWeb} /></FloatHead>
    </View>
  );
}

// One event in the list: the date stub on the left, cut off with a dashed tear line, then what, where and when.
// Event colours follow the look, not the kind (Sarah, 2026-12-17): Midnight Pop uses its pink to purple, Neon Night and
// Daylight a soft wash of your status colour. The kind still shows by its icon and name.
function look(tint: string) {
  const pop = !!C.accentTo;
  return {
    stub: pop ? [C.accent, C.accentTo] : [fade(tint, C.dark ? 0.32 : 0.36), fade(tint, C.dark ? 0.1 : 0.14)],
    stubInk: pop ? '#FFFFFF' : C.dark ? tint : C.fg,
    label: pop ? C.accent : C.dark ? tint : C.fg,
    hero: pop ? [C.accent, C.accentTo, C.bg] : [fade(tint, 0.6), fade(tint, 0.22), C.bg]
  };
}

function Ticket({ e, tint, away, saved, onPress }: { e: Event; tint: string; away: number | null; saved: boolean; onPress: () => void }) {
  const lk = look(tint);
  const d = new Date(e.starts_at);
  const end = multiDay(e) ? lastDay(e) : null;   // a weekend festival shows SAT-SUN, 28-29
  return (
    <Pressable style={({ pressed }) => [styles.ticketCard, pressed && styles.pressed]} onPress={onPress} accessibilityRole="button"
      accessibilityLabel={e.title + ', ' + e.place + ', ' + whenLine(e) + ', open details'} testID={'event-' + e.id}>
      <EventPhoto e={e} style={styles.banner} />
      <View style={styles.ticket}>
      <LinearGradient colors={lk.stub as [string, string]} start={{ x: 0, y: 0 }} end={{ x: 0.6, y: 1 }} style={styles.stub}>
        <Text style={[styles.stubSmall, { color: lk.stubInk }]}>{WD[d.getDay()] + (end ? '-' + WD[end.getDay()] : '')}</Text>
        <Text style={[styles.stubDay, { color: lk.stubInk }, end ? styles.stubRange : null]}>{d.getDate() + (end ? '-' + end.getDate() : '')}</Text>
        <Text style={[styles.stubSmall, { color: lk.stubInk }]}>{MON[d.getMonth()] + (end && end.getMonth() !== d.getMonth() ? '-' + MON[end.getMonth()] : '')}</Text>
      </LinearGradient>
      <View style={styles.tear} />
      <View style={styles.ticketBody}>
        <View style={styles.kindRow}><KindIcon kind={e.kind} size={12} colour={lk.label} /><Text style={[styles.kind, { color: lk.label }]}>{e.kind}</Text>{e.featured ? <Text style={[styles.featured, { borderColor: lk.label, color: lk.label }]} testID="event-featured">Featured</Text> : null}</View>
        <Text style={styles.title} numberOfLines={2}>{e.title}</Text>
        <Text style={styles.small} numberOfLines={1}>{e.place}</Text>
        <View style={styles.metaRow}>
          <View style={styles.meta}><Text style={styles.metaText}>{timeLine(e)}</Text></View>
          {away != null ? <View style={styles.meta}><Text style={styles.metaText}>{awayLine(away)}</Text></View> : null}
          {saved ? <View style={[styles.meta, styles.metaSaved]}><Icon name="tick" size={11} colour={C.on} weight={3} /><Text style={[styles.metaText, { color: C.on }]}>In your calendar</Text></View> : null}
        </View>
      </View>
      </View>
    </Pressable>
  );
}

// The event's photo: the venue's own picture when it has one (checked by Cruzy), else a free stock photo matched to
// what the event is about (eventPhotos.ts), with a small credit. Tinted to the look: Midnight Pop gets its pink and
// purple wash, the dark looks a darker base so white text reads. Nothing fits: nothing drawn (the colour header stays).
function EventPhoto({ e, style, hero, creditTop, children }: { e: Event; style: any; hero?: boolean; creditTop?: number; children?: React.ReactNode }) {
  const own = useEventPicture(e.has_picture ? e.id : null, !!e.has_picture);
  const stock = useMemo(() => eventPhoto(e), [e.title, e.kind, e.about]);
  const [failed, setFailed] = useState(false);
  const uri = own || (!failed && stock ? stock.uri : null);
  if (!uri) return children ? <>{children}</> : null;
  return (
    <View style={style} testID={own ? 'event-picture' : 'event-stock-photo'}>
      <Image source={{ uri }} style={StyleSheet.absoluteFill} resizeMode="cover" onError={() => { if (!own) setFailed(true); }} accessibilityIgnoresInvertColors />
      {C.accentTo ? <LinearGradient colors={[C.accent + '40', C.accentTo + '33']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} pointerEvents="none" /> : null}
      <LinearGradient colors={hero ? ['rgba(0,0,0,0.45)', 'rgba(0,0,0,0.05)', 'rgba(0,0,0,0.55)', C.bg] : ['rgba(0,0,0,0.25)', 'rgba(0,0,0,0)', C.dark ? 'rgba(0,0,0,0.35)' : 'rgba(0,0,0,0.12)']}
        locations={hero ? [0, 0.3, 0.86, 1] : [0, 0.45, 1]} style={StyleSheet.absoluteFill} pointerEvents="none" />
      {!hero ? <View style={styles.photoKind}><KindIcon kind={e.kind} size={11} colour="#FFFFFF" /><Text style={styles.photoKindText}>{e.kind}</Text></View> : null}
      {!own ? <Text style={[styles.credit, hero && { bottom: undefined, top: creditTop || 60 }]}>{stock ? stock.credit : ''}</Text> : null}
      {children}
    </View>
  );
}

// The event's own screen, full height and inside Cruzy. Back (or the arrow) closes it.
// Counts for the Admin website's Popular events (0071): only the event and what was tapped, never who. Never throws.
function tally(id: string, kind: 'opened' | 'sesh' | 'calendar' | 'phone_calendar' | 'suggest' | 'tickets') {
  rpc('event_tally', { p_event: id, p_kind: kind }).catch(() => {});
}

function EventScreen({ f, e, away, onClose }: { f: Frendzy; e: Event; away: number | null; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  const photo = !!e.has_picture || !!eventPhoto(e);   // a photo header (venue's own, or stock) instead of the plain colours
  useEffect(() => { tally(e.id, 'opened'); }, [e.id]);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');   // shown on this screen itself: the app's toast sits behind it
  const [saved, setSaved] = useState(isSaved(e.id));
  const [mapOff, setMapOff] = useState(false);   // the map threw while drawing: leave it out
  const host = hostOf(e.source_url);
  const at: [number, number] | null = e.lat != null && e.lng != null ? [e.lat, e.lng] : null;
  const line = e.title + (e.place ? ' at ' + e.place : '') + ', ' + whenLine(e) + (e.source_url ? '. ' + e.source_url : '');
  const seshes = (f.state ? f.state.seshes : []).filter((s) => s.am_member);
  const liveSesh = seshes.find((s) => !isLater(s)) || null;

  // When a planned sesh for it would start: the event's start time, or 7 pm that day when the time isn't confirmed.
  const planAt = (): Date | null => {
    const d = new Date(e.starts_at);
    if (e.time_to_confirm || (d.getHours() === 0 && d.getMinutes() === 0)) d.setHours(19, 0, 0, 0);
    return d.getTime() > Date.now() + 5 * 60000 ? d : null;
  };
  const postTo = (seshId: string, msg: string) => sendMessage(seshId, msg.slice(0, 500));
  const plan = (when: Date) => {
    setBusy(true); setNote('');
    f.act('plan_sesh', { p_at: when.toISOString(), p_friends: null }, "Catch-up planned for " + fmtWhen(when.getTime()) + ". Your friends can say they're in.")
      .then((r: any) => {
        if (!r || !r.id) { setNote("Couldn't plan it. Try again."); return; }
        return postTo(r.id, '\u{1F39F} The plan: ' + line).catch(() => {}).then(() => onClose());
      })
      .finally(() => setBusy(false));
  };
  const addToSesh = () => {
    const when = planAt();
    const choices: { text: string; onPress?: () => void; style?: 'cancel' }[] = [];
    if (liveSesh) choices.push({ text: "Add to tonight's catch-up", onPress: () => {
      setBusy(true); setNote('');
      postTo(liveSesh.id, '\u{1F39F} Event idea: ' + line)
        .then(() => { tally(e.id, 'sesh'); f.say('Added to your catch-up chat.'); onClose(); }, (err: { message?: string }) => setNote((err && err.message) || "Couldn't add it. Try again."))
        .then(() => setBusy(false));
    } });
    if (when) choices.push({ text: 'Plan a catch-up for it', onPress: () => { tally(e.id, 'sesh'); onClose(); openPlanner(newDraft({ at: when.getTime(), event: e, name: e.title.slice(0, 40) })); } });
    if (!choices.length) { setNote('This one has already started. Start a catch-up on Home, then add it from here.'); return; }
    ask('Add to catch-up', liveSesh
      ? 'Post it in the catch-up you are in, or plan a new catch-up for the event.'
      : 'Opens the catch-up setup with the event, its time and place filled in. Pick who to invite, then start it or book it in.',
      choices.concat([{ text: 'Cancel', style: 'cancel' }]));
  };
  const toggleSaved = () => {
    if (saved) { unsaveEvent(e.id); setSaved(false); f.say('Taken off your Cruzy calendar.'); return; }
    saveEvent(e); setSaved(true); tally(e.id, 'calendar'); f.say('Saved to your Cruzy calendar.');
  };
  const share = () => Share.share({ message: line }).catch(() => {});
  const tickets = () => { if (e.source_url) tally(e.id, 'tickets'); if (e.source_url) Linking.openURL(e.source_url).catch(() => setNote("Couldn't open the ticket site.")); };

  return (
    <View style={styles.screen} testID="event-screen">
      <ScrollView contentContainerStyle={{ paddingBottom: (e.source_url ? 110 : 30) + insets.bottom }} showsVerticalScrollIndicator={false}>
        <LinearGradient colors={look(f.state && f.state.me ? C[f.state.me.colour] : C.on).hero as [string, string, string]} locations={[0, 0.62, 1]} start={{ x: 0, y: 0 }} end={{ x: 0.35, y: 1 }} style={[styles.hero, { paddingTop: insets.top + 10 }, photo && styles.heroPhoto]}>
          {photo ? <EventPhoto e={e} style={StyleSheet.absoluteFill} hero creditTop={insets.top + 58} /> : null}
          <View style={styles.nav}>
            <Pressable onPress={onClose} style={styles.glass} accessibilityRole="button" accessibilityLabel="Back to events" testID="event-back"><Icon name="back" size={18} colour="#FFFFFF" /></Pressable>
            <Pressable onPress={share} style={styles.glass} accessibilityRole="button" accessibilityLabel="Share" testID="event-share"><Icon name="share" size={18} colour="#FFFFFF" /></Pressable>
          </View>
          {photo ? <View style={styles.heroGap} /> : <View style={styles.bigIcon}><KindIcon kind={e.kind} size={30} colour="#FFFFFF" /></View>}
          <Text style={[styles.heroKind, !photo && !C.dark && !C.accentTo && { color: C.fg }]}>{e.kind.toUpperCase()}{away != null ? ' · ' + awayLine(away).toUpperCase() : ''}</Text>
          <Text style={[styles.heroTitle, !photo && !C.dark && !C.accentTo && { color: C.fg }]}>{e.title}</Text>
        </LinearGradient>

        <View style={styles.body}>
          <View style={styles.facts}>
            <View style={styles.fact}>
              <View style={styles.factIcon}><Icon name="calendar" size={16} colour={C.fg} /></View>
              <View style={styles.main}><Text style={styles.factLabel}>When</Text><Text style={styles.factText}>{whenLine(e)}</Text></View>
            </View>
            <View style={[styles.fact, styles.factLast]}>
              <View style={styles.factIcon}><Icon name="map" size={16} colour={C.fg} /></View>
              <View style={styles.main}><Text style={styles.factLabel}>Where</Text><Text style={styles.factText}>{e.place}</Text></View>
            </View>
            {at && !mapOff ? (
              <View style={styles.map} testID="event-map">
                <MapGuard onFail={() => setMapOff(true)}>
                  <VenueMap at={at} dark={C.dark} pin={f.state && f.state.me ? C[f.state.me.colour] : C.on} kind={e.kind} icon={<KindIcon kind={e.kind} size={18} colour={C.dark ? '#FFFFFF' : C.ink} />} onPress={() => openDirections('walk', e.place, at).catch(() => {})} />
                </MapGuard>
              </View>
            ) : null}
            <View style={styles.ways}><GettingThere name={e.place} at={at} onFail={setNote} /></View>
          </View>

          {e.about ? (
            <View style={styles.aboutCard} testID="event-about">
              <Text style={styles.factLabel}>About</Text>
              <Text style={styles.aboutText}>{e.about}</Text>
              {host ? <Text style={styles.source}>From the listing on {host}</Text> : null}
            </View>
          ) : null}

          {note ? <Text style={styles.note} testID="event-note">{note}</Text> : null}
          <Button icon="plus" label={busy ? 'One sec…' : 'Add to catch-up'} disabled={busy} onPress={addToSesh} testID="event-add" />
          <View style={styles.two}>
            <Pressable onPress={toggleSaved} style={[styles.sec, saved && styles.secOn]} accessibilityRole="button" accessibilityState={{ selected: saved }} testID="event-save">
              <Icon name={saved ? 'calTick' : 'calendar'} size={17} colour={saved ? C.on : C.fg} />
              <Text style={[styles.secText, saved && { color: C.on }]}>{saved ? 'In your Cruzy calendar' : 'Add to Cruzy calendar'}</Text>
            </Pressable>
            <Pressable onPress={() => { setNote(''); setPicking(true); }} style={styles.sec} accessibilityRole="button" testID="event-suggest">
              <Icon name="send" size={17} colour={C.fg} />
              <Text style={styles.secText}>Suggest to friends</Text>
            </Pressable>
          </View>
          {saved ? (
            <Pressable onPress={() => { tally(e.id, 'phone_calendar'); addToCalendar({ title: e.title, start: new Date(e.starts_at), place: e.place, note: e.source_url }, setNote); }} accessibilityRole="button" testID="event-phone-cal">
              <Text style={styles.link}>Also add to Google or Apple Calendar</Text>
            </Pressable>
          ) : null}
          {host ? <Text style={styles.source}>Listed on {host}</Text> : null}
        </View>
      </ScrollView>

      {e.source_url ? (
        <View style={[styles.tixBar, { paddingBottom: 12 + insets.bottom }]}>
          <Pressable onPress={tickets} style={styles.tix} accessibilityRole="link" accessibilityLabel={'Get tickets, opens ' + host} testID="event-page">
            <Text style={styles.tixText}>Get tickets</Text>
            <Icon name="external" size={17} colour={C.fg} />
          </Pressable>
          <Text style={styles.tixNote}>Opens {host || 'the ticket site'} outside Cruzy</Text>
        </View>
      ) : null}

      {picking ? <SuggestSheet f={f} line={line} onBack={() => setPicking(false)} onDone={() => { tally(e.id, 'suggest'); onClose(); }} /> : null}
    </View>
  );
}

// "Suggest to friends": pick friends, and each gets the event as a locked message in Chats.
function SuggestSheet({ f, line, onBack, onDone }: { f: Frendzy; line: string; onBack: () => void; onDone: () => void }) {
  const inset = useSafeAreaInsets().bottom;
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const me = f.state && f.state.me;
  const friends = (f.state ? f.state.friends : []).slice().sort((a, b) => a.name.localeCompare(b.name));
  const toggle = (id: string) => setPicked((p) => (p.indexOf(id) >= 0 ? p.filter((x) => x !== id) : p.concat(id)));
  const send = async () => {
    if (!me || !picked.length) return;
    setBusy(true); setNote('');
    let sent = 0, last = '';
    const sentTo: string[] = [];
    for (const id of picked) {
      try { await sendToFriend(me.id, id, '\u{1F39F} Keen for this? ' + line); sent += 1; sentTo.push(id); } catch (err) { last = (err as Error).message || ''; }
    }
    setBusy(false);
    if (sent === picked.length) { f.say(sent === 1 ? 'Sent.' : 'Sent to ' + sent + ' friends.'); onDone(); }
    else {
      setPicked((p) => p.filter((x) => sentTo.indexOf(x) < 0));
      setNote((sent ? 'Sent to ' + sent + '. ' : '') + (last || "Some didn't send. Try again."));
    }
  };
  return (
    <View style={styles.scrim}>
      <Pressable style={StyleSheet.absoluteFill} onPress={onBack} accessibilityLabel="Close" />
      <View style={[styles.sheet, { paddingBottom: 18 + inset }]} testID="event-sheet">
        <View style={styles.handle} />
        <View style={styles.sheetHead}>
          <Pressable onPress={onBack} accessibilityRole="button" accessibilityLabel="Back" style={styles.round}><Icon name="back" size={18} colour={C.fg} /></Pressable>
          <Text style={[styles.sheetTitle, styles.main]}>Suggest to friends</Text>
        </View>
        <Text style={styles.small}>They get it as a locked message in Chats.</Text>
        {friends.length ? (
          <ScrollView style={styles.pickList} contentContainerStyle={styles.pickWrap}>
            {friends.map((fr) => {
              const on = picked.indexOf(fr.id) >= 0;
              return (
                <Pressable key={fr.id} onPress={() => toggle(fr.id)} style={[styles.pick, on && styles.pickOn]} accessibilityRole="checkbox" accessibilityState={{ checked: on }} testID={'suggest-' + fr.id}>
                  <Avatar id={fr.id} name={fr.name} photos={f.photos} size={34} />
                  <Text style={styles.pickName} numberOfLines={1}>{fr.name}</Text>
                  {on ? <View style={styles.pickTick}><Icon name="tick" size={12} colour={C.accentInk} /></View> : null}
                </Pressable>
              );
            })}
          </ScrollView>
        ) : <Text style={styles.small}>Add some friends first.</Text>}
        {note ? <Text style={styles.note} testID="event-note">{note}</Text> : null}
        <Button label={busy ? 'Sending…' : picked.length ? 'Send to ' + picked.length : 'Pick friends'} disabled={busy || !picked.length} onPress={send} testID="suggest-send" />
      </View>
    </View>
  );
}

const styles = themed(() => StyleSheet.create({
  centre: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  fill: { flex: 1 },
  page: { padding: 16, paddingBottom: 120, gap: 10 },
  heading: { fontFamily: F.display, fontSize: 30, letterSpacing: -0.4, color: C.fg },
  sub: { fontFamily: F.body, fontSize: 13, color: C.muted, marginTop: -6 },
  headRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  make: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, minHeight: 36, borderRadius: 18, backgroundColor: C.surface, borderWidth: 1, borderColor: C.line },
  makeText: { fontFamily: F.bodyBold, fontSize: 13, color: C.fg },
  chipRow: { marginHorizontal: -16, flexGrow: 0 },
  chips: { gap: 8, paddingHorizontal: 16, paddingVertical: 4 },
  chip: { paddingHorizontal: 14, minHeight: 36, justifyContent: 'center', borderRadius: 18, backgroundColor: C.surface, borderWidth: 1, borderColor: C.line, overflow: 'hidden' },
  chipOn: { backgroundColor: C.accent, borderColor: 'transparent' },
  chipText: { fontFamily: F.bodyBold, fontSize: 13, color: C.fg },
  chipTextOn: { color: C.accentInk },
  group: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 6 },
  groupText: { fontFamily: F.bodyBold, fontSize: 11, letterSpacing: 1.5, textTransform: 'uppercase', color: C.muted },
  groupLine: { flex: 1, height: 1, backgroundColor: C.line },
  empty: { alignItems: 'center', gap: 6, padding: 28, borderRadius: 22, backgroundColor: C.surface, borderWidth: 1, borderColor: C.line },

  ticketCard: { borderRadius: 22, backgroundColor: C.surface, borderWidth: 1, borderColor: C.line, overflow: 'hidden' },
  ticket: { flexDirection: 'row', minHeight: 104 },
  banner: { height: 118, backgroundColor: C.surface2 },
  photoKind: { position: 'absolute', left: 10, top: 10, flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 9, paddingVertical: 4, borderRadius: 999, backgroundColor: 'rgba(0,0,0,0.55)' },
  photoKindText: { fontFamily: F.bodyBold, fontSize: 10.5, letterSpacing: 1, color: '#FFFFFF', textTransform: 'uppercase' },
  credit: { position: 'absolute', right: 8, bottom: 5, fontFamily: F.body, fontSize: 9.5, color: 'rgba(255,255,255,0.85)', textShadowColor: 'rgba(0,0,0,0.8)', textShadowRadius: 3 },
  heroPhoto: { minHeight: 320, justifyContent: 'flex-end', paddingBottom: 48 },
  heroGap: { flex: 1, minHeight: 90 },
  pressed: { opacity: 0.8, transform: [{ scale: 0.99 }] },
  stub: { width: 74, alignItems: 'center', justifyContent: 'center', paddingVertical: 12 },
  stubSmall: { fontFamily: F.bodyBold, fontSize: 11, letterSpacing: 1.4, color: '#FFFFFF', opacity: 0.92 },
  stubDay: { fontFamily: F.display, fontSize: 30, lineHeight: 34, color: '#FFFFFF' },
  stubRange: { fontSize: 20, lineHeight: 30 },
  tear: { width: 0, borderLeftWidth: 2, borderStyle: 'dashed', borderColor: C.line, marginVertical: 10 },
  ticketBody: { flex: 1, minWidth: 0, paddingVertical: 12, paddingLeft: 14, paddingRight: 12, gap: 2 },
  featured: { marginLeft: 6, paddingHorizontal: 6, borderWidth: 1, borderRadius: 8, fontSize: 10, fontWeight: '800', overflow: 'hidden' },
  kindRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  kind: { fontFamily: F.bodyBold, fontSize: 11, letterSpacing: 1.2, textTransform: 'uppercase' },
  title: { fontFamily: F.displayBold, fontSize: 17, color: C.fg },
  small: { fontFamily: F.body, fontSize: 13, color: C.muted, textAlign: 'left' },
  metaRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 6 },
  meta: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: C.surface2, borderRadius: 999, paddingHorizontal: 9, paddingVertical: 4 },
  metaSaved: { backgroundColor: 'transparent', borderWidth: 1, borderColor: C.on },
  metaText: { fontFamily: F.bodyMid, fontSize: 12, color: C.fg },

  screen: { flex: 1, backgroundColor: C.bg },
  hero: { paddingHorizontal: 18, paddingBottom: 30 },
  nav: { flexDirection: 'row', justifyContent: 'space-between' },
  glass: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.25)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.3)' },
  bigIcon: { width: 60, height: 60, borderRadius: 20, alignItems: 'center', justifyContent: 'center', marginTop: 16, marginBottom: 12, backgroundColor: 'rgba(255,255,255,0.18)', borderWidth: 2, borderColor: 'rgba(255,255,255,0.5)',
    shadowColor: '#FFFFFF', shadowOpacity: 0.4, shadowRadius: 16, shadowOffset: { width: 0, height: 0 } },
  heroKind: { fontFamily: F.bodyBold, fontSize: 11, letterSpacing: 1.3, color: '#FFFFFF', opacity: 0.92 },
  heroTitle: { fontFamily: F.display, fontSize: 28, lineHeight: 33, color: '#FFFFFF', marginTop: 4 },
  body: { paddingHorizontal: 16, gap: 10, marginTop: -14 },
  facts: { backgroundColor: C.dark ? C.surface : '#FFFFFF', borderRadius: 22, borderWidth: 1, borderColor: C.line, paddingHorizontal: 14, paddingTop: 4, paddingBottom: 12 },
  fact: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 11, borderBottomWidth: 1, borderBottomColor: C.line },
  factLast: { borderBottomWidth: 0 },
  factIcon: { width: 34, height: 34, borderRadius: 11, backgroundColor: C.surface2, alignItems: 'center', justifyContent: 'center' },
  main: { flex: 1, minWidth: 0 },
  factLabel: { fontFamily: F.bodyBold, fontSize: 10.5, letterSpacing: 1.2, textTransform: 'uppercase', color: C.muted },
  factText: { fontFamily: F.bodyMid, fontSize: 15, color: C.fg },
  aboutCard: { backgroundColor: C.dark ? C.surface : '#FFFFFF', borderRadius: 22, borderWidth: 1, borderColor: C.line, padding: 14, gap: 6 },
  aboutText: { fontFamily: F.body, fontSize: 15, lineHeight: 22, color: C.fg },
  map: { height: 120, borderRadius: 16, overflow: 'hidden', marginBottom: 10, backgroundColor: C.surface2 },
  ways: {},
  two: { flexDirection: 'row', gap: 10 },
  sec: { flex: 1, minHeight: 52, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingHorizontal: 10, borderRadius: 18, backgroundColor: C.surface, borderWidth: 1, borderColor: C.line },
  secOn: { borderColor: C.on },
  secText: { fontFamily: F.bodyBold, fontSize: 13, color: C.fg, flexShrink: 1 },
  link: { fontFamily: F.bodyBold, fontSize: 13, color: C.fg, textAlign: 'center', textDecorationLine: 'underline', paddingVertical: 4 },
  source: { fontFamily: F.body, fontSize: 12, color: C.muted, textAlign: 'center' },
  tixBar: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: 16, paddingTop: 10, backgroundColor: C.bg, borderTopWidth: 1, borderTopColor: C.line },
  tix: { minHeight: 50, borderRadius: 18, borderWidth: 1.5, borderColor: C.fg, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  tixText: { fontFamily: F.bodyBold, fontSize: 15, color: C.fg },
  tixNote: { fontFamily: F.body, fontSize: 11.5, color: C.muted, textAlign: 'center', marginTop: 6 },

  scrim: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.55)' },
  sheet: { backgroundColor: C.dark ? '#14141A' : '#FFFFFF', borderTopLeftRadius: 26, borderTopRightRadius: 26, borderWidth: 1, borderColor: C.line, padding: 18, gap: 12, maxHeight: '85%' },
  handle: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: C.line },
  sheetHead: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  sheetTitle: { fontFamily: F.displayBold, fontSize: 20, color: C.fg },
  round: { width: 36, height: 36, borderRadius: 18, backgroundColor: C.surface2, alignItems: 'center', justifyContent: 'center' },
  pickList: { maxHeight: 300 },
  pickWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  pick: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingLeft: 4, paddingRight: 12, minHeight: 44, borderRadius: 22, borderWidth: 1, borderColor: C.line, backgroundColor: C.surface, maxWidth: '100%' },
  pickOn: { borderColor: C.accent, borderWidth: 2, backgroundColor: C.surface2 },
  pickName: { fontFamily: F.bodyBold, fontSize: 13, color: C.fg, flexShrink: 1 },
  pickTick: { width: 20, height: 20, borderRadius: 10, backgroundColor: C.accent, alignItems: 'center', justifyContent: 'center' },
  note: { fontFamily: F.bodyMid, fontSize: 13, color: C.off, textAlign: 'center' }
}));
