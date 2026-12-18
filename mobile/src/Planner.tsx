// The planner (Sarah, 2026-11-30, "calm ticket and timeline"): one screen to put a plan together before anyone sees it.
// The plan is a ticket at the top (its name, day and who's coming) with a soft glow in your status colour, a real map
// of the stops, and the stops down a timeline. Hold a stop and drag it to change the order; a rough time per stop is
// optional. It's a draft kept on this phone (plans.ts) until you tap Send invites, which makes the planned sesh.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Image, Pressable, ScrollView, StyleSheet, Text, TextInput, View, type GestureResponderEvent } from 'react-native';
import * as Haptics from 'expo-haptics';
import { LinearGradient } from 'expo-linear-gradient';
import { loadCrews, type CrawlStop, type CrewsState, type Friend } from './api';
import { OccasionRow } from './Birthday';
import PLACES from './perthPlaces';
import * as ImagePicker from 'expo-image-picker';
import { shrinkCover } from './photos';
import { EMOJIS, HANGOUTS, SESH_COLOURS } from './SeshDetails';
import CruzyIcon, { isCruzyIcon } from './CruzyIcon';
import CrawlMap from './CrawlMap';
import { walkMin } from './Crawl';
import Icon from './Icon';
import { Face } from './Parts';
import { calendarItems, clashesWith, deleteDraft, saveDraft, saveEdit, sendDraft, startDraft, useDrafts, newDraft, PLAN_LENGTH, type Draft, type Who } from './plans';
import { useSavedEvents } from './savedEvents';
import { rpc } from './session';
import type { PlanEvent } from './plans';
import type { ApiError } from './session';
import type { Frendzy } from './useFrendzy';
import { C, COLOURS, F, first, fmtTime, fmtWhen, inkOn, themed, tintGradient } from './theme';
import { km, openState, useMyPlace, type Venues } from './venues';
import type { LatLng } from './mapShared';
import type { Venue } from './api';

const SESH_MAX = 10;   // people in a private sesh, you included (enforced in the database, 0074)

const STOP_MAX = 12;
// The same kinds as the Map tab's filter, so a place is found the same way everywhere.
const KIND_CHIPS: [string, string][] = [['', 'All'], ['restaurant', 'Food'], ['cafe', 'Cafés'], ['bar', 'Bars'], ['pub', 'Pubs'], ['club', 'Clubs'], ['karaoke', 'Karaoke'], ['cinema', 'Cinemas'], ['games', 'Games'], ['open', 'Open now']];
const KIND_RE: Record<string, RegExp> = {
  restaurant: /restaurant|bistro|eatery|diner|food|pizza|burger|thai|sushi/i,
  cafe: /caf[eé]|coffee|bakery|brunch/i,
  bar: /\bbar\b|winery|distillery|brewery|cocktail|wine|lounge/i,
  pub: /\bpub\b|tavern|hotel|beer garden|inn\b/i,
  club: /night ?club|\bclub\b|disco/i,
  karaoke: /karaoke/i,
  cinema: /cinema|movie/i,
  games: /games|bowling|escape|arcade|axe|darts|billiard/i
};
const fold = (t: unknown) => String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const STEP = 72;   // one stop row and the gap under it, for dragging
const WD = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
const MON = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const QUICK: [string, number, number][] = [['Lunch', 12, 30], ['Arvo', 15, 0], ['Evening', 18, 0], ['Night', 20, 0], ['Late', 22, 30]];

// The ticket's colours in each look.
export function ticketColours(): [string, string] {
  return tintGradient();   // the Cruzy brand plum and navy with your status colour, in every look
}
function statusColour(f: Frendzy): string {
  const c = f.state && f.state.me ? f.state.me.colour : 'on';
  return COLOURS[c] || C.on;
}
function buzz() { try { Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light); } catch (e) { /* older app */ } }

/* ---------- the ticket ---------- */
export function PlanTicket({ at, title, note, tag, glow, faces, photos, onPress, children, colours }: {
  at: number; title: string; note: string; tag: string; glow: string; faces: { id: string; name: string }[]; photos: Record<string, string>; colours?: [string, string];
  onPress?: () => void; children?: React.ReactNode;
}) {
  const d = new Date(at);
  const body = (
    <LinearGradient colors={colours || tintGradient(glow)} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={[styles.ticket, { borderColor: glow, shadowColor: glow }]}>
      <View style={styles.stub}>
        <Text style={styles.stubSmall}>{WD[d.getDay()]}</Text>
        <Text style={styles.stubBig}>{d.getDate()}</Text>
        <Text style={styles.stubSmall}>{MON[d.getMonth()]}</Text>
      </View>
      <View style={styles.ticketMain}>
        <Text style={styles.pill}>{tag}</Text>
        {children || <Text style={styles.ticketTitle} numberOfLines={2}>{title}</Text>}
        <View style={styles.ticketFoot}>
          <Text style={styles.ticketNote} numberOfLines={1}>{note}</Text>
          <View style={styles.faces}>
            {faces.slice(0, 3).map((m, i) => (
              <View key={m.id} style={[styles.faceRing, i ? { marginLeft: -9 } : null]}><Face id={m.id} name={m.name} photos={photos} size={26} font={10} /></View>
            ))}
          </View>
        </View>
      </View>
      <View style={[styles.notch, styles.notchTop, { borderColor: glow }]} />
      <View style={[styles.notch, styles.notchBottom, { borderColor: glow }]} />
    </LinearGradient>
  );
  return onPress ? <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={title} style={({ pressed }) => pressed && { opacity: 0.9 }}>{body}</Pressable> : body;
}

function whoText(w: Who, crews: CrewsState | null): string {
  if (w.kind === 'all') return 'All your friends';
  if (w.kind === 'pick') return w.ids.length ? w.ids.length + ' friend' + (w.ids.length === 1 ? '' : 's') : 'Pick who comes';
  return w.kind === 'bestie' ? first(w.label) : w.label;
}

/* ---------- the planner ---------- */
export default function Planner({ f, v, draft: start, onClose, onSent, onDragging, onStep }: {
  f: Frendzy; v: Venues; draft: Draft; onClose: () => void; onSent: (seshId: string) => void; onDragging: (on: boolean) => void; onStep?: () => void;
}) {
  const [d, setD] = useState<Draft>(start);
  const [step, setStep] = useState(0);
  const [open, setOpen] = useState<string | null>(null);   // which optional row on step 1 is open
  const [pickDays, setPickDays] = useState(false);
  const [crews, setCrews] = useState<CrewsState | null>(null);
  const [picking, setPicking] = useState(d.who.kind === 'pick' && !d.who.ids.length);
  const [timeFor, setTimeFor] = useState<string | null>(null);

  const [busy, setBusy] = useState(false);
  const drafts = useDrafts();
  const events = useSavedEvents();
  const editing = !!d.edit;
  const saved = !editing && drafts.some((x) => x.id === d.id);
  const place = d.place || 'set';
  const items = calendarItems((f.state && f.state.seshes) || [], drafts, events);
  const clash = clashesWith(d.at, d.at + PLAN_LENGTH, items, d.edit ? 's' + d.edit.sesh : 'd' + d.id);
  const friends: Friend[] = (f.state && f.state.friends) || [];
  const glow = statusColour(f);

  useEffect(() => { loadCrews().then((c) => { if (c !== 'off') setCrews(c); }, () => {}); }, []);
  // Every change is kept, so leaving never loses the plan. An empty plan isn't kept.
  const change = (next: Draft) => { setD(next); if (!next.edit && (next.name.trim() || next.stops.length || saved)) saveDraft(next); };

  const name = (id: string) => (v.byId[id] ? v.byId[id].name : 'A venue');
  const pins = v.pins;
  const crawlStops: CrawlStop[] = d.stops.map((s, i) => ({ venue_id: s.venue, position: i + 1, done: false, mine: true }));
  const addStop = (id: string) => {
    if (d.stops.some((s) => s.venue === id)) return;
    // One place: picking another swaps it. A crawl: up to STOP_MAX stops.
    if (place !== 'crawl') { change({ ...d, stops: [{ venue: id, at: null }] }); return; }
    if (d.stops.length >= STOP_MAX) return;
    change({ ...d, stops: d.stops.concat({ venue: id, at: null }) });
  };
  const removeStop = (id: string) => change({ ...d, stops: d.stops.filter((s) => s.venue !== id) });

  // When: a day and a time, on a quarter hour, at least 10 minutes from now.
  const setAt = (at: number) => {
    const t = new Date(at); t.setMinutes(Math.round(t.getMinutes() / 15) * 15, 0, 0);
    const min = Date.now() + 10 * 60000;
    let ms = t.getTime(); while (ms < min) ms += 15 * 60000;
    // stop times move with the plan
    const shift = ms - d.at;
    change({ ...d, at: ms, stops: d.stops.map((s) => (s.at ? { ...s, at: s.at + shift } : s)) });
  };
  const cur = new Date(d.at);
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const days = Array.from({ length: 14 }, (_, i) => { const x = new Date(today); x.setDate(x.getDate() + i); return x; });
  const same = (a: Date, b: Date) => a.toDateString() === b.toDateString();
  // Big day choices: Tonight, Tomorrow, the coming Saturday, or any day in the next two weeks.
  const sat = days.find((x, i) => i > 1 && x.getDay() === 6) || days[2];
  const bigDays: { key: string; label: string; sub: string; day: Date | null }[] = [
    { key: 'today', label: 'Tonight', sub: 'Today', day: days[0] },
    { key: 'tmrw', label: 'Tomorrow', sub: WD[days[1].getDay()].charAt(0) + WD[days[1].getDay()].slice(1).toLowerCase() + ' ' + days[1].getDate(), day: days[1] },
    { key: 'sat', label: 'This weekend', sub: 'Sat ' + sat.getDate(), day: sat },
    { key: 'pick', label: 'Pick a day', sub: 'Next 2 weeks', day: null },
  ];
  const pickDay = (x: Date) => { const t = new Date(x); t.setHours(cur.getHours(), cur.getMinutes(), 0, 0); setAt(t.getTime()); };

  // Who
  const crewList = crews ? crews.crews.filter((c) => c.state === 'member') : [];
  const besties = crews ? crews.besties.filter((b) => b.state === 'accepted') : [];
  const me = f.state && f.state.me;
  const faces = useMemo(() => {
    const ids = d.who.kind === 'all' ? friends.map((x) => x.id) : d.who.kind === 'pick' ? d.who.ids : d.who.members;
    return ids.map((id) => friends.find((x) => x.id === id)).filter((x): x is Friend => !!x).map((x) => ({ id: x.id, name: x.name }));
  }, [d.who, friends]);
  // A private (invite-only) sesh is 10 people max, you included (Sarah, 2026-12-02). Live to all friends has no cap.
  const invitedN = d.who.kind === 'pick' ? d.who.ids.length : d.who.kind === 'all' ? 0 : d.who.members.length;
  const tooMany = invitedN > SESH_MAX - 1;
  const whoOk = (d.who.kind !== 'pick' || d.who.ids.length > 0) && !tooMany;

  // Search for a stop by name


  const green = !!(me && me.colour === 'on');
  const send = (now?: boolean) => {
    if (busy || !whoOk) return;
    setBusy(true);
    (editing ? saveEdit(d) : now ? startDraft(d, green) : sendDraft(d)).then((id) => {
      f.say(editing ? 'Changes saved. Everyone in it sees them.' : now ? "Catch-up started. It's live now." : d.who.kind === 'all' ? "Booked in. Your friends can see it and say they're in." : 'Booked in and sent to ' + whoText(d.who, crews) + '.');
      f.refresh(); onSent(id);
    }, (e: ApiError | Error) => { f.say((e && e.message) || 'That did not send. Try again.'); }).then(() => setBusy(false));
  };
  const pickCover = async () => {
    let picked: ImagePicker.ImagePickerResult;
    try { picked = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 1, allowsEditing: true, aspect: [2, 1] }); } catch (e) { f.say('That photo could not be opened. Try a different one.'); return; }
    if (picked.canceled || !picked.assets || !picked.assets[0]) return;
    try { change({ ...d, cover: await shrinkCover(picked.assets[0]) }); } catch (e) { f.say('That photo could not be used. Try a different one.'); }
  };

  const STEPS: [string, string][] = [['What', "What's the plan?"], ['When', 'When?'], ['Where', 'Where?'], ['Who', "Who's coming?"]];
  const goStep = (n: number) => { setStep(Math.max(0, Math.min(STEPS.length - 1, n))); setTimeFor(null); if (onStep) onStep(); };
  const last = step === STEPS.length - 1;

  return (
    <View style={styles.stack}>
      <View style={styles.headRow}>
        <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="Back" style={styles.round}><Icon name="back" size={18} colour={C.fg} /></Pressable>
        <Text style={[styles.draftTag, { color: editing ? C.logoBubble : C.thinking, borderColor: editing ? C.logoBubble : C.thinking }]}>{editing ? '✎ Editing your plan' : '● Draft, only you can see it'}</Text>
      </View>

      <PlanTicket colours={d.colour && SESH_COLOURS[d.colour] ? SESH_COLOURS[d.colour] : undefined} at={d.at} title={d.name || 'Name your plan'} tag={(editing ? 'EDITING · ' : 'DRAFT · ') + fmtTime(d.at)} glow={glow} faces={faces} photos={f.photos}
        note={whoText(d.who, crews) + (d.stops.length ? ' · ' + d.stops.length + ' stop' + (d.stops.length === 1 ? '' : 's') : '')}>
        <TextInput value={d.name} onChangeText={(t) => change({ ...d, name: t.slice(0, 40) })} placeholder="Name your plan" placeholderTextColor="rgba(255,255,255,0.7)"
          style={styles.ticketInput} accessibilityLabel="Name your plan" maxLength={40} testID="plan-name" />
      </PlanTicket>

      {/* Step by step (Sarah, 2026-12-17): one question per screen, the ticket above fills in as you go. */}
      <View style={styles.section}>
        <View style={styles.bars}>
          {STEPS.map(([label], i) => (
            <Pressable key={label} onPress={() => goStep(i)} style={styles.barHit} accessibilityRole="button" accessibilityLabel={'Step ' + (i + 1) + ', ' + label} accessibilityState={{ selected: i === step }} testID={'plan-step-' + i}>
              <View style={[styles.bar, { backgroundColor: i <= step ? glow : C.line }, i === step && { shadowColor: glow, shadowOpacity: 0.9, shadowRadius: 6, shadowOffset: { width: 0, height: 0 }, elevation: 3 }]} />
              <Text style={[styles.barLabel, i === step && { color: C.fg }]}>{label}</Text>
            </Pressable>
          ))}
        </View>
        <Text style={styles.stepQ}>{STEPS[step][1]}</Text>
      </View>

      {step === 0 ? <>
      {/* Step 1 (Sarah, 2026-12-17): one tap on a big tile, then plainly named optional rows. Nothing called "extras". */}
      <View style={styles.tiles}>
        {HANGOUTS.map(([k, e, label]) => {
          const on = d.hangout === k;
          return (
            <Pressable key={k} onPress={() => change({ ...d, hangout: on ? null : k })} accessibilityRole="button" accessibilityState={{ selected: on }} testID={'plan-hangout-' + k}
              style={({ pressed }) => [styles.tile, on && { borderColor: glow, backgroundColor: C.surface2, shadowColor: glow, shadowOpacity: 0.7 }, pressed && { transform: [{ scale: 0.97 }] }]}>
              {isCruzyIcon(k) ? <CruzyIcon name={k} size={34} colour={C.fg} /> : <Text style={styles.tileEmoji}>{e}</Text>}
              <Text style={styles.tileText} numberOfLines={1}>{label}</Text>
            </Pressable>
          );
        })}
      </View>

      <Text style={[styles.label, { marginTop: 4 }]}>Add if you like</Text>
      <View style={styles.optList}>
        {([
          ['name', 'name', 'Give it a name', d.name.trim() ? d.name.trim() : ''],
          ...(editing && !d.event ? [] : [['event', 'on', 'Going to an event?', d.event ? d.event.title : '']]),
          ['occasion', 'cake', 'Celebrating something?', d.occasion ? 'Added' : ''],
          ['note', 'note', 'Add a note for friends', d.about ? 'Added' : ''],
          ['look', 'look', 'Colour, emoji or photo', d.colour || d.emoji || d.cover ? 'Added' : ''],
        ] as [string, string, string, string][]).map(([k, e, label, has]) => {
          const isOpen = open === k;
          return (
            <View key={k} style={[styles.optCard, isOpen && { borderColor: glow }]}>
              <Pressable onPress={() => setOpen(isOpen ? null : k)} style={styles.optHead} accessibilityRole="button" accessibilityState={{ expanded: isOpen }} testID={'plan-opt-' + k}>
                {isCruzyIcon(e) ? <CruzyIcon name={e} size={26} colour={C.fg} /> : null}
                <Text style={[styles.optLabel, styles.grow]} numberOfLines={1}>{label}</Text>
                {has ? <Text style={[styles.optHas, { color: glow }]} numberOfLines={1}>✓ {has}</Text> : null}
                <Text style={styles.optChev}>{isOpen ? '⌃' : '⌄'}</Text>
              </Pressable>
              {isOpen && k === 'name' ? (
                <TextInput value={d.name} onChangeText={(t) => change({ ...d, name: t.slice(0, 40) })} placeholder="e.g. Friday drinks" placeholderTextColor={C.muted} autoFocus
                  style={styles.about} maxLength={40} accessibilityLabel="Name" returnKeyType="done" onSubmitEditing={() => setOpen(null)} />
              ) : null}
              {isOpen && k === 'event' ? <>
          <EventFinder glow={glow} picked={d.event || null} lock={editing}
            onPick={(e) => {
              let at = d.at;
              if (e) { const t = new Date(e.starts_at); if (e.time_to_confirm || (t.getHours() === 0 && t.getMinutes() === 0)) t.setHours(19, 0, 0, 0); if (t.getTime() > Date.now()) at = t.getTime(); }
              change({ ...d, event: e, at });
            }} />
              </> : null}
              {isOpen && k === 'occasion' ? <>
        <OccasionRow tint={glow} value={d.occasion || null} at={d.at} onChange={(k) => change({ ...d, occasion: k })} />
              </> : null}
              {isOpen && k === 'note' ? <>
      <TextInput value={d.about || ''} onChangeText={(t) => change({ ...d, about: t.slice(0, 300) })} multiline maxLength={300}
        placeholder="Add a short description (optional): what's the plan, what to bring, dress code…" placeholderTextColor={C.muted}
        style={styles.about} accessibilityLabel="Description" testID="plan-about" />

              </> : null}
              {isOpen && k === 'look' ? <>
                <View style={styles.section}>
        {d.cover ? (
          <View style={styles.coverWrap}>
            <Image source={{ uri: d.cover }} style={styles.cover} />
            <Pressable onPress={() => change({ ...d, cover: null })} style={styles.coverX} accessibilityRole="button" accessibilityLabel="Remove the cover photo"><Icon name="close" size={14} colour="#FFFFFF" /></Pressable>
          </View>
        ) : null}
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
          <Pressable onPress={() => change({ ...d, colour: null })} style={[styles.swatchRing, !d.colour && { borderColor: C.fg }]} accessibilityRole="button" accessibilityLabel="Theme colour">
            <LinearGradient colors={tintGradient(glow)} style={styles.swatch} />
          </Pressable>
          {Object.keys(SESH_COLOURS).map((k) => (
            <Pressable key={k} onPress={() => change({ ...d, colour: k })} style={[styles.swatchRing, d.colour === k && { borderColor: C.fg }]} accessibilityRole="button" accessibilityLabel={'Colour ' + k} accessibilityState={{ selected: d.colour === k }}>
              <LinearGradient colors={SESH_COLOURS[k]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.swatch} />
            </Pressable>
          ))}
        </ScrollView>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
          {EMOJIS.map((e) => (
            <Pressable key={e} onPress={() => change({ ...d, emoji: d.emoji === e ? null : e })} style={[styles.emoji, d.emoji === e && { borderColor: glow, backgroundColor: C.surface2 }]} accessibilityRole="button" accessibilityLabel={'Emoji ' + e} accessibilityState={{ selected: d.emoji === e }}>
              <Text style={{ fontSize: 20 }}>{e}</Text>
            </Pressable>
          ))}
        </ScrollView>
                  <Pressable onPress={pickCover} hitSlop={8} accessibilityRole="button" testID="plan-cover"><Text style={[styles.small, { color: C.fg, fontFamily: F.bodyBold }]}>{d.cover ? '📷 Change cover' : '📷 Add a cover photo'}</Text></Pressable>
                </View>
              </> : null}
            </View>
          );
        })}
      </View>
      </> : null}

      {step === 1 ? <>
      <View style={styles.section}>
                {d.edit && d.edit.at <= Date.now() ? <Text style={styles.small}>It started at {fmtTime(d.at)}, so the time stays. You can still change the rest.</Text> : <>
        {bigDays.map((x) => {
          const on = x.day ? same(x.day, cur) && !pickDays : pickDays;
          return (
            <Pressable key={x.label} onPress={() => { if (x.day) { setPickDays(false); pickDay(x.day); } else setPickDays(true); }} style={[styles.opt, on && { borderColor: glow, backgroundColor: C.surface2, shadowColor: glow, shadowOpacity: 0.6 }]}
              accessibilityRole="button" accessibilityState={{ selected: on }} testID={'plan-day-' + x.key}>
              <Text style={styles.optText}>{x.label}</Text>
              <Text style={styles.optSub}>{x.sub}</Text>
            </Pressable>
          );
        })}
        {pickDays ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
            {days.map((x, i) => {
              const on = same(x, cur);
              return (
                <Pressable key={i} onPress={() => pickDay(x)} style={[styles.chip, on && [styles.chipOn, { backgroundColor: glow, borderColor: glow }]]} accessibilityRole="button" accessibilityState={{ selected: on }}>
                  <Text style={[styles.chipText, on && [styles.chipTextOn, { color: inkOn(glow) }]]}>{i === 0 ? 'Tonight' : i === 1 ? 'Tmrw' : WD[x.getDay()].charAt(0) + WD[x.getDay()].slice(1).toLowerCase() + ' ' + x.getDate()}</Text>
                </Pressable>
              );
            })}
          </ScrollView>
        ) : null}
        <View style={styles.timeRow}>
          <Pressable onPress={() => setAt(d.at - 15 * 60000)} style={styles.round} accessibilityRole="button" accessibilityLabel="15 minutes earlier"><Text style={styles.stepText}>−</Text></Pressable>
          <Text style={styles.timeBig}>{fmtTime(d.at)}</Text>
          <Pressable onPress={() => setAt(d.at + 15 * 60000)} style={styles.round} accessibilityRole="button" accessibilityLabel="15 minutes later"><Text style={styles.stepText}>+</Text></Pressable>
          <Pressable onPress={() => setAt(d.at - 60 * 60000)} style={styles.mini} accessibilityRole="button" accessibilityLabel="An hour earlier"><Text style={styles.miniText}>−1 hr</Text></Pressable>
          <Pressable onPress={() => setAt(d.at + 60 * 60000)} style={styles.mini} accessibilityRole="button" accessibilityLabel="An hour later"><Text style={styles.miniText}>+1 hr</Text></Pressable>
        </View>
        {(() => {
          // Quick times on the picked day, only the ones still ahead (no "Arvo" at 5:15 pm).
          const left = QUICK.map(([label, h, m]) => { const t = new Date(d.at); t.setHours(h, m, 0, 0); return { label, t: t.getTime() }; }).filter((x) => x.t >= Date.now() + 10 * 60000);
          return left.length ? (
            <View style={styles.quickRow}>
              {left.map((x) => {
                const on = Math.abs(x.t - d.at) < 60000;
                return (
                  <Pressable key={x.label} onPress={() => setAt(x.t)} style={[styles.quick, on && [styles.chipOn, { backgroundColor: glow, borderColor: glow }]]} accessibilityRole="button" accessibilityState={{ selected: on }}>
                    <Text style={[styles.chipText, on && [styles.chipTextOn, { color: inkOn(glow) }]]}>{x.label}</Text>
                    <Text style={[styles.quickTime, on && [styles.chipTextOn, { color: inkOn(glow) }]]}>{fmtTime(x.t)}</Text>
                  </Pressable>
                );
              })}
            </View>
          ) : null;
        })()}
        </>}
        {clash.length ? (
          <View style={styles.clash} testID="plan-clash">
            <Icon name="clock" size={14} colour={C.off} />
            <Text style={styles.clashText}>Clashes with {clash.slice(0, 2).map((x) => x.title + ' at ' + fmtTime(x.start)).join(' and ')}{clash.length > 2 ? ' and more' : ''}.</Text>
          </View>
        ) : null}
      </View>

      </> : null}

      {step === 2 ? <>
      <View style={styles.section}>
                <View style={styles.seg}>
          {([['set', 'One place'], ['crawl', 'A crawl'], ['vote', 'Friends vote']] as const).map(([k, label]) => (
            <Pressable key={k} onPress={() => change({ ...d, place: k, stops: k === 'crawl' ? d.stops : d.stops.slice(0, 1) })} style={[styles.segBtn, place === k && [styles.segOn, { backgroundColor: glow }]]} accessibilityRole="button" accessibilityState={{ selected: place === k }} testID={'plan-place-' + k}>
              <Text style={[styles.segText, place === k && [styles.segTextOn, { color: inkOn(glow) }]]}>{label}</Text>
            </Pressable>
          ))}
        </View>
      </View>
      {place === 'vote' && editing ? <Text style={styles.small}>Friends vote on where to go. Add more choices from the plan's page with Suggest a place.</Text> : place === 'vote' ? (
        <View style={styles.section}>
          <Text style={styles.label}>Shortlist a few places (optional)</Text>
          <Text style={styles.small}>Friends vote on these once it's sent. Leave it empty and they vote on spots nearby.</Text>
          {(d.shortlist || []).length ? (
            <View style={styles.pickWrap}>
              {(d.shortlist || []).map((id) => (
                <Pressable key={id} onPress={() => change({ ...d, shortlist: (d.shortlist || []).filter((x) => x !== id) })} style={[styles.chip, { borderColor: glow }]} accessibilityRole="button" accessibilityLabel={'Take ' + name(id) + ' off the shortlist'}>
                  <Text style={styles.chipText} numberOfLines={1}>{name(id)}  ✕</Text>
                </Pressable>
              ))}
            </View>
          ) : null}
          {(d.shortlist || []).length < 6 ? (
            <VenueFinder v={v} glow={glow} exclude={d.shortlist || []} after={null} addLabel="Shortlist"
              onPick={(id) => change({ ...d, shortlist: (d.shortlist || []).concat(id).slice(0, 6) })} />
          ) : <Text style={styles.small}>That's 6, the most for one vote.</Text>}
        </View>
      ) : (
        <>
          {d.stops.length ? (
            <View style={styles.section}>
              <View style={styles.between}><Text style={styles.label}>{d.stops.length > 1 ? 'Your stops' : 'The place'}</Text>{d.stops.length > 1 ? <Text style={styles.small}>Hold a stop, then drag</Text> : null}</View>
              <StopList d={d} name={name} pins={pins} glow={glow} timeFor={timeFor} onTimeFor={setTimeFor} onDragging={onDragging}
                onOrder={(stops) => change({ ...d, stops })} onRemove={removeStop}
                onTime={(venue, at) => change({ ...d, stops: d.stops.map((st) => (st.venue === venue ? { ...st, at } : st)) })} />
            </View>
          ) : null}
          {place === 'crawl' && d.stops.length < STOP_MAX || place !== 'crawl' ? (
            <View style={styles.section}>
              <Text style={styles.label}>{place !== 'crawl' ? (d.stops.length ? 'Pick a different place' : 'Pick the place') : d.stops.length ? 'Add the next stop' : 'Pick the first stop'}</Text>
              <VenueFinder v={v} glow={glow} exclude={d.stops.map((x) => x.venue)} after={d.stops.length ? d.stops[d.stops.length - 1].venue : null} onPick={addStop}
                map={place === 'crawl' ? <CrawlMap tint={glow} stops={crawlStops} v={v} meName={me ? me.name : ''} canAdd={d.stops.length < STOP_MAX} onVenue={() => {}} onAdd={addStop} /> : undefined} />
            </View>
          ) : <Text style={styles.small}>That's the most stops a plan can have.</Text>}
        </>
      )}

      </> : null}

      {step === 3 ? <>
      <View style={styles.section}>
                <Text style={styles.small}>Invite only: just the friends you pick see it, 10 people max including you. Make it live to all your friends for no limit.</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
          <Pressable onPress={() => { if (d.who.kind !== 'pick') change({ ...d, who: { kind: 'pick', ids: [] } }); setPicking(true); }} style={[styles.chip, d.who.kind === 'pick' && [styles.chipOn, { backgroundColor: glow, borderColor: glow }]]} accessibilityRole="button">
            <Text style={[styles.chipText, d.who.kind === 'pick' && [styles.chipTextOn, { color: inkOn(glow) }]]}>{d.who.kind === 'pick' && d.who.ids.length ? 'Picked ' + d.who.ids.length + ' of ' + (SESH_MAX - 1) : 'Pick friends (10 max)'}</Text>
          </Pressable>
          {crewList.map((c) => {
            const on = d.who.kind === 'crew' && d.who.id === c.id;
            const members = c.members.filter((m) => m.state === 'member' && (!me || m.id !== me.id)).map((m) => m.id);
            return (
              <Pressable key={c.id} onPress={() => { change({ ...d, who: { kind: 'crew', id: c.id, label: c.name, members } }); setPicking(false); }} style={[styles.chip, on && [styles.chipOn, { backgroundColor: glow, borderColor: glow }]]} accessibilityRole="button">
                <Text style={[styles.chipText, on && [styles.chipTextOn, { color: inkOn(glow) }]]}>{c.name}</Text>
              </Pressable>
            );
          })}
          {besties.map((b) => {
            const on = d.who.kind === 'bestie' && d.who.id === b.id;
            return (
              <Pressable key={b.id} onPress={() => { change({ ...d, who: { kind: 'bestie', id: b.id, label: b.name, members: [b.id] } }); setPicking(false); }} style={[styles.chip, on && [styles.chipOn, { backgroundColor: glow, borderColor: glow }]]} accessibilityRole="button">
                <Text style={[styles.chipText, on && [styles.chipTextOn, { color: inkOn(glow) }]]}>{first(b.name)}</Text>
              </Pressable>
            );
          })}
          <Pressable onPress={() => { change({ ...d, who: { kind: 'all' } }); setPicking(false); }} style={[styles.chip, d.who.kind === 'all' && [styles.chipOn, { backgroundColor: glow, borderColor: glow }]]} accessibilityRole="button" testID="plan-live-all">
            <Text style={[styles.chipText, d.who.kind === 'all' && [styles.chipTextOn, { color: inkOn(glow) }]]}>🌐 Live to all friends</Text>
          </Pressable>
        </ScrollView>
        {d.who.kind === 'pick' && picking ? (
          <View style={styles.pickWrap}>
            {friends.map((fr) => {
              const ids = d.who.kind === 'pick' ? d.who.ids : [];
              const on = ids.indexOf(fr.id) >= 0;
              return (
                <Pressable key={fr.id} onPress={() => { if (!on && ids.length >= SESH_MAX - 1) { f.say('A private catch-up is 10 max, you included. Make it live to all friends for more.'); return; } change({ ...d, who: { kind: 'pick', ids: on ? ids.filter((x) => x !== fr.id) : ids.concat(fr.id) } }); }}
                  style={[styles.pickFace, on && { borderColor: glow }]} accessibilityRole="button" accessibilityState={{ selected: on }} accessibilityLabel={fr.name}>
                  <Face id={fr.id} name={fr.name} photos={f.photos} size={40} font={14} />
                  <Text style={styles.pickName} numberOfLines={1}>{first(fr.name)}</Text>
                </Pressable>
              );
            })}
            {!friends.length ? <Text style={styles.small}>Add some friends first.</Text> : null}
          </View>
        ) : null}
      </View>

      {editing ? (
        <Pressable onPress={() => send()} disabled={busy || !whoOk} accessibilityRole="button" testID="plan-send"
          style={({ pressed }) => [styles.go, { backgroundColor: glow }, (busy || !whoOk) && { opacity: 0.5 }, pressed && { transform: [{ scale: 0.98 }] }]}>
          <Text style={[styles.goText, { color: inkOn(glow) }]}>{busy ? 'Saving...' : !whoOk ? (tooMany ? '10 max for a private catch-up' : 'Pick at least one friend') : 'Save changes'}</Text>
        </Pressable>
      ) : (
        <View style={styles.row}>
          <Pressable onPress={() => send(true)} disabled={busy || !whoOk} accessibilityRole="button" testID="plan-start"
            style={({ pressed }) => [styles.go, styles.grow, { backgroundColor: C.on }, (busy || !whoOk) && { opacity: 0.5 }, pressed && { transform: [{ scale: 0.98 }] }]}>
            <Text style={[styles.goText, { color: '#04210F' }]}>{busy ? 'One sec...' : 'Start now'}</Text>
            <Text style={[styles.goSub, { color: '#04210F' }]}>{green ? 'Goes live straight away' : 'Turns you green'}</Text>
          </Pressable>
          <Pressable onPress={() => send(false)} disabled={busy || !whoOk} accessibilityRole="button" testID="plan-send"
            style={({ pressed }) => [styles.go, styles.grow, { backgroundColor: 'transparent', borderWidth: 2, borderColor: glow }, (busy || !whoOk) && { opacity: 0.5 }, pressed && { transform: [{ scale: 0.98 }] }]}>
            <Text style={[styles.goText, { color: C.fg }]}>{busy ? 'One sec...' : 'Book it in'}</Text>
            <Text style={[styles.goSub, { color: C.muted }]}>{fmtTime(d.at) + ', ' + (same(new Date(d.at), new Date()) ? 'today' : WD[new Date(d.at).getDay()].charAt(0) + WD[new Date(d.at).getDay()].slice(1).toLowerCase() + ' ' + new Date(d.at).getDate())}</Text>
          </Pressable>
        </View>
      )}
      {!whoOk ? <Text style={styles.small}>{tooMany ? 'A private catch-up is 10 max, you included. Pick fewer, or make it live to all friends.' : 'Pick at least one friend first.'}</Text> : null}
      {editing ? null : <View style={styles.row}>
        <Pressable onPress={() => { saveDraft(d); f.say('Draft saved. Only you can see it.'); onClose(); }} style={[styles.ghost, styles.grow]} accessibilityRole="button" testID="plan-save">
          <Text style={styles.ghostText}>Save draft</Text>
        </Pressable>
        {saved ? (
          <Pressable onPress={() => { deleteDraft(d.id); f.say('Draft deleted.'); onClose(); }} style={[styles.ghost, styles.grow]} accessibilityRole="button">
            <Text style={[styles.ghostText, { color: C.off }]}>Delete draft</Text>
          </Pressable>
        ) : null}
      </View>}
      </> : null}

      {!last ? (
        <View style={styles.row}>
          {step > 0 ? (
            <Pressable onPress={() => goStep(step - 1)} style={[styles.ghost, styles.grow]} accessibilityRole="button" testID="plan-back"><Text style={styles.ghostText}>Back</Text></Pressable>
          ) : null}
          <Pressable onPress={() => goStep(step + 1)} accessibilityRole="button" testID="plan-next"
            style={({ pressed }) => [styles.go, { flex: 2, backgroundColor: glow, shadowColor: glow, shadowOpacity: 0.7, shadowRadius: 12, shadowOffset: { width: 0, height: 0 }, elevation: 5 }, pressed && { transform: [{ scale: 0.98 }] }]}>
            <Text style={[styles.goText, { color: inkOn(glow) }]}>Next</Text>
          </Pressable>
        </View>
      ) : (
        <Pressable onPress={() => goStep(step - 1)} style={styles.ghost} accessibilityRole="button" testID="plan-back"><Text style={styles.ghostText}>Back</Text></Pressable>
      )}
      <View style={{ height: 90 }} />
    </View>
  );
}


/* ---------- finding a place: search by name, filter by kind, nearest first, tap to add ---------- */
// Used by the planner and by "Suggest a place" in a sesh. map: an optional map shown under the Map button.
// Events search, its own section (Sarah, 2026-11-30: events are separate from venues). Picking one sets the time to
// the event's start and puts the event and its ticket link in the sesh chat. Listings come from api_events (real only).
let eventCache: PlanEvent[] | null = null;
function EventFinder({ glow, picked, lock, onPick }: { glow: string; picked: PlanEvent | null; lock?: boolean; onPick: (e: PlanEvent | null) => void }) {
  const [list, setList] = useState<PlanEvent[] | null>(eventCache);
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [more, setMore] = useState(false);
  useEffect(() => { if (open && !eventCache) rpc<PlanEvent[]>('api_events').then((r) => { eventCache = (r || []).filter((e) => new Date(e.ends_at).getTime() > Date.now()); setList(eventCache); }, () => setList([])); }, [open]);
  if (picked) return (
    <View style={[styles.evCard, { borderColor: glow }]}>
      <Text style={{ fontSize: 22 }}>🎟</Text>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={styles.evTitle} numberOfLines={1}>{picked.title}</Text>
        <Text style={styles.small} numberOfLines={1}>{picked.place}{picked.place ? ' · ' : ''}{picked.time_to_confirm ? 'Time to confirm' : fmtWhen(new Date(picked.starts_at).getTime())}</Text>
      </View>
      {lock ? null : <Pressable onPress={() => onPick(null)} hitSlop={10} accessibilityRole="button" accessibilityLabel="Remove the event" testID="plan-event-x"><Text style={styles.evX}>✕</Text></Pressable>}
    </View>
  );
  if (!open) return (
    <Pressable onPress={() => setOpen(true)} style={styles.evOpen} accessibilityRole="button" testID="plan-event-open">
      <Icon name="search" size={16} colour={C.muted} /><Text style={styles.small}>Search gigs, comedy, festivals…</Text>
    </Pressable>
  );
  const f = fold(q.trim());
  const hits = (list || []).filter((e) => !f || fold(e.title + ' ' + e.place + ' ' + e.kind).includes(f));
  return (
    <View style={{ gap: 8 }}>
      <View style={styles.evOpen}>
        <Icon name="search" size={16} colour={C.muted} />
        <TextInput value={q} onChangeText={setQ} autoFocus placeholder="Search events by name or place" placeholderTextColor={C.muted} style={styles.evInput} testID="plan-event-search" />
        <Pressable onPress={() => { setOpen(false); setQ(''); }} hitSlop={10} accessibilityRole="button" accessibilityLabel="Close event search"><Text style={styles.evX}>✕</Text></Pressable>
      </View>
      {list === null ? <Text style={styles.small}>Loading events…</Text> : !hits.length ? <Text style={styles.small}>{q ? 'No events match that.' : 'No events listed right now.'}</Text> : null}
      {hits.slice(0, more ? 30 : 5).map((e) => (
        <Pressable key={e.id} onPress={() => { onPick(e); setOpen(false); setQ(''); }} style={styles.evRow} accessibilityRole="button" testID={'plan-event-' + e.id}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.evTitle} numberOfLines={1}>{e.title}</Text>
            <Text style={styles.small} numberOfLines={1}>{e.kind} · {e.place} · {e.time_to_confirm ? 'time to confirm' : fmtWhen(new Date(e.starts_at).getTime())}</Text>
          </View>
          <View style={[styles.addPill, { backgroundColor: glow }]}><Text style={styles.addPillText}>Pick</Text></View>
        </Pressable>
      ))}
      {hits.length > 5 && !more ? <Pressable onPress={() => setMore(true)} style={styles.moreBtn} accessibilityRole="button"><Text style={styles.small}>Show more</Text></Pressable> : null}
    </View>
  );
}

export function VenueFinder({ v, glow, exclude, after, onPick, map, addLabel, quiet }: {
  v: Venues; glow: string; exclude: string[]; after: string | null; onPick: (id: string) => void; map?: React.ReactNode; addLabel?: string;
  quiet?: boolean;   // list venues only once you search, pick a type or pick a suburb (the catch-up page already lists close ones)
}) {
  const [query, setQuery] = useState('');
  const [near, setNear] = useState<[string, number, number] | null>(null);   // a suburb picked from the search
  const [kind, setKind] = useState('');
  const [more, setMore] = useState(false);
  const [showMap, setShowMap] = useState(false);
  const here = useMyPlace(false);
  const pins = v.pins;
  const d = { stops: exclude.map((venue) => ({ venue })) };
  const lastStop = after && pins ? pins[after] : null;
  // Places to add: matching the search (name or kind, any word) and the kind chip, nearest first. "Nearest" is from
  // the last stop on the plan (so a crawl stays walkable), else from you, else the list's own order.
  const words = fold(query).split(' ').filter(Boolean);
  // A suburb or town by name (Sarah, 2026-12-17: search by suburb too): "Joondalup" offers "Places near Joondalup".
  const qf = fold(query);
  const suburb = qf.length >= 3 && !near ? suburbFor(qf) : null;
  const from: LatLng | null = near ? [near[1], near[2]] : lastStop || here;
  const real = v.list.filter((x) => !x.is_example);
  const pool = real.length ? real : v.list;
  const kindOk = (x: Venue) => !kind || (KIND_RE[kind] ? KIND_RE[kind].test(x.kind || '') : !!(openState(x) && (openState(x) as any).open));
  const matches = pool.filter((x) => {
    if (d.stops.some((s) => s.venue === x.id) || !kindOk(x)) return false;
    if (!words.length || near) return true;
    const t = ' ' + fold(x.name + ' ' + (x.kind || ''));
    return words.every((w) => t.indexOf(' ' + w) >= 0);
  }).map((x) => ({ x, km: from && pins && pins[x.id] ? km(from, pins[x.id]) : null }));
  matches.sort((a, b) => {
    if (words.length) { const q0 = fold(query), sa = fold(a.x.name).indexOf(q0) === 0 ? 0 : 1, sb = fold(b.x.name).indexOf(q0) === 0 ? 0 : 1; if (sa !== sb) return sa - sb; }
    return (a.km === null ? 1e9 : a.km) - (b.km === null ? 1e9 : b.km);
  });
  // Near a suburb: only places within 5 km of it.
  const list = near ? matches.filter((m) => m.km !== null && m.km <= 5) : matches;
  const hits = quiet && !words.length && !kind && !near ? [] : list.slice(0, more ? 24 : 6);
  const pickSuburb = (p: [string, number, number]) => { setNear(p); setQuery(''); setMore(false); };
  return (
    <>
              <View style={styles.row}>
                <View style={[styles.search, styles.grow]}>
                  <Icon name="search" size={16} colour={C.muted} />
                  <TextInput value={query} onChangeText={(t) => { setQuery(t); setMore(false); }} placeholder="Search by name, suburb or type" placeholderTextColor={C.muted} style={styles.input}
                    autoCorrect={false} autoCapitalize="none" returnKeyType="search" accessibilityLabel="Search venues by name, suburb or type" testID="plan-search"
                    onSubmitEditing={() => { if (suburb && !matches.length) pickSuburb(suburb); }} />
                  {query ? <Pressable onPress={() => setQuery('')} hitSlop={10} accessibilityRole="button" accessibilityLabel="Clear search"><Icon name="close" size={14} colour={C.muted} /></Pressable> : null}
                </View>
                {map ? <Pressable onPress={() => setShowMap((m) => !m)} style={[styles.mapBtn, showMap && { backgroundColor: glow, borderColor: glow }]} accessibilityRole="button" accessibilityState={{ selected: showMap }} accessibilityLabel={showMap ? 'Hide the map' : 'Show the map'} testID="plan-map-toggle">
                  <Icon name="map" size={18} colour={showMap ? inkOn(glow) : C.fg} />
                </Pressable> : null}
              </View>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips} keyboardShouldPersistTaps="handled">
                {KIND_CHIPS.map(([k, label]) => (
                  <Pressable key={k || 'all'} onPress={() => { setKind(k); setMore(false); }} style={[styles.chip, kind === k && [styles.chipOn, { backgroundColor: glow, borderColor: glow }]]} accessibilityRole="button" accessibilityState={{ selected: kind === k }} testID={'plan-kind-' + (k || 'all')}>
                    <Text style={[styles.chipText, kind === k && [styles.chipTextOn, { color: inkOn(glow) }]]}>{label}</Text>
                  </Pressable>
                ))}
              </ScrollView>
              {near ? (
                <Pressable onPress={() => setNear(null)} style={[styles.chip, styles.chipOn, { backgroundColor: glow, borderColor: glow }, { alignSelf: 'flex-start' }]} accessibilityRole="button" accessibilityLabel={'Stop showing places near ' + placeLabel(near[0])} testID="plan-near-clear">
                  <Text style={[styles.chipText, styles.chipTextOn, { color: inkOn(glow) }]}>📍 Near {placeLabel(near[0])}  ✕</Text>
                </Pressable>
              ) : null}
              {suburb ? (
                <Pressable onPress={() => pickSuburb(suburb)} style={({ pressed }) => [styles.hit, { borderColor: glow }, pressed && { opacity: 0.8 }]} accessibilityRole="button" testID="plan-near">
                  <Icon name="map" size={16} colour={glow} />
                  <Text style={[styles.stopName, styles.grow]} numberOfLines={1}>Places near {placeLabel(suburb[0])}</Text>
                </Pressable>
              ) : null}
              {showMap ? map : null}
              {hits.map(({ x, km: dist }) => (
                <Pressable key={x.id} onPress={() => { onPick(x.id); setQuery(''); setMore(false); }} style={({ pressed }) => [styles.hit, pressed && { borderColor: glow }]} accessibilityRole="button" accessibilityLabel={'Add ' + x.name} testID={'plan-add-' + x.id}>
                  <View style={styles.grow}>
                    <Text style={styles.stopName} numberOfLines={1}>{x.name}</Text>
                    <Text style={styles.small} numberOfLines={1}>{[x.kind || 'Venue', dist !== null ? (dist < 1 ? Math.round(dist * 1000 / 50) * 50 + ' m' : dist.toFixed(1) + ' km') + (near ? ' from ' + placeLabel(near[0]) : lastStop ? ' from the last stop' : ' away') : ''].filter(Boolean).join(' · ')}</Text>
                  </View>
                  <View style={[styles.addPill, { backgroundColor: glow }]}><Text style={styles.addPillText}>{addLabel || '+ Add'}</Text></View>
                </Pressable>
              ))}
              {!hits.length && !(quiet && !words.length && !kind && !near) && !suburb ? <Text style={styles.small}>{words.length ? 'No venue called that' + (kind ? ' in ' + (KIND_CHIPS.filter((c) => c[0] === kind)[0] || ['', ''])[1].toLowerCase() : '') + '. Try another word.' : 'No venues of that kind yet.'}</Text> : null}
              {!more && hits.length && list.length > hits.length ? (
                <Pressable onPress={() => setMore(true)} style={styles.moreBtn} accessibilityRole="button"><Text style={styles.ghostText}>Show more</Text></Pressable>
              ) : null}
    </>
  );
}

// Suburbs and towns (the Map tab's list): exact name first, else the first that starts with what's typed.
const placeLabel = (n: string) => n.replace(/, [A-Z]{2,3}$/, '');
let placeKeys: string[] | null = null;
function suburbFor(q: string): [string, number, number] | null {
  if (!placeKeys) placeKeys = PLACES.map((p) => fold(placeLabel(p[0])));
  const keys = placeKeys;
  let i = keys.indexOf(q);
  if (i < 0) i = keys.findIndex((k) => k.indexOf(q) === 0);
  return i >= 0 ? PLACES[i] : null;
}

/* ---------- the stops, in order, with hold and drag ---------- */
function moved<T>(l: T[], from: number, to: number): T[] {
  const c = l.slice(); const [x] = c.splice(from, 1); c.splice(to, 0, x); return c;
}
function StopList({ d, name, pins, glow, timeFor, onTimeFor, onDragging, onOrder, onRemove, onTime }: {
  d: Draft; name: (id: string) => string; pins: Venues['pins']; glow: string; timeFor: string | null;
  onTimeFor: (id: string | null) => void; onDragging: (on: boolean) => void;
  onOrder: (stops: Draft['stops']) => void; onRemove: (id: string) => void; onTime: (venue: string, at: number | null) => void;
}) {
  const [drag, setDrag] = useState<{ from: number; dy: number } | null>(null);
  const ref = useRef<{ from: number; startY: number; granted: boolean } | null>(null);
  const n = d.stops.length;
  const to = drag ? Math.max(0, Math.min(n - 1, drag.from + Math.round(drag.dy / STEP))) : 0;
  const shown = drag ? moved(d.stops, drag.from, to) : d.stops;

  const lift = (i: number, e: GestureResponderEvent) => {
    ref.current = { from: i, startY: e.nativeEvent.pageY, granted: false };
    setDrag({ from: i, dy: 0 }); onTimeFor(null); onDragging(true); buzz();
  };
  const finish = (commit: boolean) => {
    const r = ref.current; ref.current = null;
    if (r && commit && drag) { const t = Math.max(0, Math.min(n - 1, r.from + Math.round(drag.dy / STEP))); if (t !== r.from) onOrder(moved(d.stops, r.from, t)); }
    setDrag(null); onDragging(false);
  };

  return (
    <View
      style={styles.line}
      onMoveShouldSetResponderCapture={() => !!ref.current}
      onStartShouldSetResponderCapture={() => !!ref.current}
      onResponderGrant={() => { if (ref.current) ref.current.granted = true; return true; /* true: the scroll view can't take the touch away (Android) */ }}
      onResponderMove={(e) => { const r = ref.current; if (r) setDrag({ from: r.from, dy: e.nativeEvent.pageY - r.startY }); }}
      onResponderRelease={() => finish(true)}
      onResponderTerminate={() => finish(true)}
      onResponderTerminationRequest={() => false}
    >
      <View style={styles.rail} />
      {shown.map((s, i) => {
        const isDrag = !!drag && s.venue === d.stops[drag.from].venue;
        const shift = isDrag && drag ? drag.from * STEP + drag.dy - to * STEP : 0;
        const prev = i ? shown[i - 1] : null;
        const a = prev && pins ? pins[prev.venue] : null, b = pins ? pins[s.venue] : null;
        const walk = a && b ? walkMin(km(a, b)) + ' min walk from stop ' + i : i ? '' : 'First stop';
        const open = timeFor === s.venue;
        const at = s.at || d.at + i * 90 * 60000;
        return (
          <View key={s.venue} style={[styles.stopWrap, isDrag && { zIndex: 5, transform: [{ translateY: shift }, { rotate: '-1.5deg' }] }]}>
            <View style={[styles.dot, { borderColor: glow }]} />
            <Pressable
              onLongPress={(e) => lift(d.stops.findIndex((x) => x.venue === s.venue), e)}
              delayLongPress={250}
              onPressOut={() => setTimeout(() => { if (ref.current && !ref.current.granted) finish(false); }, 60)}
              style={[styles.stop, isDrag && { borderColor: glow, elevation: 8, shadowOpacity: 0.3 }]}
              accessibilityRole="button" accessibilityLabel={'Stop ' + (i + 1) + ', ' + name(s.venue) + '. Hold and drag to move.'}
            >
              <View style={styles.grip}><View style={styles.gripLine} /><View style={styles.gripLine} /><View style={styles.gripLine} /></View>
              <View style={styles.grow}>
                <Text style={styles.stopName} numberOfLines={1}>{name(s.venue)}</Text>
                <Text style={styles.small} numberOfLines={1}>{isDrag ? 'Drag to move' : walk}</Text>
              </View>
              <Pressable onPress={() => onTimeFor(open ? null : s.venue)} hitSlop={8} accessibilityRole="button" accessibilityLabel={s.at ? 'Time ' + fmtTime(s.at) + ', change' : 'Add a time'}>
                <Text style={[styles.stopTime, !s.at && { color: C.muted }]}>{s.at ? fmtTime(s.at) : '+ time'}</Text>
              </Pressable>
              <Pressable onPress={() => onRemove(s.venue)} hitSlop={8} style={styles.x} accessibilityRole="button" accessibilityLabel={'Remove ' + name(s.venue)}>
                <Icon name="close" size={14} colour={C.muted} />
              </Pressable>
            </Pressable>
            {open ? (
              <View style={styles.timeEdit}>
                <Pressable onPress={() => onTime(s.venue, at - 15 * 60000)} style={styles.round} accessibilityRole="button" accessibilityLabel="Earlier"><Text style={styles.stepText}>−</Text></Pressable>
                <Text style={styles.timeMid}>{fmtTime(at)}</Text>
                <Pressable onPress={() => onTime(s.venue, at + 15 * 60000)} style={styles.round} accessibilityRole="button" accessibilityLabel="Later"><Text style={styles.stepText}>+</Text></Pressable>
                <Pressable onPress={() => { onTime(s.venue, at); onTimeFor(null); }} style={styles.mini} accessibilityRole="button"><Text style={styles.miniText}>Done</Text></Pressable>
                {s.at ? <Pressable onPress={() => { onTime(s.venue, null); onTimeFor(null); }} style={styles.mini} accessibilityRole="button"><Text style={styles.miniText}>No time</Text></Pressable> : null}
              </View>
            ) : null}
          </View>
        );
      })}
    </View>
  );
}

export { newDraft };

const styles = themed(() => StyleSheet.create({
  stack: { gap: 16 },
  section: { gap: 10 },
  row: { flexDirection: 'row', gap: 10 },
  between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  grow: { flex: 1, minWidth: 0 },
  headRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  h1: { fontFamily: F.display, fontSize: 26, color: C.fg },
  round: { width: 40, height: 40, borderRadius: 20, borderWidth: 1, borderColor: C.line, backgroundColor: C.surface, alignItems: 'center', justifyContent: 'center' },
  stepText: { fontFamily: F.bodyBold, fontSize: 20, color: C.fg, marginTop: -2 },
  draftTag: { fontFamily: F.bodyBold, fontSize: 12, borderWidth: 1, borderRadius: 14, paddingHorizontal: 10, paddingVertical: 4, overflow: 'hidden' },
  label: { fontFamily: F.bodyBold, fontSize: 12, letterSpacing: 1, color: C.muted, textTransform: 'uppercase' },
  small: { fontFamily: F.body, fontSize: 12, color: C.muted },
  ticket: { flexDirection: 'row', borderRadius: 22, borderWidth: 1.5, minHeight: 116, shadowOpacity: 0.5, shadowRadius: 14, shadowOffset: { width: 0, height: 0 }, elevation: 6 },
  stub: { width: 70, alignItems: 'center', justifyContent: 'center', borderRightWidth: 2, borderStyle: 'dashed', borderColor: 'rgba(255,255,255,0.55)', paddingVertical: 14 },
  stubSmall: { fontFamily: F.bodyBold, fontSize: 11, letterSpacing: 1.2, color: '#FFFFFF' },
  stubBig: { fontFamily: F.display, fontSize: 32, color: '#FFFFFF', lineHeight: 38 },
  ticketMain: { flex: 1, padding: 14, gap: 6, minWidth: 0 },
  pill: { alignSelf: 'flex-start', fontFamily: F.bodyBold, fontSize: 10, letterSpacing: 0.8, color: '#FFFFFF', backgroundColor: 'rgba(0,0,0,0.25)', borderRadius: 10, paddingHorizontal: 8, paddingVertical: 3, overflow: 'hidden' },
  ticketTitle: { fontFamily: F.display, fontSize: 21, color: '#FFFFFF' },
  ticketInput: { fontFamily: F.display, fontSize: 21, color: '#FFFFFF', padding: 0 },
  ticketFoot: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  ticketNote: { flex: 1, fontFamily: F.bodyMid, fontSize: 12, color: '#FFFFFF' },
  faces: { flexDirection: 'row' },
  faceRing: { borderWidth: 2, borderColor: '#FFFFFF', borderRadius: 15 },
  notch: { position: 'absolute', left: 61, width: 18, height: 18, borderRadius: 9, backgroundColor: C.bg, borderWidth: 1.5 },
  notchTop: { top: -10 },
  notchBottom: { bottom: -10 },
  chips: { gap: 8, paddingRight: 8 },
  chip: { minHeight: 34, paddingHorizontal: 13, borderRadius: 17, borderWidth: 1, borderColor: C.line, backgroundColor: C.surface, alignItems: 'center', justifyContent: 'center' },
  chipOn: { backgroundColor: C.accent, borderColor: C.accent },
  chipText: { fontFamily: F.bodyBold, fontSize: 13, color: C.fg },
  chipTextOn: { color: C.accentInk },
  timeRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  timeBig: { fontFamily: F.display, fontSize: 22, color: C.fg, minWidth: 92, textAlign: 'center' },
  quickRow: { flexDirection: 'row', gap: 8 },
  quick: { flex: 1, minHeight: 46, borderRadius: 14, borderWidth: 1, borderColor: C.line, backgroundColor: C.surface, alignItems: 'center', justifyContent: 'center' },
  quickTime: { fontFamily: F.body, fontSize: 11, color: C.muted },
  mini: { minHeight: 30, paddingHorizontal: 10, borderRadius: 15, borderWidth: 1, borderColor: C.line, alignItems: 'center', justifyContent: 'center' },
  miniText: { fontFamily: F.bodyBold, fontSize: 12, color: C.fg },
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44, paddingHorizontal: 14, borderRadius: 22, borderWidth: 1, borderColor: C.line, backgroundColor: C.surface },
  input: { flex: 1, fontFamily: F.body, fontSize: 15, color: C.fg, paddingVertical: 6 },
  hit: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12, borderRadius: 16, borderWidth: 1, borderColor: C.line, backgroundColor: C.surface },
  mapBtn: { width: 44, height: 44, borderRadius: 22, borderWidth: 1, borderColor: C.line, backgroundColor: C.surface, alignItems: 'center', justifyContent: 'center' },
  addPill: { paddingHorizontal: 14, minHeight: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
  addPillText: { fontFamily: F.bodyBold, fontSize: 13, color: '#FFFFFF' },
  about: { minHeight: 64, maxHeight: 140, padding: 14, borderRadius: 16, borderWidth: 1, borderColor: C.line, backgroundColor: C.surface, fontFamily: F.body, fontSize: 15, lineHeight: 21, color: C.fg, textAlignVertical: 'top' },
  evCard: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12, borderRadius: 16, borderWidth: 1.5, backgroundColor: C.surface },
  evOpen: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 46, paddingHorizontal: 14, borderRadius: 23, borderWidth: 1, borderColor: C.line, backgroundColor: C.surface },
  evInput: { flex: 1, fontFamily: F.body, fontSize: 15, color: C.fg, paddingVertical: 8 },
  evRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: C.line },
  evTitle: { fontFamily: F.bodyBold, fontSize: 15, color: C.fg },
  evX: { fontFamily: F.bodyBold, fontSize: 16, color: C.muted, paddingHorizontal: 4 },
  moreBtn: { alignSelf: 'center', paddingHorizontal: 16, minHeight: 40, justifyContent: 'center' },
  addText: { fontFamily: F.bodyBold, fontSize: 13 },
  line: { paddingLeft: 30 },
  rail: { position: 'absolute', left: 10, top: 20, bottom: 20, width: 3, borderRadius: 2, backgroundColor: C.line },
  stopWrap: { marginBottom: STEP - 62 },
  dot: { position: 'absolute', left: -26, top: 24, width: 14, height: 14, borderRadius: 7, borderWidth: 3, backgroundColor: C.bg },
  stop: { height: 62, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, borderRadius: 18, borderWidth: 1, borderColor: C.line, backgroundColor: C.dark ? '#141519' : C.surface, shadowColor: '#000', shadowOffset: { width: 0, height: 8 }, shadowRadius: 12, shadowOpacity: 0 },
  grip: { gap: 3 },
  gripLine: { width: 13, height: 2, borderRadius: 1, backgroundColor: C.muted },
  stopName: { fontFamily: F.bodyBold, fontSize: 15, color: C.fg },
  stopTime: { fontFamily: F.bodyBold, fontSize: 13, color: C.fg },
  x: { width: 24, height: 24, alignItems: 'center', justifyContent: 'center' },
  timeEdit: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingTop: 8, paddingBottom: 4, flexWrap: 'wrap' },
  timeMid: { fontFamily: F.bodyBold, fontSize: 16, color: C.fg, minWidth: 74, textAlign: 'center' },
  pickWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  pickFace: { width: 64, alignItems: 'center', gap: 4, padding: 6, borderRadius: 16, borderWidth: 2, borderColor: 'transparent' },
  pickName: { fontFamily: F.bodyMid, fontSize: 11, color: C.fg },
  go: { minHeight: 52, borderRadius: 26, backgroundColor: C.accent, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16 },
  goText: { fontFamily: F.bodyBold, fontSize: 16, color: C.accentInk },
  ghost: { minHeight: 46, borderRadius: 23, borderWidth: 1, borderColor: C.line, alignItems: 'center', justifyContent: 'center' },
  ghostText: { fontFamily: F.bodyBold, fontSize: 14, color: C.fg },
  seg: { flexDirection: 'row', padding: 3, borderRadius: 20, borderWidth: 1, borderColor: C.line, backgroundColor: C.surface },
  segBtn: { flex: 1, minHeight: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
  segOn: { backgroundColor: C.accent },
  segText: { fontFamily: F.bodyBold, fontSize: 13, color: C.fg },
  segTextOn: { color: C.accentInk },
  bars: { flexDirection: 'row', gap: 6 },
  barHit: { flex: 1, gap: 5, paddingTop: 4 },
  bar: { height: 5, borderRadius: 3 },
  barLabel: { fontFamily: F.bodyBold, fontSize: 11, letterSpacing: 0.6, color: C.muted, textTransform: 'uppercase' },
  stepQ: { fontFamily: F.display, fontSize: 30, color: C.fg },
  opt: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 56, paddingHorizontal: 18, borderRadius: 18, borderWidth: 1.5, borderColor: C.line, backgroundColor: C.surface, shadowOffset: { width: 0, height: 0 }, shadowRadius: 10, shadowOpacity: 0 },
  optText: { fontFamily: F.bodyBold, fontSize: 17, color: C.fg },
  optSub: { fontFamily: F.bodyMid, fontSize: 13, color: C.muted },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  tile: { width: '31.5%', minHeight: 78, borderRadius: 18, borderWidth: 1.5, borderColor: C.line, backgroundColor: C.surface, alignItems: 'center', justifyContent: 'center', gap: 4, shadowOffset: { width: 0, height: 0 }, shadowRadius: 10, shadowOpacity: 0 },
  tileEmoji: { fontSize: 26 },
  tileText: { fontFamily: F.bodyBold, fontSize: 14, color: C.fg },
  optList: { gap: 8 },
  optCard: { borderRadius: 16, borderWidth: 1, borderColor: C.line, backgroundColor: C.surface, paddingHorizontal: 14, paddingBottom: 2, gap: 10 },
  optHead: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 52 },
  optEmoji: { fontSize: 18 },
  optLabel: { fontFamily: F.bodyBold, fontSize: 15, color: C.fg },
  optHas: { fontFamily: F.bodyBold, fontSize: 12, maxWidth: 120 },
  optChev: { fontFamily: F.bodyBold, fontSize: 16, color: C.muted },
  clash: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 10, borderRadius: 14, borderWidth: 1, borderColor: C.off },
  clashText: { flex: 1, fontFamily: F.bodyMid, fontSize: 13, color: C.fg },
  goSub: { fontFamily: F.body, fontSize: 11, color: C.accentInk, opacity: 0.8 },
  coverWrap: { borderRadius: 18, overflow: 'hidden' },
  cover: { width: '100%', aspectRatio: 2 },
  coverX: { position: 'absolute', top: 8, right: 8, width: 30, height: 30, borderRadius: 15, backgroundColor: 'rgba(0,0,0,0.55)', alignItems: 'center', justifyContent: 'center' },
  swatchRing: { padding: 3, borderRadius: 22, borderWidth: 2, borderColor: 'transparent' },
  swatch: { width: 34, height: 34, borderRadius: 17 },
  emoji: { width: 44, height: 44, borderRadius: 22, borderWidth: 1, borderColor: C.line, alignItems: 'center', justifyContent: 'center' },
  empty: { gap: 10, padding: 16, borderRadius: 20, borderWidth: 1, borderColor: C.line, backgroundColor: C.surface }
}));
