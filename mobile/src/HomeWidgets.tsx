// Home widgets (Sarah, 2026-11-29): your people as a row of story-style cards (tap one to plan with them), a
// calendar of this week's plans and drafts, and your latest chats. Free together (catch-up ideas) stays under them
// in HomeBottom. Crews and besties come from 0031_crews; chats are read from this phone only (Messages.tsx).
import React, { useEffect, useState } from 'react';
import { Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { loadCrews, type CrewsState } from './api';
import { Face } from './Parts';
import { newDraft, openPlanner } from './plans';
import { useOnShow } from './Shown';
import type { Frendzy } from './useFrendzy';
import { C, COLOURS, F, first, themed } from './theme';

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
  // Green friends only (Sarah, 2026-12-17): with 100 friends Home got crowded, so Home shows who's up for it now,
  // besties first. Everyone else is on the Friends page. Red is never shown; amber stays off Home.
  const greens = friends.filter((x) => x.colour === 'on');
  const greenIds = new Set(greens.map((x) => x.id));
  const bestieIds = new Set(besties.filter((b) => greenIds.has(b.id)).map((b) => b.id));
  const people = [...greens.filter((x) => bestieIds.has(x.id)).map((x) => ({ id: x.id, name: x.name, bestie: true })),
    ...greens.filter((x) => !bestieIds.has(x.id)).map((x) => ({ id: x.id, name: x.name, bestie: false }))];
  if (!friends.length) return null;
  const head = (
    <View style={styles.head}>
      <Text style={styles.headT}>Up for it now</Text>
      {me.colour !== 'off' ? <Text style={styles.line}>{people.length} green</Text> : null}
    </View>
  );
  if (me.colour === 'off') return (
    <View style={styles.widget} testID="people-row">{head}<Text style={styles.line}>Friends are hidden while you're red. Slide the switch to green to see who's up for it.</Text></View>
  );
  if (!people.length) return (
    <View style={styles.widget} testID="people-row">{head}<Text style={styles.line}>No friends are green right now. All your friends are on the Friends page.</Text></View>
  );
  return (
    <View style={styles.wrap}>
    {head}
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.stories} testID="people-row">
      {people.map((b, i) => {
        const photo = f.photos[b.id];
        const body = (
          <>
            <View style={styles.shade} />
            <View style={[styles.storyDot, { borderColor: COLOURS.on }]}><Face id={b.id} name={b.name} photos={f.photos} size={24} font={10} /></View>
            <Text style={styles.storyName} numberOfLines={1}>{first(b.name)}</Text>
            <Text style={styles.storyNote}>{b.bestie ? 'bestie' : 'friend'}</Text>
          </>
        );
        return (
          <Pressable key={b.id} accessibilityRole="button" accessibilityLabel={'Plan with ' + b.name}
            onPress={() => openPlanner(newDraft({ name: 'Catch-up with ' + first(b.name), who: b.bestie ? { kind: 'bestie', id: b.id, label: b.name, members: [b.id] } : { kind: 'pick', ids: [b.id] } }))}>
            {photo ? <View style={styles.story}><Image source={{ uri: photo }} style={StyleSheet.absoluteFill} />{body}</View>
              : <LinearGradient colors={GRADS[i % GRADS.length]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.story}>{body}</LinearGradient>}
          </Pressable>
        );
      })}
    </ScrollView>
    </View>
  );
}

const styles = themed(() => StyleSheet.create({
  wrap: { gap: 8 },
  head: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' },
  headT: { fontFamily: F.bodyBold, fontSize: 15, color: C.fg },
  stories: { gap: 9, paddingRight: 12 },
  story: { width: 88, height: 124, borderRadius: 18, overflow: 'hidden', padding: 8, justifyContent: 'flex-end' },
  shade: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.25)' },
  storyDot: { position: 'absolute', top: 7, left: 7, borderWidth: 2, borderRadius: 15, padding: 1 },
  storyName: { fontFamily: F.bodyBold, fontSize: 12, color: '#FFFFFF' },
  storyNote: { fontFamily: F.body, fontSize: 10, color: 'rgba(255,255,255,0.85)' },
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
