// Private events (Sarah, 2026-12-02): your own event, a house party or a birthday, that only the people you invite can
// see. Invite all your friends in one tap, or pick friends and crews. They sit at the top of the Events tab for the
// host and the guests only; they never go into the public listings (migration 0072, all through database functions).
// The place is whatever the host types. No location is stored.
// 2026-12-17 (migration 0095): the host gives it a look (colour, emoji, cover picture, the planner's choices) and posts
// updates that everyone invited gets as a notification. Colours follow your status colour unless a colour is picked.
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Image, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import { C, COLOURS, F, fmtTime, fmtWhen, inkOn, themed, tintGradient } from './theme';
import { shrinkCover } from './photos';
import { EMOJIS, SESH_COLOURS } from './SeshDetails';
import type { ApiError } from './session';
import { loadCrews, type Crew } from './api';
import { ask } from './Ask';
import Icon from './Icon';
import { Avatar, Button } from './Parts';
import { rpc } from './session';
import type { Frendzy } from './useFrendzy';

export type Guest = { id: string; name: string; answer: 'invited' | 'going' | 'maybe' | 'no' };
export type PrivateEvent = {
  id: string; title: string; place: string; about: string | null; starts_at: string; ends_at: string;
  host: { id: string; name: string }; mine: boolean; answer: Guest['answer']; guests: Guest[];
  colour?: string | null; emoji?: string | null; cover?: string | null;   // 0095
  updates?: { id: string; body: string; at: string }[];                   // 0095, newest first
};

// Your status colour (green, amber or red), the same glow the planner uses. No fixed pink anywhere.
export function statusGlow(f: Frendzy): string {
  const c = f.state && f.state.me ? f.state.me.colour : 'on';
  return COLOURS[c] || C.on;
}
// The event's two colours: the one the host picked, else your status colour fading darker.
function eventColours(colour: string | null | undefined, glow: string): [string, string] {
  return colour && SESH_COLOURS[colour] ? SESH_COLOURS[colour] : tintGradient(glow);
}
const ago = (at: string) => { const m = Math.max(0, Math.round((Date.now() - new Date(at).getTime()) / 60000)); return m < 1 ? 'just now' : m < 60 ? m + ' min ago' : m < 1440 ? Math.round(m / 60) + ' h ago' : fmtWhen(at); };
async function pickCover(say: (t: string) => void): Promise<string | null> {
  let picked: ImagePicker.ImagePickerResult;
  try { picked = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 1, allowsEditing: true, aspect: [9, 5] }); } catch (e) { say('That photo could not be opened. Try a different one.'); return null; }
  if (picked.canceled || !picked.assets || !picked.assets[0]) return null;
  try { return await shrinkCover(picked.assets[0]); } catch (e) { say('That photo could not be used. Try a different one.'); return null; }
}

// Colour swatches, emojis and a cover picture: the event's look, in the make sheet and on the event's page.
function LookPicker({ glow, colour, emoji, cover, onChange, say }: {
  glow: string; colour: string | null; emoji: string | null; cover: string | null;
  onChange: (v: { colour: string | null; emoji: string | null; cover: string | null }) => void; say: (t: string) => void;
}) {
  const cur = { colour, emoji, cover };
  return (
    <View style={styles.lookBox}>
      {cover ? (
        <View style={styles.coverWrap}>
          <Image source={{ uri: cover }} style={styles.coverImg} />
          <Pressable onPress={() => onChange({ ...cur, cover: null })} style={styles.coverX} accessibilityRole="button" accessibilityLabel="Remove the cover photo" testID="private-cover-x"><Icon name="close" size={14} colour="#FFFFFF" /></Pressable>
        </View>
      ) : null}
      <Pressable onPress={() => pickCover(say).then((c) => { if (c) onChange({ ...cur, cover: c }); })} style={[styles.coverBtn, { borderColor: glow }]} accessibilityRole="button" testID="private-cover">
        <Icon name="plus" size={14} colour={C.fg} /><Text style={styles.coverBtnText}>{cover ? 'Change the photo' : 'Add an event photo'}</Text>
      </Pressable>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row}>
        <Pressable onPress={() => onChange({ ...cur, colour: null })} style={[styles.swatchRing, !colour && { borderColor: C.fg }]} accessibilityRole="button" accessibilityLabel="Your status colour" accessibilityState={{ selected: !colour }}>
          <LinearGradient colors={tintGradient(glow)} style={styles.swatch} />
        </Pressable>
        {Object.keys(SESH_COLOURS).map((k) => (
          <Pressable key={k} onPress={() => onChange({ ...cur, colour: k })} style={[styles.swatchRing, colour === k && { borderColor: C.fg }]} accessibilityRole="button" accessibilityLabel={'Colour ' + k} accessibilityState={{ selected: colour === k }} testID={'private-colour-' + k}>
            <LinearGradient colors={SESH_COLOURS[k]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.swatch} />
          </Pressable>
        ))}
      </ScrollView>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row}>
        {EMOJIS.map((x) => (
          <Pressable key={x} onPress={() => onChange({ ...cur, emoji: emoji === x ? null : x })} style={[styles.emojiBtn, emoji === x && { borderColor: glow, backgroundColor: C.surface2 }]} accessibilityRole="button" accessibilityLabel={'Emoji ' + x} accessibilityState={{ selected: emoji === x }}>
            <Text style={{ fontSize: 20 }}>{x}</Text>
          </Pressable>
        ))}
      </ScrollView>
    </View>
  );
}
const WD = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
const MON = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const DAY = 86400000;
const LENGTHS: [string, number][] = [['2 hrs', 2], ['4 hrs', 4], ['6 hrs', 6], ['All night', 9], ['All day', 14]];
const ANSWERS: [Guest['answer'], string][] = [['going', 'Going'], ['maybe', 'Maybe'], ['no', "Can't make it"]];

// The private events I host or was invited to. Fails quietly (an older database without 0072 shows none).
export function usePrivateEvents(): [PrivateEvent[], () => Promise<void>] {
  const [list, setList] = useState<PrivateEvent[]>([]);
  const load = useCallback(() => rpc<PrivateEvent[]>('my_private_events').then((r) => setList(Array.isArray(r) ? r : []), () => {}), []);
  useEffect(() => { load(); }, [load]);
  return [list, load];
}

const count = (e: PrivateEvent, a: Guest['answer']) => e.guests.filter((g) => g.answer === a).length;

// One private event in the Events list: the same ticket shape as the public ones, with a lock and who's going.
export function PrivateTicket({ e, glow, onPress }: { e: PrivateEvent; glow: string; onPress: () => void }) {
  const d = new Date(e.starts_at);
  const cols = eventColours(e.colour, glow);
  const going = count(e, 'going');
  const tag = e.mine ? 'Your event' : e.answer === 'invited' ? 'Invited by ' + e.host.name : e.answer === 'going' ? "You're going" : e.answer === 'maybe' ? 'Maybe' : "Can't make it";
  return (
    <Pressable style={({ pressed }) => [styles.ticket, { borderColor: cols[0] }, pressed && styles.pressed]} onPress={onPress} accessibilityRole="button"
      accessibilityLabel={'Private event, ' + e.title + ', ' + fmtWhen(e.starts_at) + ', open details'} testID={'private-' + e.id}>
      <LinearGradient colors={cols} start={{ x: 0, y: 0 }} end={{ x: 0.6, y: 1 }} style={styles.stub}>
        {e.cover ? <><Image source={{ uri: e.cover }} style={StyleSheet.absoluteFill} /><View style={[StyleSheet.absoluteFill, styles.stubShade]} /></> : null}
        <Text style={styles.stubSmall}>{WD[d.getDay()]}</Text>
        <Text style={styles.stubDay}>{d.getDate()}</Text>
        <Text style={styles.stubSmall}>{MON[d.getMonth()]}</Text>
      </LinearGradient>
      <View style={styles.ticketBody}>
        <View style={styles.kindRow}><Icon name="lock" size={12} colour={cols[0]} /><Text style={[styles.kind, { color: cols[0] }]}>Private</Text></View>
        <Text style={styles.title} numberOfLines={2}>{e.emoji ? e.emoji + ' ' : ''}{e.title}</Text>
        <Text style={styles.small} numberOfLines={1}>{e.place}</Text>
        <View style={styles.metaRow}>
          <View style={styles.meta}><Text style={styles.metaText}>{fmtTime(e.starts_at)}</Text></View>
          <View style={styles.meta}><Text style={styles.metaText}>{going} going</Text></View>
          <View style={[styles.meta, e.answer === 'invited' && !e.mine ? [styles.metaHot, { borderColor: cols[0] }] : null]}><Text style={styles.metaText}>{tag}</Text></View>
        </View>
      </View>
    </Pressable>
  );
}

// The private event's own screen: when, where, about, who's going, your answer. The host can invite more or cancel.
export function PrivateScreen({ f, e, onClose, onChanged }: { f: Frendzy; e: PrivateEvent; onClose: () => void; onChanged: () => void }) {
  const insets = useSafeAreaInsets();
  const [answer, setAnswer] = useState(e.answer);
  const [inviting, setInviting] = useState(false);
  const [note, setNote] = useState('');
  const glow = statusGlow(f);
  const [look, setLook] = useState({ colour: e.colour || null, emoji: e.emoji || null, cover: e.cover || null });
  const [styling, setStyling] = useState(false);
  const [update, setUpdate] = useState('');
  const [posting, setPosting] = useState(false);
  const cols = eventColours(look.colour, glow);
  const updates = e.updates || [];
  const saveLook = (v: typeof look) => {
    const was = look;
    setLook(v); setNote('');
    const keep = v.cover === was.cover;
    rpc('set_private_event_look', { p_event: e.id, p_colour: v.colour, p_emoji: v.emoji, p_cover: keep ? null : v.cover, p_keep_cover: keep }).then(onChanged, (err: ApiError) => {
      setLook(was); setNote(err && err.missing ? 'Photos and colours for events are switched on in the next update.' : (err && err.message) || "Couldn't save that. Try again.");
    });
  };
  const post = () => {
    const b = update.trim();
    if (!b) return;
    setPosting(true); setNote('');
    rpc('post_private_event_update', { p_event: e.id, p_body: b }).then(() => { setUpdate(''); f.say('Update sent to everyone invited.'); onChanged(); },
      (err: ApiError) => setNote(err && err.missing ? 'Updates are switched on in the next update.' : (err && err.message) || "Couldn't post that. Try again."))
      .then(() => setPosting(false));
  };
  const dropUpdate = (id: string) => ask('Delete this update?', 'It goes for everyone. Anyone already notified keeps the notification.', [
    { text: 'Delete', onPress: () => rpc('delete_private_event_update', { p_update: id }).then(onChanged, () => setNote("Couldn't delete it. Try again.")) },
    { text: 'Keep it', style: 'cancel' }
  ]);
  const pick = (a: Guest['answer']) => {
    const was = answer;
    setAnswer(a); setNote('');
    rpc('answer_private_event', { p_event: e.id, p_answer: a }).then(onChanged, (err: { message?: string }) => { setAnswer(was); setNote((err && err.message) || "Couldn't save that. Try again."); });
  };
  const cancel = () => ask('Cancel this event?', 'It disappears for everyone you invited.', [
    { text: 'Cancel event', onPress: () => rpc('cancel_private_event', { p_event: e.id }).then(() => { f.say('Event cancelled.'); onChanged(); onClose(); }, () => setNote("Couldn't cancel it. Try again.")) },
    { text: 'Keep it', style: 'cancel' }
  ]);
  const groups: [string, Guest[]][] = ANSWERS.map(([a, label]) => [label, e.guests.filter((g) => g.answer === a)] as [string, Guest[]])
    .concat([['Not answered yet', e.guests.filter((g) => g.answer === 'invited')]]);
  return (
    <View style={styles.screen} testID="private-screen">
      <ScrollView contentContainerStyle={{ paddingBottom: 30 + insets.bottom }} showsVerticalScrollIndicator={false}>
        <LinearGradient colors={[cols[0], cols[1], C.bg]} locations={[0, 0.62, 1]} start={{ x: 0, y: 0 }} end={{ x: 0.35, y: 1 }} style={[styles.hero, { paddingTop: insets.top + 10 }]}>
          {look.cover ? <><Image source={{ uri: look.cover }} style={StyleSheet.absoluteFill} /><LinearGradient colors={['rgba(0,0,0,0.25)', 'rgba(0,0,0,0.1)', C.bg]} locations={[0, 0.55, 1]} style={StyleSheet.absoluteFill} /></> : null}
          <Pressable onPress={onClose} style={styles.glass} accessibilityRole="button" accessibilityLabel="Back to events" testID="private-back"><Icon name="back" size={18} colour="#FFFFFF" /></Pressable>
          <View style={[styles.bigIcon, look.cover ? styles.bigIconOnCover : null]}>{look.emoji ? <Text style={{ fontSize: 30 }}>{look.emoji}</Text> : <Icon name="lock" size={28} colour="#FFFFFF" />}</View>
          <Text style={styles.heroKind}>PRIVATE · {e.mine ? 'YOUR EVENT' : 'HOSTED BY ' + e.host.name.toUpperCase()}</Text>
          <Text style={styles.heroTitle}>{e.title}</Text>
        </LinearGradient>
        <View style={styles.body}>
          <View style={styles.card}>
            <Text style={styles.label}>When</Text>
            <Text style={styles.text}>{fmtWhen(e.starts_at)} till {fmtTime(e.ends_at)}</Text>
            <Text style={[styles.label, styles.gap]}>Where</Text>
            <Text style={styles.text}>{e.place}</Text>
            {e.about ? <><Text style={[styles.label, styles.gap]}>About</Text><Text style={styles.text}>{e.about}</Text></> : null}
          </View>
          {!e.mine ? (
            <View style={styles.answers}>
              {ANSWERS.map(([a, label]) => (
                <Pressable key={a} onPress={() => pick(a)} style={[styles.chip, answer === a && { backgroundColor: cols[0], borderColor: cols[0] }]} accessibilityRole="button" accessibilityState={{ selected: answer === a }} testID={'private-answer-' + a}>
                  <Text style={[styles.chipText, answer === a && { color: inkOn(cols[0]) }]}>{label}</Text>
                </Pressable>
              ))}
            </View>
          ) : null}
          {note ? <Text style={styles.note}>{note}</Text> : null}
          {e.mine || updates.length ? (
            <View style={styles.card} testID="private-updates">
              <Text style={styles.label}>Updates{e.mine ? ' · everyone invited gets a notification' : ' from ' + e.host.name}</Text>
              {e.mine ? (
                <View style={[styles.row, styles.gap]}>
                  <TextInput value={update} onChangeText={(t) => setUpdate(t.slice(0, 300))} placeholder="Running late, moved inside, bring a jumper…" placeholderTextColor={C.muted} multiline style={[styles.input, styles.main]} testID="private-update-text" />
                  <Pressable onPress={post} disabled={posting || !update.trim()} style={[styles.send, { backgroundColor: update.trim() ? cols[0] : C.surface2 }]} accessibilityRole="button" accessibilityLabel="Post update" testID="private-update-post">
                    <Icon name="send" size={16} colour={update.trim() ? inkOn(cols[0]) : C.muted} />
                  </Pressable>
                </View>
              ) : null}
              {updates.map((u) => (
                <View key={u.id} style={[styles.update, { borderLeftColor: cols[0] }]}>
                  <Text style={styles.text}>{u.body}</Text>
                  <View style={styles.row}>
                    <Text style={[styles.small, styles.main]}>{ago(u.at)}</Text>
                    {e.mine ? <Pressable onPress={() => dropUpdate(u.id)} hitSlop={8} accessibilityRole="button" accessibilityLabel="Delete update"><Text style={styles.small}>Delete</Text></Pressable> : null}
                  </View>
                </View>
              ))}
              {e.mine && !updates.length ? <Text style={[styles.small, styles.gap]}>Nothing posted yet.</Text> : null}
            </View>
          ) : null}
          {e.mine ? (
            <View style={styles.card}>
              <Pressable onPress={() => setStyling(!styling)} style={styles.row} accessibilityRole="button" testID="private-style">
                <Text style={[styles.label, styles.main]}>Photo, colour and emoji</Text>
                <Text style={[styles.small, { color: C.fg }]}>{styling ? 'Done' : 'Change'}</Text>
              </Pressable>
              {styling ? <View style={styles.gap}><LookPicker glow={glow} {...look} onChange={saveLook} say={f.say} /></View> : null}
            </View>
          ) : null}
          <View style={styles.card}>
            <Text style={styles.label}>Guests · only invited people can see this event</Text>
            {groups.filter(([, gs]) => gs.length).map(([label, gs]) => (
              <View key={label} style={styles.gap}>
                <Text style={styles.small}>{label} ({gs.length})</Text>
                <View style={styles.wrap}>
                  {gs.map((g) => (
                    <View key={g.id} style={styles.pick}><Avatar id={g.id} name={g.name} photos={f.photos} size={28} /><Text style={styles.pickName} numberOfLines={1}>{g.name}</Text></View>
                  ))}
                </View>
              </View>
            ))}
          </View>
          {e.mine ? <Button icon="plus" label="Invite more" colour={cols[0]} onPress={() => setInviting(true)} testID="private-invite-more" /> : null}
          {e.mine ? <Pressable onPress={cancel} accessibilityRole="button" testID="private-cancel"><Text style={styles.link}>Cancel event</Text></Pressable> : null}
        </View>
      </ScrollView>
      <Modal visible={inviting} animationType="slide" transparent onRequestClose={() => setInviting(false)} statusBarTranslucent>
        {inviting ? <EventSheet f={f} existing={e} onClose={() => setInviting(false)} onDone={() => { setInviting(false); onChanged(); }} /> : null}
      </Modal>
    </View>
  );
}

// Make a private event (or, with existing, invite more people to it). "Invite all my friends" is one tap; otherwise
// pick crews and friends.
export function EventSheet({ f, existing, onClose, onDone }: { f: Frendzy; existing?: PrivateEvent; onClose: () => void; onDone: () => void }) {
  const inset = useSafeAreaInsets().bottom;
  const [title, setTitle] = useState('');
  const [place, setPlace] = useState('');
  const [about, setAbout] = useState('');
  // Starts at 7 pm today, or, once 7 pm has gone (Sarah's first try was at 9 pm), the next half hour at least 30 minutes
  // away. Past 11 pm it moves to 7 pm tomorrow.
  const first = (() => { const n = new Date(); const m = n.getHours() * 60 + n.getMinutes() + 30; const up = Math.ceil(m / 30) * 30; return up <= 19 * 60 ? [0, 19 * 60] : up <= 23 * 60 ? [0, up] : [1, 19 * 60]; })();
  const [day, setDay] = useState(first[0]);   // days from today
  const [mins, setMins] = useState(first[1]);   // start time, minutes after midnight
  const [hours, setHours] = useState(4);
  const [all, setAll] = useState(!existing);
  const [people, setPeople] = useState<string[]>([]);
  const [crewIds, setCrewIds] = useState<string[]>([]);
  const [crews, setCrews] = useState<Crew[]>([]);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [look, setLook] = useState<{ colour: string | null; emoji: string | null; cover: string | null }>({ colour: null, emoji: null, cover: null });
  const glow = statusGlow(f);
  const cols = eventColours(look.colour, glow);
  const ink = inkOn(cols[0]);
  useEffect(() => { loadCrews().then((s) => { if (s !== 'off') setCrews(s.crews.filter((c) => c.state === 'member')); }, () => {}); }, []);
  const already = useMemo(() => new Set(existing ? existing.guests.map((g) => g.id) : []), [existing]);
  const friends = (f.state ? f.state.friends : []).filter((x) => !already.has(x.id)).slice().sort((a, b) => a.name.localeCompare(b.name));
  const days = useMemo(() => Array.from({ length: 60 }, (_, i) => { const d = new Date(); d.setHours(0, 0, 0, 0); return new Date(d.getTime() + i * DAY + 3600000 * 3); }), []);
  const start = (() => { const d = new Date(days[day]); d.setHours(0, 0, 0, 0); return new Date(d.getTime() + mins * 60000); })();
  const toggle = (list: string[], set: (v: string[]) => void, id: string) => set(list.indexOf(id) >= 0 ? list.filter((x) => x !== id) : list.concat(id));
  const someone = all || people.length > 0 || crewIds.length > 0;
  const past = start.getTime() < Date.now() - 4 * 60000;   // the database allows 5 minutes' slack
  // Why the button is greyed out, said plainly instead of leaving it dead.
  const why = existing ? (someone ? '' : 'Pick who to invite.')
    : title.trim().length < 3 ? 'Give it a name (3 letters or more).'
    : place.trim().length < 2 ? 'Say where it is.'
    : past ? 'That time has already gone. Tap + for a later time, or pick another day.'
    : !someone ? 'Invite someone: tick all your friends, or pick some.' : '';
  const ready = !why;
  const pickDay = (i: number) => {
    setDay(i);
    if (i === 0) { const n = new Date(); const m = n.getHours() * 60 + n.getMinutes(); if (mins < m) setMins(Math.min(23 * 60 + 30, Math.ceil((m + 30) / 30) * 30)); }
  };

  const save = () => {
    setBusy(true); setNote('');
    const invite = { p_all: all, p_people: people.length ? people : null, p_crews: crewIds.length ? crewIds : null };
    const made = { p_title: title.trim(), p_place: place.trim(), p_about: about.trim() || null,
      p_starts_at: start.toISOString(), p_ends_at: new Date(start.getTime() + hours * 3600000).toISOString(), ...invite };
    const styled = look.colour || look.emoji || look.cover;
    // A database without 0095 doesn't know the look yet: make the event without it rather than fail.
    const call = existing
      ? rpc<any>('invite_to_private_event', { p_event: existing.id, ...invite })
      : (styled ? rpc<any>('create_private_event', { ...made, p_colour: look.colour, p_emoji: look.emoji, p_cover: look.cover }) : rpc<any>('create_private_event', made))
          .catch((err: ApiError) => { if (styled && err && err.missing) return rpc<any>('create_private_event', made); throw err; });
    call.then((r) => {
      const n = (r && r.invited) || 0;
      f.say(existing ? (n ? 'Invited ' + n + ' more.' : 'They were already invited.') : 'Event made. ' + (n === 1 ? '1 friend invited.' : n + ' friends invited.'));
      onDone();
    }, (err: { message?: string }) => setNote((err && err.message) || "Couldn't save it. Try again."))
      .then(() => setBusy(false));
  };
  const dayLabel = (d: Date, i: number) => (i === 0 ? 'Today' : i === 1 ? 'Tomorrow' : WD[d.getDay()].charAt(0) + WD[d.getDay()].slice(1).toLowerCase() + ' ' + d.getDate());
  const clock = (m: number) => { const d = new Date(); d.setHours(Math.floor(m / 60), m % 60, 0, 0); return fmtTime(d.getTime()); };

  return (
    <View style={styles.scrim}>
      <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="Close" />
      <View style={[styles.sheet, { paddingBottom: 18 + inset }]} testID="private-sheet">
        <View style={styles.handle} />
        <View style={styles.sheetHead}>
          <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="Close" style={styles.round}><Icon name="close" size={16} colour={C.fg} /></Pressable>
          <Text style={[styles.sheetTitle, styles.main]}>{existing ? 'Invite more' : 'Private event'}</Text>
        </View>
        <ScrollView contentContainerStyle={styles.form} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
          {!existing ? <>
            <Text style={styles.small}>Only the people you invite can see it, up to 150 people. It never shows in the public Events list.</Text>
            <TextInput value={title} onChangeText={(t) => setTitle(t.slice(0, 80))} placeholder="What is it? (Jess's 30th, house party…)" placeholderTextColor={C.muted} style={styles.input} testID="private-title" />
            <TextInput value={place} onChangeText={(t) => setPlace(t.slice(0, 120))} placeholder="Where? (address or place)" placeholderTextColor={C.muted} style={styles.input} testID="private-place" />
            <TextInput value={about} onChangeText={(t) => setAbout(t.slice(0, 500))} placeholder="Anything else? Bring a plate, dress code… (optional)" placeholderTextColor={C.muted} multiline style={[styles.input, styles.tall]} testID="private-about" />
            <Text style={styles.label}>When</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row}>
              {days.map((d, i) => (
                <Pressable key={i} onPress={() => pickDay(i)} style={[styles.chip, day === i && { backgroundColor: cols[0], borderColor: cols[0] }]} accessibilityRole="button" accessibilityState={{ selected: day === i }} testID={'private-day-' + i}>
                  <Text style={[styles.chipText, day === i && { color: ink }]}>{dayLabel(d, i)}</Text>
                </Pressable>
              ))}
            </ScrollView>
            <View style={styles.row}>
              <Pressable onPress={() => setMins((m) => (m + 1440 - 30) % 1440)} style={styles.round} accessibilityRole="button" accessibilityLabel="30 minutes earlier"><Text style={styles.step}>−</Text></Pressable>
              <Text style={[styles.time, past && { color: C.off }]} testID="private-time">{clock(mins)}</Text>
              <Pressable onPress={() => setMins((m) => (m + 30) % 1440)} style={styles.round} accessibilityRole="button" accessibilityLabel="30 minutes later"><Text style={styles.step}>+</Text></Pressable>
            </View>
            <View style={[styles.row, styles.wrap]}>
              {LENGTHS.map(([label, h]) => (
                <Pressable key={label} onPress={() => setHours(h)} style={[styles.chip, hours === h && { backgroundColor: cols[0], borderColor: cols[0] }]} accessibilityRole="button" accessibilityState={{ selected: hours === h }}>
                  <Text style={[styles.chipText, hours === h && { color: ink }]}>{label}</Text>
                </Pressable>
              ))}
            </View>
            <Text style={styles.small}>Finishes {fmtTime(start.getTime() + hours * 3600000)}{new Date(start.getTime() + hours * 3600000).getDate() !== start.getDate() ? ' the next day' : ''}.</Text>
            <Text style={styles.label}>Photo, colour and emoji</Text>
            <LookPicker glow={glow} {...look} onChange={setLook} say={(t) => setNote(t)} />
          </> : null}

          <Text style={styles.label}>Who's invited</Text>
          <Pressable onPress={() => setAll(!all)} style={[styles.allRow, all && { borderColor: cols[0], borderWidth: 2 }]} accessibilityRole="switch" accessibilityState={{ checked: all }} testID="private-all">
            <View style={styles.main}>
              <Text style={styles.allTitle}>Invite all my friends</Text>
              <Text style={styles.small}>{existing ? 'Everyone not invited yet. 150 people max.' : 'All ' + (f.state ? f.state.friends.length : 0) + ' of them. 150 people max, you included.'}</Text>
            </View>
            <View style={[styles.box, all && { backgroundColor: cols[0], borderColor: cols[0] }]}>{all ? <Icon name="tick" size={14} colour={ink} weight={3} /> : null}</View>
          </Pressable>
          {!all ? <>
            {crews.length ? <Text style={styles.small}>Crews</Text> : null}
            <View style={styles.wrap}>
              {crews.map((c) => {
                const on = crewIds.indexOf(c.id) >= 0;
                return (
                  <Pressable key={c.id} onPress={() => toggle(crewIds, setCrewIds, c.id)} style={[styles.chip, on && { backgroundColor: cols[0], borderColor: cols[0] }]} accessibilityRole="checkbox" accessibilityState={{ checked: on }}>
                    <Text style={[styles.chipText, on && { color: ink }]}>{c.name}</Text>
                  </Pressable>
                );
              })}
            </View>
            <Text style={styles.small}>{friends.length ? 'Friends' : existing ? 'All your friends are invited.' : 'Add some friends first.'}</Text>
            <View style={styles.wrap}>
              {friends.map((x) => {
                const on = people.indexOf(x.id) >= 0;
                return (
                  <Pressable key={x.id} onPress={() => toggle(people, setPeople, x.id)} style={[styles.pick, on && [styles.pickOn, { borderColor: cols[0] }]]} accessibilityRole="checkbox" accessibilityState={{ checked: on }} testID={'private-friend-' + x.id}>
                    <Avatar id={x.id} name={x.name} photos={f.photos} size={30} />
                    <Text style={styles.pickName} numberOfLines={1}>{x.name}</Text>
                  </Pressable>
                );
              })}
            </View>
          </> : null}
        </ScrollView>
        {note ? <Text style={styles.note} testID="private-note">{note}</Text> : why ? <Text style={styles.why} testID="private-why">{why}</Text> : null}
        <Button label={busy ? 'One sec…' : existing ? 'Send invites' : 'Make it and invite'} colour={ready && !busy ? cols[0] : undefined} disabled={busy || !ready} onPress={save} testID="private-save" />
      </View>
    </View>
  );
}

const styles = themed(() => StyleSheet.create({
  ticket: { flexDirection: 'row', borderRadius: 22, backgroundColor: C.surface, borderWidth: 1, borderColor: C.line, overflow: 'hidden', minHeight: 104 },
  stubShade: { backgroundColor: 'rgba(0,0,0,0.38)' },
  pressed: { opacity: 0.8, transform: [{ scale: 0.99 }] },
  stub: { width: 74, alignItems: 'center', justifyContent: 'center', paddingVertical: 12 },
  stubSmall: { fontFamily: F.bodyBold, fontSize: 11, letterSpacing: 1.4, color: '#FFFFFF', opacity: 0.92 },
  stubDay: { fontFamily: F.display, fontSize: 30, lineHeight: 34, color: '#FFFFFF' },
  ticketBody: { flex: 1, minWidth: 0, paddingVertical: 12, paddingLeft: 14, paddingRight: 12, gap: 2 },
  kindRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  kind: { fontFamily: F.bodyBold, fontSize: 11, letterSpacing: 1.2, textTransform: 'uppercase' },
  title: { fontFamily: F.displayBold, fontSize: 17, color: C.fg },
  small: { fontFamily: F.body, fontSize: 13, color: C.muted },
  metaRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 6 },
  meta: { backgroundColor: C.surface2, borderRadius: 999, paddingHorizontal: 9, paddingVertical: 4 },
  metaHot: { backgroundColor: 'transparent', borderWidth: 1 },
  metaText: { fontFamily: F.bodyMid, fontSize: 12, color: C.fg },

  screen: { flex: 1, backgroundColor: C.bg },
  hero: { paddingHorizontal: 18, paddingBottom: 30 },
  glass: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.25)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.3)' },
  bigIcon: { width: 60, height: 60, borderRadius: 20, alignItems: 'center', justifyContent: 'center', marginTop: 16, marginBottom: 12, backgroundColor: 'rgba(255,255,255,0.18)', borderWidth: 2, borderColor: 'rgba(255,255,255,0.5)' },
  heroKind: { fontFamily: F.bodyBold, fontSize: 11, letterSpacing: 1.3, color: '#FFFFFF', opacity: 0.92 },
  heroTitle: { fontFamily: F.display, fontSize: 28, lineHeight: 33, color: '#FFFFFF', marginTop: 4 },
  body: { paddingHorizontal: 16, gap: 10, marginTop: -14 },
  card: { backgroundColor: C.dark ? C.surface : '#FFFFFF', borderRadius: 22, borderWidth: 1, borderColor: C.line, padding: 14 },
  label: { fontFamily: F.bodyBold, fontSize: 10.5, letterSpacing: 1.2, textTransform: 'uppercase', color: C.muted },
  text: { fontFamily: F.bodyMid, fontSize: 15, lineHeight: 21, color: C.fg },
  gap: { marginTop: 10, gap: 6 },
  answers: { flexDirection: 'row', gap: 8 },
  link: { fontFamily: F.bodyBold, fontSize: 13, color: C.off, textAlign: 'center', textDecorationLine: 'underline', paddingVertical: 6 },
  note: { fontFamily: F.bodyMid, fontSize: 13, color: C.off, textAlign: 'center' },
  why: { fontFamily: F.bodyMid, fontSize: 13, color: C.muted, textAlign: 'center' },
  bigIconOnCover: { backgroundColor: 'rgba(0,0,0,0.35)' },
  send: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  update: { borderLeftWidth: 3, paddingLeft: 10, marginTop: 10, gap: 2 },
  lookBox: { gap: 10 },
  coverWrap: { borderRadius: 16, overflow: 'hidden' },
  coverImg: { width: '100%', aspectRatio: 1.8 },
  coverX: { position: 'absolute', top: 8, right: 8, width: 30, height: 30, borderRadius: 15, backgroundColor: 'rgba(0,0,0,0.55)', alignItems: 'center', justifyContent: 'center' },
  coverBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, minHeight: 44, borderRadius: 14, borderWidth: 1, borderStyle: 'dashed', backgroundColor: C.surface },
  coverBtnText: { fontFamily: F.bodyBold, fontSize: 14, color: C.fg },
  swatchRing: { width: 40, height: 40, borderRadius: 20, borderWidth: 2, borderColor: 'transparent', alignItems: 'center', justifyContent: 'center' },
  swatch: { width: 30, height: 30, borderRadius: 15 },
  emojiBtn: { width: 42, height: 42, borderRadius: 14, borderWidth: 1, borderColor: C.line, alignItems: 'center', justifyContent: 'center', backgroundColor: C.surface },

  scrim: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.55)' },
  sheet: { backgroundColor: C.dark ? '#14141A' : '#FFFFFF', borderTopLeftRadius: 26, borderTopRightRadius: 26, borderWidth: 1, borderColor: C.line, padding: 18, gap: 12, maxHeight: '92%' },
  handle: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: C.line },
  sheetHead: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  sheetTitle: { fontFamily: F.displayBold, fontSize: 20, color: C.fg },
  main: { flex: 1, minWidth: 0 },
  round: { width: 36, height: 36, borderRadius: 18, backgroundColor: C.surface2, alignItems: 'center', justifyContent: 'center' },
  form: { gap: 10, paddingBottom: 6 },
  input: { fontFamily: F.body, fontSize: 15, color: C.fg, backgroundColor: C.surface, borderWidth: 1, borderColor: C.line, borderRadius: 14, paddingHorizontal: 12, paddingVertical: 10 },
  tall: { minHeight: 64, textAlignVertical: 'top' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  step: { fontFamily: F.bodyBold, fontSize: 20, color: C.fg },
  time: { fontFamily: F.displayBold, fontSize: 22, color: C.fg, minWidth: 90, textAlign: 'center' },
  chip: { flexGrow: 0, paddingHorizontal: 14, minHeight: 36, justifyContent: 'center', alignItems: 'center', borderRadius: 18, backgroundColor: C.surface, borderWidth: 1, borderColor: C.line },
  chipText: { fontFamily: F.bodyBold, fontSize: 13, color: C.fg },
  allRow: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: 18, borderWidth: 1, borderColor: C.line, backgroundColor: C.surface },
  allTitle: { fontFamily: F.bodyBold, fontSize: 15, color: C.fg },
  box: { width: 26, height: 26, borderRadius: 8, borderWidth: 2, borderColor: C.line, alignItems: 'center', justifyContent: 'center' },
  pick: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingLeft: 4, paddingRight: 12, minHeight: 40, borderRadius: 20, borderWidth: 1, borderColor: C.line, backgroundColor: C.surface, maxWidth: '100%' },
  pickOn: { borderColor: C.accent, borderWidth: 2, backgroundColor: C.surface2 },
  pickName: { fontFamily: F.bodyBold, fontSize: 13, color: C.fg, flexShrink: 1 }
}));
