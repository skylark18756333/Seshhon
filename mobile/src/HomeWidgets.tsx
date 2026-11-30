// Home widgets (Sarah, 2026-11-29): your people as a row of story-style cards (tap one to plan with them), a
// calendar of this week's plans and drafts, and your latest chats. Free together (catch-up ideas) stays under them
// in HomeBottom. Crews and besties come from 0031_crews; chats are read from this phone only (Messages.tsx).
import React, { useEffect, useState } from 'react';
import { Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { loadCrews, type CrewsState, type Sesh as SeshT } from './api';
import Icon from './Icon';
import { chatWith, recentChats } from './Messages';
import { Face } from './Parts';
import { calendarItems, clashesWith, newDraft, openCalendarView, openPlanner, useDrafts } from './plans';
import { useSavedEvents } from './savedEvents';
import { useOnShow } from './Shown';
import type { Frendzy } from './useFrendzy';
import { C, COLOURS, F, first, fmtTime, themed } from './theme';

const GRADS: [string, string][] = [['#E0407A', '#8A3FC0'], ['#21C6A4', '#2A7FD4'], ['#5B8CFF', '#9B5BFF'], ['#F5A623', '#D4572A'], ['#C04BD8', '#5E3BD1']];

function useCrews(): CrewsState | null {
  const [c, setC] = useState<CrewsState | null>(null);
  const load = () => { loadCrews().then((x) => { if (x !== 'off') setC(x); }, () => {}); };
  useEffect(load, []);
  useOnShow(load);
  return c;
}

/* ---------- your people ---------- */
export function PeopleRow({ f }: { f: Frendzy }) {
  const crews = useCrews();
  const me = f.state && f.state.me;
  const friends = (f.state && f.state.friends) || [];
  if (!me) return null;
  const besties = crews ? crews.besties.filter((b) => b.state === 'accepted') : [];
  const myCrews = crews ? crews.crews.filter((c) => c.state === 'member') : [];
  const colourOf = (id: string) => { const fr = friends.find((x) => x.id === id); return fr && fr.colour !== 'off' ? COLOURS[fr.colour] : 'rgba(255,255,255,0.7)'; };
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.stories} testID="people-row">
      <Pressable onPress={() => openPlanner()} style={[styles.story, styles.newStory]} accessibilityRole="button" accessibilityLabel="Start a plan">
        <View style={styles.plus}><Icon name="plus" size={18} colour={C.accentInk} /></View>
        <Text style={styles.newText}>Plan</Text>
      </Pressable>
      {besties.map((b, i) => {
        const photo = f.photos[b.id];
        const body = (
          <>
            <View style={styles.shade} />
            <View style={[styles.storyDot, { borderColor: colourOf(b.id) }]}><Face id={b.id} name={b.name} photos={f.photos} size={24} font={10} /></View>
            <Text style={styles.storyName} numberOfLines={1}>{first(b.name)}</Text>
            <Text style={styles.storyNote}>bestie</Text>
          </>
        );
        return (
          <Pressable key={b.id} accessibilityRole="button" accessibilityLabel={'Plan with ' + b.name}
            onPress={() => openPlanner(newDraft({ name: 'Catch-up with ' + first(b.name), who: { kind: 'bestie', id: b.id, label: b.name, members: [b.id] } }))}>
            {photo ? <View style={styles.story}><Image source={{ uri: photo }} style={StyleSheet.absoluteFill} />{body}</View>
              : <LinearGradient colors={GRADS[i % GRADS.length]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.story}>{body}</LinearGradient>}
          </Pressable>
        );
      })}
      {myCrews.map((c, i) => {
        const others = c.members.filter((m) => m.state === 'member' && m.id !== me.id);
        return (
          <Pressable key={c.id} accessibilityRole="button" accessibilityLabel={'Plan with ' + c.name}
            onPress={() => openPlanner(newDraft({ name: c.name + ' catch-up', who: { kind: 'crew', id: c.id, label: c.name, members: others.map((m) => m.id) } }))}>
            <LinearGradient colors={GRADS[(i + besties.length + 1) % GRADS.length]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.story}>
              <View style={styles.crewFaces}>
                {others.slice(0, 3).map((m, k) => <View key={m.id} style={[styles.crewFace, k ? { marginLeft: -10 } : null]}><Face id={m.id} name={m.name} photos={f.photos} size={24} font={10} /></View>)}
              </View>
              <Text style={styles.storyName} numberOfLines={2}>{c.name}</Text>
              <Text style={styles.storyNote}>{others.length + 1} people</Text>
            </LinearGradient>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

/* ---------- this week, and your chats ---------- */
export function Widgets({ f, seshes, onOpenWeb }: { f: Frendzy; seshes: SeshT[]; onOpenWeb: (tab: string) => void }) {
  const drafts = useDrafts();
  const saved = useSavedEvents();
  const me = f.state && f.state.me;
  const friends = (f.state && f.state.friends) || [];
  const [chats, setChats] = useState<{ friend: string; text: string; at: string; me: boolean; unread: boolean }[]>([]);
  const load = () => { if (me) recentChats(me.id).then(setChats, () => {}); };
  useEffect(load, [me && me.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useOnShow(load);
  if (!me) return null;

  const today = new Date(); today.setHours(0, 0, 0, 0);
  const week = Array.from({ length: 7 }, (_, i) => { const d = new Date(today); d.setDate(d.getDate() + i); return d; });
  const dayKey = (t: number) => new Date(t).toDateString();
  const planned = seshes.filter((s) => s.am_member && s.starts_at && new Date(s.starts_at).getTime() > Date.now());
  const items = [
    ...planned.map((s) => ({ at: new Date(s.starts_at as string).getTime(), title: (s as any).name || (s.mine ? 'Your plan' : first(s.creator_name) + "'s plan"), draft: false })),
    ...drafts.map((d) => ({ at: d.at, title: d.name || 'Draft plan', draft: true }))
  ].sort((a, b) => a.at - b.at);
  const marks: Record<string, { draft: boolean; up: boolean }> = {};
  items.forEach((x) => { const k = dayKey(x.at); marks[k] = marks[k] || { draft: false, up: false }; if (x.draft) marks[k].draft = true; else marks[k].up = true; });
  // A red dot on any day where two of your things overlap.
  const all = calendarItems(seshes, drafts, saved);
  const clashDays: Record<string, boolean> = {};
  all.forEach((x) => { if (x.kind !== 'invite' && clashesWith(x.start, x.end, all, x.key).length) clashDays[dayKey(x.start)] = true; });
  const clashes = week.filter((d) => clashDays[d.toDateString()]).length;
  const nameOf = (id: string) => { const fr = friends.find((x) => x.id === id); return fr ? first(fr.name) : null; };
  const shownChats = chats.filter((c) => nameOf(c.friend)).slice(0, 3);
  const L = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

  return (
    <View style={styles.grid}>
      <Pressable onPress={() => openCalendarView()} style={styles.widget} accessibilityRole="button" accessibilityLabel="Open your calendar" testID="widget-calendar">
        <Text style={styles.cap}>This week</Text>
        <View style={styles.week}>
          {week.map((d, i) => {
            const m = marks[d.toDateString()];
            return (
              <View key={i} style={styles.dayCol}>
                <Text style={styles.dayL}>{L[d.getDay()]}</Text>
                <View style={[styles.dayN, i === 0 && { backgroundColor: C.accent }]}><Text style={[styles.dayNText, i === 0 && { color: C.accentInk }]}>{d.getDate()}</Text></View>
                <View style={styles.marks}>
                  {m && m.up ? <View style={[styles.mark, { backgroundColor: C.logoBubble }]} /> : null}
                  {m && m.draft ? <View style={[styles.mark, { backgroundColor: C.thinking }]} /> : null}
                  {clashDays[d.toDateString()] ? <View style={[styles.mark, { backgroundColor: C.off }]} /> : null}
                </View>
              </View>
            );
          })}
        </View>
        {clashes ? <Text style={[styles.line, { color: C.off, fontFamily: F.bodyBold }]}>{clashes === 1 ? 'A clash this week' : clashes + ' days with clashes'}. Tap to see.</Text> : null}
        {items.length ? items.slice(0, clashes ? 1 : 2).map((x, i) => (
          <Text key={i} style={styles.line} numberOfLines={1}>{new Date(x.at).toDateString() === today.toDateString() ? 'Tonight' : L[new Date(x.at).getDay()] + ' ' + new Date(x.at).getDate()} {fmtTime(x.at)} · {x.title}{x.draft ? ' (draft)' : ''}</Text>
        )) : <Text style={styles.line}>Nothing planned. Tap to start one.</Text>}
      </Pressable>
      <Pressable onPress={() => onOpenWeb('messages')} style={styles.widget} accessibilityRole="button" accessibilityLabel="Your chats" testID="widget-chats">
        <Text style={styles.cap}>Chats</Text>
        {shownChats.length ? shownChats.map((c) => (
          <Pressable key={c.friend} onPress={() => { chatWith(c.friend); onOpenWeb('messages'); }} style={styles.chat} accessibilityRole="button" accessibilityLabel={'Chat with ' + nameOf(c.friend)}>
            <Face id={c.friend} name={nameOf(c.friend) || ''} photos={f.photos} size={24} font={10} />
            <Text style={[styles.chatText, c.unread && { color: C.fg, fontFamily: F.bodyBold }]} numberOfLines={1}><Text style={styles.chatName}>{nameOf(c.friend)} </Text>{c.me ? 'You: ' : ''}{c.text}</Text>
            {c.unread ? <View style={[styles.mark, { backgroundColor: C.on }]} /> : null}
          </Pressable>
        )) : <Text style={styles.line}>No chats yet. Message a bestie or your crew.</Text>}
      </Pressable>
    </View>
  );
}

const styles = themed(() => StyleSheet.create({
  stories: { gap: 9, paddingRight: 12 },
  story: { width: 88, height: 124, borderRadius: 18, overflow: 'hidden', padding: 8, justifyContent: 'flex-end' },
  newStory: { backgroundColor: C.surface, borderWidth: 1, borderStyle: 'dashed', borderColor: C.line, alignItems: 'center', justifyContent: 'center', gap: 6 },
  plus: { width: 32, height: 32, borderRadius: 16, backgroundColor: C.accent, alignItems: 'center', justifyContent: 'center' },
  newText: { fontFamily: F.bodyBold, fontSize: 12, color: C.fg },
  shade: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.25)' },
  storyDot: { position: 'absolute', top: 7, left: 7, borderWidth: 2, borderRadius: 15, padding: 1 },
  storyName: { fontFamily: F.bodyBold, fontSize: 12, color: '#FFFFFF' },
  storyNote: { fontFamily: F.body, fontSize: 10, color: 'rgba(255,255,255,0.85)' },
  crewFaces: { position: 'absolute', top: 8, left: 8, flexDirection: 'row' },
  crewFace: { borderWidth: 2, borderColor: '#FFFFFF', borderRadius: 14 },
  grid: { flexDirection: 'row', gap: 10 },
  widget: { flex: 1, minWidth: 0, gap: 8, padding: 12, borderRadius: 20, borderWidth: 1, borderColor: C.line, backgroundColor: C.surface },
  cap: { fontFamily: F.bodyBold, fontSize: 11, letterSpacing: 1, color: C.muted, textTransform: 'uppercase' },
  week: { flexDirection: 'row', justifyContent: 'space-between' },
  dayCol: { alignItems: 'center', gap: 2 },
  dayL: { fontFamily: F.body, fontSize: 10, color: C.muted },
  dayN: { width: 20, height: 20, borderRadius: 7, alignItems: 'center', justifyContent: 'center' },
  dayNText: { fontFamily: F.bodyBold, fontSize: 11, color: C.fg },
  marks: { flexDirection: 'row', gap: 2, height: 5 },
  mark: { width: 5, height: 5, borderRadius: 3 },
  line: { fontFamily: F.body, fontSize: 11, color: C.muted },
  chat: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  chatText: { flex: 1, fontFamily: F.body, fontSize: 11, color: C.muted },
  chatName: { fontFamily: F.bodyBold, color: C.fg }
}));
