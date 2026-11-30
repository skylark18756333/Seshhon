// The planner (Sarah, 2026-11-30, "calm ticket and timeline"): one screen to put a plan together before anyone sees it.
// The plan is a ticket at the top (its name, day and who's coming) with a soft glow in your status colour, a real map
// of the stops, and the stops down a timeline. Hold a stop and drag it to change the order; a rough time per stop is
// optional. It's a draft kept on this phone (plans.ts) until you tap Send invites, which makes the planned sesh.
// PlansList is "Your plans": drafts, planned seshes and the live one, as the same tickets.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View, type GestureResponderEvent } from 'react-native';
import * as Haptics from 'expo-haptics';
import { LinearGradient } from 'expo-linear-gradient';
import { loadCrews, type CrawlStop, type CrewsState, type Friend, type Sesh as SeshT } from './api';
import CrawlMap from './CrawlMap';
import { walkMin } from './Crawl';
import Icon from './Icon';
import { Face } from './Parts';
import { calendarItems, clashesWith, deleteDraft, saveDraft, saveEdit, sendDraft, useDrafts, newDraft, PLAN_LENGTH, type Draft, type Who } from './plans';
import { useSavedEvents } from './savedEvents';
import type { ApiError } from './session';
import type { Frendzy } from './useFrendzy';
import { C, COLOURS, F, currentLook, first, fmtTime, themed } from './theme';
import { km, type Venues } from './venues';

const STOP_MAX = 12;
const STEP = 72;   // one stop row and the gap under it, for dragging
const WD = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
const MON = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const QUICK: [string, number, number][] = [['Arvo', 15, 0], ['Evening', 18, 0], ['Night', 19, 30], ['Late', 22, 0]];

// The ticket's colours in each look.
export function ticketColours(): [string, string] {
  const look = currentLook();
  return look === 'day' ? ['#FF7A45', '#E0407A'] : look === 'pop' ? ['#FF4FA0', '#8A4DFF'] : ['#E0407A', '#8A3FC0'];
}
function statusColour(f: Frendzy): string {
  const c = f.state && f.state.me ? f.state.me.colour : 'on';
  return COLOURS[c] || C.on;
}
function buzz() { try { Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light); } catch (e) { /* older app */ } }

/* ---------- the ticket ---------- */
export function PlanTicket({ at, title, note, tag, glow, faces, photos, onPress, children }: {
  at: number; title: string; note: string; tag: string; glow: string; faces: { id: string; name: string }[]; photos: Record<string, string>;
  onPress?: () => void; children?: React.ReactNode;
}) {
  const d = new Date(at);
  const body = (
    <LinearGradient colors={ticketColours()} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={[styles.ticket, { borderColor: glow, shadowColor: glow }]}>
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
export default function Planner({ f, v, draft: start, onClose, onSent, onDragging }: {
  f: Frendzy; v: Venues; draft: Draft; onClose: () => void; onSent: (seshId: string) => void; onDragging: (on: boolean) => void;
}) {
  const [d, setD] = useState<Draft>(start);
  const [crews, setCrews] = useState<CrewsState | null>(null);
  const [picking, setPicking] = useState(false);
  const [timeFor, setTimeFor] = useState<string | null>(null);
  const [query, setQuery] = useState('');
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
    if (d.stops.length >= STOP_MAX || d.stops.some((s) => s.venue === id)) return;
    change({ ...d, stops: d.stops.concat({ venue: id, at: null }) });
    setQuery('');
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
  const pickDay = (x: Date) => { const t = new Date(x); t.setHours(cur.getHours(), cur.getMinutes(), 0, 0); setAt(t.getTime()); };

  // Who
  const crewList = crews ? crews.crews.filter((c) => c.state === 'member') : [];
  const besties = crews ? crews.besties.filter((b) => b.state === 'accepted') : [];
  const me = f.state && f.state.me;
  const faces = useMemo(() => {
    const ids = d.who.kind === 'all' ? friends.map((x) => x.id) : d.who.kind === 'pick' ? d.who.ids : d.who.members;
    return ids.map((id) => friends.find((x) => x.id === id)).filter((x): x is Friend => !!x).map((x) => ({ id: x.id, name: x.name }));
  }, [d.who, friends]);
  const whoOk = d.who.kind !== 'pick' || d.who.ids.length > 0;

  // Search for a stop by name
  const q = query.trim().toLowerCase();
  const hits = q.length < 2 ? [] : v.list.filter((x) => !x.is_example && x.name.toLowerCase().indexOf(q) >= 0 && !d.stops.some((s) => s.venue === x.id)).slice(0, 5);

  const send = () => {
    if (busy || !whoOk) return;
    setBusy(true);
    (editing ? saveEdit(d) : sendDraft(d)).then((id) => {
      f.say(editing ? 'Changes saved. Everyone in it sees the new plan.' : d.who.kind === 'all' ? "Invites sent. Your friends can see it and say they're in." : 'Invites sent to ' + whoText(d.who, crews) + '.');
      f.refresh(); onSent(id);
    }, (e: ApiError | Error) => { f.say((e && e.message) || 'That did not send. Try again.'); }).then(() => setBusy(false));
  };

  return (
    <View style={styles.stack}>
      <View style={styles.headRow}>
        <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="Back" style={styles.round}><Icon name="back" size={18} colour={C.fg} /></Pressable>
        <Text style={[styles.draftTag, { color: editing ? C.logoBubble : C.thinking, borderColor: editing ? C.logoBubble : C.thinking }]}>{editing ? '✎ Editing your plan' : '● Draft, only you can see it'}</Text>
      </View>

      <PlanTicket at={d.at} title={d.name || 'Name your plan'} tag={(editing ? 'EDITING · ' : 'DRAFT · ') + fmtTime(d.at)} glow={glow} faces={faces} photos={f.photos}
        note={whoText(d.who, crews) + (d.stops.length ? ' · ' + d.stops.length + ' stop' + (d.stops.length === 1 ? '' : 's') : '')}>
        <TextInput value={d.name} onChangeText={(t) => change({ ...d, name: t.slice(0, 40) })} placeholder="Name your plan" placeholderTextColor="rgba(255,255,255,0.7)"
          style={styles.ticketInput} accessibilityLabel="Name your plan" maxLength={40} testID="plan-name" />
      </PlanTicket>

      <View style={styles.section}>
        <Text style={styles.label}>When</Text>
        {d.edit && d.edit.at <= Date.now() ? <Text style={styles.small}>It started at {fmtTime(d.at)}, so the time stays. You can still change the rest.</Text> : <>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
          {days.map((x, i) => {
            const on = same(x, cur);
            return (
              <Pressable key={i} onPress={() => pickDay(x)} style={[styles.chip, on && styles.chipOn]} accessibilityRole="button" accessibilityState={{ selected: on }}>
                <Text style={[styles.chipText, on && styles.chipTextOn]}>{i === 0 ? 'Tonight' : i === 1 ? 'Tmrw' : WD[x.getDay()].charAt(0) + WD[x.getDay()].slice(1).toLowerCase() + ' ' + x.getDate()}</Text>
              </Pressable>
            );
          })}
        </ScrollView>
        <View style={styles.timeRow}>
          <Pressable onPress={() => setAt(d.at - 15 * 60000)} style={styles.round} accessibilityRole="button" accessibilityLabel="15 minutes earlier"><Text style={styles.stepText}>−</Text></Pressable>
          <Text style={styles.timeBig}>{fmtTime(d.at)}</Text>
          <Pressable onPress={() => setAt(d.at + 15 * 60000)} style={styles.round} accessibilityRole="button" accessibilityLabel="15 minutes later"><Text style={styles.stepText}>+</Text></Pressable>
          <View style={styles.grow} />
          {QUICK.map(([label, h, m]) => (
            <Pressable key={label} onPress={() => { const t = new Date(d.at); t.setHours(h, m, 0, 0); setAt(t.getTime()); }} style={styles.mini} accessibilityRole="button">
              <Text style={styles.miniText}>{label}</Text>
            </Pressable>
          ))}
        </View>
        </>}
        {clash.length ? (
          <View style={styles.clash} testID="plan-clash">
            <Icon name="clock" size={14} colour={C.off} />
            <Text style={styles.clashText}>Clashes with {clash.slice(0, 2).map((x) => x.title + ' at ' + fmtTime(x.start)).join(' and ')}{clash.length > 2 ? ' and more' : ''}.</Text>
          </View>
        ) : null}
      </View>

      <View style={styles.section}>
        <Text style={styles.label}>Where</Text>
        <View style={styles.seg}>
          {([['set', "I'll pick the place"], ['vote', 'Let friends vote']] as const).map(([k, label]) => (
            <Pressable key={k} onPress={() => change({ ...d, place: k })} style={[styles.segBtn, place === k && styles.segOn]} accessibilityRole="button" accessibilityState={{ selected: place === k }} testID={'plan-place-' + k}>
              <Text style={[styles.segText, place === k && styles.segTextOn]}>{label}</Text>
            </Pressable>
          ))}
        </View>
      </View>
      {place === 'vote' ? <Text style={styles.small}>Friends vote on where to go once it's sent. You can still pick the place yourself later.</Text> : (
      <View style={styles.section}>
        <CrawlMap stops={crawlStops} v={v} meName={me ? me.name : ''} canAdd={d.stops.length < STOP_MAX} onVenue={() => {}} onAdd={addStop} />
        <View style={styles.search}>
          <Icon name="search" size={16} colour={C.muted} />
          <TextInput value={query} onChangeText={setQuery} placeholder="Search for a venue" placeholderTextColor={C.muted} style={styles.input}
            autoCorrect={false} autoCapitalize="none" accessibilityLabel="Search for a venue" testID="plan-search" />
        </View>
        {hits.map((x) => (
          <Pressable key={x.id} onPress={() => addStop(x.id)} style={styles.hit} accessibilityRole="button" accessibilityLabel={'Add ' + x.name}>
            <View style={styles.grow}><Text style={styles.stopName} numberOfLines={1}>{x.name}</Text><Text style={styles.small} numberOfLines={1}>{x.kind || 'Venue'}</Text></View>
            <Text style={[styles.addText, { color: glow }]}>+ Add</Text>
          </Pressable>
        ))}
      </View>

      )}
      {place === 'vote' ? null : d.stops.length ? (
        <View style={styles.section}>
          <View style={styles.between}><Text style={styles.label}>{d.stops.length > 1 ? 'The order' : 'The place'}</Text><Text style={styles.small}>Hold a stop and drag to move it</Text></View>
          <StopList d={d} name={name} pins={pins} glow={glow} timeFor={timeFor} onTimeFor={setTimeFor} onDragging={onDragging}
            onOrder={(stops) => change({ ...d, stops })} onRemove={removeStop}
            onTime={(venue, at) => change({ ...d, stops: d.stops.map((s) => (s.venue === venue ? { ...s, at } : s)) })} />
        </View>
      ) : <Text style={styles.small}>Tap a venue on the map or search to pick the place. Add more stops to make it a crawl. You stay right here while you add.</Text>}

      <View style={styles.section}>
        <Text style={styles.label}>Who's coming</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
          <Pressable onPress={() => { change({ ...d, who: { kind: 'all' } }); setPicking(false); }} style={[styles.chip, d.who.kind === 'all' && styles.chipOn]} accessibilityRole="button">
            <Text style={[styles.chipText, d.who.kind === 'all' && styles.chipTextOn]}>All friends</Text>
          </Pressable>
          {crewList.map((c) => {
            const on = d.who.kind === 'crew' && d.who.id === c.id;
            const members = c.members.filter((m) => m.state === 'member' && (!me || m.id !== me.id)).map((m) => m.id);
            return (
              <Pressable key={c.id} onPress={() => { change({ ...d, who: { kind: 'crew', id: c.id, label: c.name, members } }); setPicking(false); }} style={[styles.chip, on && styles.chipOn]} accessibilityRole="button">
                <Text style={[styles.chipText, on && styles.chipTextOn]}>{c.name}</Text>
              </Pressable>
            );
          })}
          {besties.map((b) => {
            const on = d.who.kind === 'bestie' && d.who.id === b.id;
            return (
              <Pressable key={b.id} onPress={() => { change({ ...d, who: { kind: 'bestie', id: b.id, label: b.name, members: [b.id] } }); setPicking(false); }} style={[styles.chip, on && styles.chipOn]} accessibilityRole="button">
                <Text style={[styles.chipText, on && styles.chipTextOn]}>{first(b.name)}</Text>
              </Pressable>
            );
          })}
          <Pressable onPress={() => { if (d.who.kind !== 'pick') change({ ...d, who: { kind: 'pick', ids: [] } }); setPicking(true); }} style={[styles.chip, d.who.kind === 'pick' && styles.chipOn]} accessibilityRole="button">
            <Text style={[styles.chipText, d.who.kind === 'pick' && styles.chipTextOn]}>Pick friends</Text>
          </Pressable>
        </ScrollView>
        {d.who.kind === 'pick' && picking ? (
          <View style={styles.pickWrap}>
            {friends.map((fr) => {
              const ids = d.who.kind === 'pick' ? d.who.ids : [];
              const on = ids.indexOf(fr.id) >= 0;
              return (
                <Pressable key={fr.id} onPress={() => change({ ...d, who: { kind: 'pick', ids: on ? ids.filter((x) => x !== fr.id) : ids.concat(fr.id) } })}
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

      <Pressable onPress={send} disabled={busy || !whoOk} accessibilityRole="button" testID="plan-send"
        style={({ pressed }) => [styles.go, (busy || !whoOk) && { opacity: 0.5 }, pressed && { transform: [{ scale: 0.98 }] }]}>
        <Text style={styles.goText}>{busy ? (editing ? 'Saving...' : 'Sending...') : !whoOk ? 'Pick at least one friend' : editing ? 'Save changes' : 'Send invites' + (d.who.kind === 'all' ? '' : ' to ' + whoText(d.who, crews))}</Text>
      </Pressable>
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
      <View style={{ height: 90 }} />
    </View>
  );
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
      onResponderGrant={() => { if (ref.current) ref.current.granted = true; }}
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

/* ---------- Your plans ---------- */
export function PlansList({ f, v, seshes, onBack, onNew, onEdit, onOpen }: {
  f: Frendzy; v: Venues; seshes: SeshT[]; onBack: () => void; onNew: () => void; onEdit: (d: Draft) => void; onOpen: (id: string) => void;
}) {
  const drafts = useDrafts();
  const [tab, setTab] = useState<'all' | 'drafts' | 'up' | 'live'>('all');
  const glow = statusColour(f);
  const friends: Friend[] = (f.state && f.state.friends) || [];
  const mine = seshes.filter((s) => s.am_member);
  const isLater = (s: SeshT) => !!s.starts_at && new Date(s.starts_at).getTime() > Date.now();
  const live = mine.filter((s) => !isLater(s));
  const up = mine.filter(isLater).sort((a, b) => new Date(a.starts_at || 0).getTime() - new Date(b.starts_at || 0).getTime());
  const seshTitle = (s: SeshT) => (s as any).name || (s.mine ? 'Your plan' : first(s.creator_name) + "'s plan");
  const facesOf = (s: SeshT) => s.members.filter((m) => !f.state || !f.state.me || m.id !== f.state.me.id).map((m) => ({ id: m.id, name: m.name }));
  const show = (k: string) => tab === 'all' || tab === k;
  const tabs: [typeof tab, string][] = [['all', 'All'], ['drafts', 'Drafts'], ['up', 'Upcoming'], ['live', 'Live']];
  return (
    <View style={styles.stack}>
      <View style={styles.headRow}>
        <Pressable onPress={onBack} accessibilityRole="button" accessibilityLabel="Back" style={styles.round}><Icon name="back" size={18} colour={C.fg} /></Pressable>
        <Text style={[styles.h1, styles.grow]}>Your plans</Text>
        <Pressable onPress={onNew} accessibilityRole="button" accessibilityLabel="New plan" style={[styles.round, { backgroundColor: C.accent }]} testID="plans-new">
          <Icon name="plus" size={18} colour={C.accentInk} />
        </Pressable>
      </View>
      <View style={styles.seg}>
        {tabs.map(([k, label]) => (
          <Pressable key={k} onPress={() => setTab(k)} style={[styles.segBtn, tab === k && styles.segOn]} accessibilityRole="button" accessibilityState={{ selected: tab === k }}>
            <Text style={[styles.segText, tab === k && styles.segTextOn]}>{label}</Text>
          </Pressable>
        ))}
      </View>
      {show('live') ? live.map((s) => (
        <PlanTicket key={s.id} at={new Date(s.starts_at || Date.now()).getTime()} title={seshTitle(s)} tag="● LIVE NOW" note={s.members.length + ' in'} glow={glow}
          faces={facesOf(s)} photos={f.photos} onPress={() => onOpen(s.id)} />
      )) : null}
      {show('drafts') ? drafts.map((d) => {
        const ids = d.who.kind === 'all' ? [] : d.who.kind === 'pick' ? d.who.ids : d.who.members;
        const fc = ids.map((id) => friends.find((x) => x.id === id)).filter((x): x is Friend => !!x).map((x) => ({ id: x.id, name: x.name }));
        return (
          <PlanTicket key={d.id} at={d.at} title={d.name || 'Untitled plan'} tag={'DRAFT · ' + fmtTime(d.at)} glow={glow} faces={fc} photos={f.photos}
            note={(d.stops.length ? d.stops.length + ' stop' + (d.stops.length === 1 ? '' : 's') : 'No stops yet') + ' · only you'} onPress={() => onEdit(d)} />
        );
      }) : null}
      {show('up') ? up.map((s) => (
        <PlanTicket key={s.id} at={new Date(s.starts_at as string).getTime()} title={seshTitle(s)} tag={'UPCOMING · ' + fmtTime(s.starts_at)} glow={glow}
          note={s.members.length + ' in' + (s.locked_venue && v.byId[s.locked_venue] ? ' · ' + v.byId[s.locked_venue].name : '')} faces={facesOf(s)} photos={f.photos} onPress={() => onOpen(s.id)} />
      )) : null}
      {!drafts.length && !up.length && !live.length ? (
        <View style={styles.empty}>
          <Text style={styles.stopName}>Nothing planned yet</Text>
          <Text style={styles.small}>Start a plan, add a few spots and pick who's coming. It stays a draft until you send it.</Text>
          <Pressable onPress={onNew} style={styles.go} accessibilityRole="button"><Text style={styles.goText}>Start a plan</Text></Pressable>
        </View>
      ) : null}
      <View style={{ height: 90 }} />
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
  mini: { minHeight: 30, paddingHorizontal: 10, borderRadius: 15, borderWidth: 1, borderColor: C.line, alignItems: 'center', justifyContent: 'center' },
  miniText: { fontFamily: F.bodyBold, fontSize: 12, color: C.fg },
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44, paddingHorizontal: 14, borderRadius: 22, borderWidth: 1, borderColor: C.line, backgroundColor: C.surface },
  input: { flex: 1, fontFamily: F.body, fontSize: 15, color: C.fg, paddingVertical: 6 },
  hit: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12, borderRadius: 16, borderWidth: 1, borderColor: C.line, backgroundColor: C.surface },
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
  clash: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 10, borderRadius: 14, borderWidth: 1, borderColor: C.off },
  clashText: { flex: 1, fontFamily: F.bodyMid, fontSize: 13, color: C.fg },
  empty: { gap: 10, padding: 16, borderRadius: 20, borderWidth: 1, borderColor: C.line, backgroundColor: C.surface }
}));
