// "Add to a plan" (Sarah, 2026-11-30): put a venue on whichever plan you choose, not just the current sesh. Lists the
// live sesh and upcoming plans you're in (crawl_add, 0027), your drafts (kept on this phone), and a new plan with it.
// Used by the Map's venue sheet and the venue page.
import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { Sesh as SeshT } from './api';
import Icon from './Icon';
import { newDraft, openPlanner, saveDraft, useDrafts } from './plans';
import type { Frendzy } from './useFrendzy';
import { C, F, first, themed } from './theme';

const later = (s: SeshT) => !!(s.starts_at && new Date(s.starts_at).getTime() > Date.now());
export const planTargets = (seshes: SeshT[]) => seshes.filter((s) => s.am_member).sort((a, b) => new Date(a.starts_at || 0).getTime() - new Date(b.starts_at || 0).getTime());

export default function AddToPlan({ f, venue, targets, onAddTo, onDone }: {
  f: Frendzy; venue: string; targets: SeshT[]; onAddTo: (seshId: string) => void; onDone: () => void;
}) {
  const drafts = useDrafts();
  const name = (s: SeshT) => (s as any).name || (later(s) ? (s.mine ? 'Your plan' : first(s.creator_name) + "'s plan") : "Tonight's catch-up");
  return (
    <View style={styles.list} testID="pick-plans">
      <Text style={styles.cap}>Add it to</Text>
      {targets.map((s) => (
        <Pressable key={s.id} style={styles.row} accessibilityRole="button" onPress={() => { onAddTo(s.id); onDone(); }}>
          <View style={styles.grow}><Text style={styles.name} numberOfLines={1}>{name(s)}</Text><Text style={styles.meta}>{later(s) ? 'Upcoming' : 'Live now'}</Text></View>
          <Text style={[styles.tag, { color: later(s) ? C.logoBubble : C.on, borderColor: later(s) ? C.logoBubble : C.on }]}>{later(s) ? 'UPCOMING' : 'LIVE'}</Text>
        </Pressable>
      ))}
      {drafts.filter((d) => !d.edit).map((d) => {
        const has = d.stops.some((x) => x.venue === venue);
        return (
          <Pressable key={d.id} style={styles.row} accessibilityRole="button" disabled={has}
            onPress={() => { saveDraft({ ...d, place: 'set', stops: d.stops.concat({ venue, at: null }) }); f.say('Added to ' + (d.name || 'your draft') + '.'); onDone(); }}>
            <View style={styles.grow}><Text style={styles.name} numberOfLines={1}>{d.name || 'Untitled plan'}</Text><Text style={styles.meta}>{has ? 'Already on it' : d.stops.length + ' stop' + (d.stops.length === 1 ? '' : 's') + ', only you'}</Text></View>
            <Text style={[styles.tag, { color: C.thinking, borderColor: C.thinking }]}>DRAFT</Text>
          </Pressable>
        );
      })}
      <Pressable style={styles.row} accessibilityRole="button" testID="pick-new-plan" onPress={() => { onDone(); openPlanner(newDraft({ stops: [{ venue, at: null }] })); }}>
        <View style={styles.grow}><Text style={styles.name}>New plan here</Text><Text style={styles.meta}>Starts a draft with this stop</Text></View>
        <Icon name="plus" size={16} colour={C.fg} />
      </Pressable>
    </View>
  );
}

const styles = themed(() => StyleSheet.create({
  list: { gap: 6, padding: 10, borderRadius: 18, borderWidth: 1, borderColor: C.line, backgroundColor: C.surface },
  cap: { fontFamily: F.bodyBold, fontSize: 11, letterSpacing: 1, color: C.muted, textTransform: 'uppercase' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44, paddingHorizontal: 6 },
  grow: { flex: 1, minWidth: 0 },
  name: { fontFamily: F.bodyBold, fontSize: 14, color: C.fg },
  meta: { fontFamily: F.body, fontSize: 12, color: C.muted },
  tag: { fontFamily: F.bodyBold, fontSize: 10, letterSpacing: 1, borderWidth: 1, borderRadius: 8, paddingHorizontal: 6, paddingVertical: 2, overflow: 'hidden' }
}));
