// The Cruzy calendar, inside the app: this month and next as a grid of days. Days with a planned sesh get a glowing
// dot (green: you're in, amber: a friend's you can join). Events saved from the Events tab get a pink dot. Tap a day to see its seshes, or plan one on that day.
// Drafts (plans only you can see yet) show as a hollow amber ring. Anything that overlaps something else of yours gets a red
// mark on its day and a "Clashes with ..." line in the day's list (Sarah, 2026-11-30), so you see a double booking before you send.
// Seshes can be planned up to a year ahead (plan_sesh, migration 0043); days before today are shown dimmed. It reads the same planned seshes as "Coming up" and stores nothing new.
import React, { useEffect, useMemo, useState } from 'react';
import { rpc } from './session';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { ask } from './Ask';
import { unsaveEvent, useSavedEvents, type SavedEvent } from './savedEvents';
import type { Sesh as SeshT } from './api';
import Icon from './Icon';
import { Button } from './Parts';
import { C, F, fade, first, fmtTime, themed } from './theme';
import type { Venues } from './venues';
import { PLAN_AHEAD_DAYS } from './config';
import { useRemindersOn } from './reminders';
import { calendarItems, clashesWith, openPlanner, useDrafts, type CalItem, type Draft } from './plans';

const WEEKDAYS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const LONG_DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const dayKey = (d: Date) => d.getFullYear() + '-' + d.getMonth() + '-' + d.getDate();
const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const EVENT_PINK = '#FF4FA3';
const PARTNER = '#B57BFF';   // your partner's shared plans (0060, 0061)   // saved events, the same in every look

export default function CalendarView({ seshes, v, onBack, onOpen, onJoin, onPlanDay, onFree, friends }: {
  seshes: SeshT[]; v: Venues;
  onBack: () => void; onOpen: (id: string) => void; onJoin: (id: string) => void; onPlanDay: (day: Date) => void; onFree?: () => void; friends?: { id: string; name: string }[];
}) {
  const today = startOfDay(new Date());
  const [view, setView] = useState<'week' | 'month'>('week');
  const [remind, setRemind] = useRemindersOn();
  const drafts = useDrafts();
  const saved0 = useSavedEvents();
  // Friends who share plans with you (0060, both said yes): their plans show in your calendar as theirs, never as clashes.
  const [shares, setShares] = useState<{ friend: string; state: string }[]>([]);
  const [theirs, setTheirs] = useState<CalItem[]>([]);
  const nameOf = (id: string) => { const fr = (friends || []).filter((x) => x.id === id)[0]; return fr ? first(fr.name) : 'A friend'; };
  const loadShares = () => {
    rpc('my_plan_shares').then(async (l: any) => {
      if (!Array.isArray(l)) return;
      setShares(l);
      const out: CalItem[] = [];
      for (const x of l.filter((y: any) => y.state === 'on')) {
        try {
          const ps: any = await rpc('friend_plans', { p_friend: x.friend });
          (Array.isArray(ps) ? ps : []).forEach((p: any, i: number) => { const t = new Date(p.at).getTime(); out.push({ key: 'f' + x.friend + i, title: '💞 ' + nameOf(x.friend) + ': ' + (p.emoji ? p.emoji + ' ' : '') + p.name, start: t, end: t + 3 * 3600000, kind: 'friend' }); });
        } catch (e) { /* skip */ }
      }
      setTheirs(out);
    }, () => {});
  };
  useEffect(loadShares, []); // eslint-disable-line react-hooks/exhaustive-deps
  const answer = (friend: string, yes: boolean) => rpc(yes ? 'share_plans' : 'stop_sharing_plans', { p_friend: friend }).then(loadShares, () => {});
  const all = useMemo(() => calendarItems(seshes, drafts, saved0).concat(theirs).sort((a, b) => a.start - b.start), [seshes, drafts, saved0, theirs]);
  // What each thing on your calendar overlaps with, and the days that have a clash.
  const clashOf = useMemo(() => {
    const out: Record<string, CalItem[]> = {};
    all.forEach((x) => { const c = clashesWith(x.start, x.end, all, x.key); if (c.length) out[x.key] = c; });
    return out;
  }, [all]);
  const clashDays = useMemo(() => {
    const out: Record<string, boolean> = {};
    all.forEach((x) => { if (clashOf[x.key] && x.kind !== 'invite') out[dayKey(new Date(x.start))] = true; });
    return out;
  }, [all, clashOf]);
  const draftsByDay = useMemo(() => {
    const out: Record<string, Draft[]> = {};
    drafts.forEach((x) => { if (!x.edit) (out[dayKey(new Date(x.at))] = out[dayKey(new Date(x.at))] || []).push(x); });
    return out;
  }, [drafts]);
  const clashLine = (key: string) => {
    const c = clashOf[key];
    return c ? 'Clashes with ' + c.slice(0, 2).map((x) => x.title + ' (' + fmtTime(x.start) + ')').join(' and ') + (c.length > 2 ? ' and more' : '') : null;
  };
  const last = new Date(today); last.setDate(last.getDate() + PLAN_AHEAD_DAYS);
  const [month, setMonth] = useState(new Date(today.getFullYear(), today.getMonth(), 1));
  const [picked, setPicked] = useState<Date>(today);

  // The planned seshes by day.
  const byDay = useMemo(() => {
    const out: Record<string, SeshT[]> = {};
    for (const s of seshes) {
      if (!s.starts_at) continue;
      const d = new Date(s.starts_at);
      if (isNaN(d.getTime())) continue;
      (out[dayKey(d)] = out[dayKey(d)] || []).push(s);
    }
    for (const k of Object.keys(out)) out[k].sort((a, b) => new Date(a.starts_at || 0).getTime() - new Date(b.starts_at || 0).getTime());
    return out;
  }, [seshes]);
  // Saved events by day (kept on this phone, see savedEvents.ts).
  const saved = useSavedEvents();
  const eventsByDay = useMemo(() => {
    const out: Record<string, SavedEvent[]> = {};
    for (const e of saved) {
      // On every day it runs: a Sat-Sun festival ends at Mon 00:00, so the end counts from just before it.
      const d = startOfDay(new Date(e.starts_at));
      const last = new Date(Math.max(new Date(e.ends_at).getTime() - 1, d.getTime()));
      if (isNaN(d.getTime()) || isNaN(last.getTime())) continue;
      for (let i = 0; d <= last && i < 31; i++) { (out[dayKey(d)] = out[dayKey(d)] || []).push(e); d.setDate(d.getDate() + 1); }
    }
    return out;
  }, [saved]);

  // The grid: Monday-first weeks covering the month.
  const cells: (Date | null)[] = [];
  const lead = (month.getDay() + 6) % 7;
  for (let i = 0; i < lead; i++) cells.push(null);
  const days = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  for (let d = 1; d <= days; d++) cells.push(new Date(month.getFullYear(), month.getMonth(), d));
  while (cells.length % 7) cells.push(null);

  const thisMonth = month.getFullYear() === today.getFullYear() && month.getMonth() === today.getMonth();
  const lastMonth = month.getFullYear() === last.getFullYear() && month.getMonth() === last.getMonth();
  const plannable = (d: Date) => d >= today && d <= last;
  const list = byDay[dayKey(picked)] || [];
  const dayDrafts = draftsByDay[dayKey(picked)] || [];
  const events = eventsByDay[dayKey(picked)] || [];
  const openEvent = (e: SavedEvent) => ask(e.title, e.place + ', ' + (e.time_to_confirm ? 'time to confirm' : fmtTime(new Date(e.starts_at).getTime())), [
    ...(e.source_url ? [{ text: 'Get tickets', onPress: () => { Linking.openURL(e.source_url as string).catch(() => {}); } }] : []),
    { text: 'Take off my calendar', style: 'destructive' as const, onPress: () => unsaveEvent(e.id) },
    { text: 'Close', style: 'cancel' as const }
  ]);
  const pickedName = picked.getTime() === today.getTime() ? 'Today' : LONG_DAYS[picked.getDay()] + ' ' + picked.getDate() + ' ' + MONTHS[picked.getMonth()].slice(0, 3);

  return (
    <View style={styles.wrap}>
      <Pressable style={styles.back} onPress={onBack} accessibilityRole="button" accessibilityLabel="Back to Home">
        <Icon name="back" size={16} colour={C.muted} /><Text style={styles.backText}>Back to Home</Text>
      </Pressable>
      <View style={styles.headRow}>
        <View style={styles.grow}>
          <Text style={styles.eyebrow}>Your plans</Text>
          <Text style={styles.h1}>{view === 'week' ? 'This week' : MONTHS[month.getMonth()]}</Text>
        </View>
        {view === 'month' ? <>
        <Pressable style={[styles.round, thisMonth && styles.roundOff]} disabled={thisMonth} accessibilityRole="button" accessibilityLabel="Previous month"
          onPress={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))}>
          <Icon name="back" size={18} colour={thisMonth ? C.line : C.fg} />
        </Pressable>
        <Pressable style={[styles.round, lastMonth && styles.roundOff]} disabled={lastMonth} accessibilityRole="button" accessibilityLabel="Next month"
          onPress={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))}>
          <View style={{ transform: [{ scaleX: -1 }] }}><Icon name="back" size={18} colour={lastMonth ? C.line : C.fg} /></View>
        </Pressable>
        </> : null}
      </View>
      <View style={styles.seg}>
        {([['week', 'This week'], ['month', 'This month']] as const).map(([k, label]) => (
          <Pressable key={k} onPress={() => setView(k)} style={[styles.segBtn, view === k && styles.segOn]} accessibilityRole="button" accessibilityState={{ selected: view === k }} testID={'cal-view-' + k}>
            <Text style={[styles.segText, view === k && styles.segTextOn]}>{label}</Text>
          </Pressable>
        ))}
      </View>
      <Pressable onPress={() => setRemind(!remind)} style={styles.remind} accessibilityRole="switch" accessibilityState={{ checked: remind }} testID="cal-reminders">
        <Text style={styles.grow}><Text style={styles.itemTitle}>🔔 Reminders </Text><Text style={styles.muted}>the day before and an hour before</Text></Text>
        <View style={[styles.toggle, remind && { backgroundColor: C.on }]}><View style={[styles.knob, remind && { alignSelf: 'flex-end' }]} /></View>
      </Pressable>

      {onFree ? (
        // Free to go out (0031): you mark the times yourself, and only the crews and besties you pick see them. Your plans
        // and events are never shared (Sarah, 2026-11-30).
        <Pressable onPress={onFree} style={styles.remind} accessibilityRole="button" testID="cal-free">
          <Text style={styles.grow}><Text style={styles.itemTitle}>🙋 Free to go out? </Text><Text style={styles.muted}>Mark when you're free. Only friends you pick see it, never your plans.</Text></Text>
          <View style={{ transform: [{ scaleX: -1 }] }}><Icon name="back" size={16} colour={C.muted} /></View>
        </Pressable>
      ) : null}
      {shares.filter((x) => x.state === 'asked_me').map((x) => (
        <View key={x.friend} style={[styles.remind, { flexDirection: 'column', alignItems: 'stretch' }]}>
          <Text style={styles.itemTitle}>💞 {nameOf(x.friend)} wants to share plans as partners</Text>
          <Text style={styles.muted}>You'd each see the other's plans in your calendars (name and time only). One partner at a time; either of you can stop any time.</Text>
          <View style={styles.headRow}>
            <View style={styles.grow}><Button small label="Yes, share" onPress={() => answer(x.friend, true)} /></View>
            <View style={styles.grow}><Button small ghost label="No thanks" onPress={() => answer(x.friend, false)} /></View>
          </View>
        </View>
      ))}
      {view === 'week' ? (
        <View style={{ gap: 14 }}>
          {Array.from({ length: 7 }, (_, i) => { const day = new Date(today); day.setDate(day.getDate() + i); return day; }).map((day) => {
            const end = new Date(day); end.setDate(end.getDate() + 1);
            const list = all.filter((x) => x.start < end.getTime() && x.end > day.getTime() && (x.kind !== 'event' || x.start >= day.getTime() || day.getTime() === today.getTime()));
            const dayName = day.getTime() === today.getTime() ? 'Today' : LONG_DAYS[day.getDay()] + ' ' + day.getDate();
            return (
              <View key={day.getTime()} style={{ gap: 8 }}>
                <View style={styles.dayHead}><Text style={styles.h2}>{dayName}</Text>{clashDays[dayKey(day)] ? <Text style={styles.clash}>Clash</Text> : null}</View>
                {list.map((x) => {
                  const col = x.kind === 'event' ? EVENT_PINK : x.kind === 'draft' ? C.thinking : x.kind === 'invite' ? C.thinking : x.kind === 'friend' ? PARTNER : C.on;
                  const open = () => {
                    const id = x.key.slice(1);
                    if (x.kind === 'draft') { const dr = drafts.filter((y) => y.id === id)[0]; if (dr) openPlanner(dr); }
                    else if (x.kind === 'event') { const e = saved.filter((y) => y.id === id)[0]; if (e) openEvent(e); }
                    else if (x.kind === 'invite') onJoin(id); else if (x.kind !== 'friend') onOpen(id);
                  };
                  return (
                    <Pressable key={x.key} onPress={open} style={[styles.item, { borderColor: fade(col, 0.5) }, x.kind === 'draft' && { borderStyle: 'dashed' }]} accessibilityRole="button" accessibilityLabel={x.title}>
                      <Text style={[styles.time, { color: col }]}>{fmtTime(x.start)}</Text>
                      <View style={styles.grow}>
                        <Text style={styles.itemTitle} numberOfLines={1}>{x.kind === 'event' ? '\u{1F39F} ' : ''}{x.title}</Text>
                        <Text style={styles.muted} numberOfLines={1}>{x.kind === 'draft' ? 'Draft, only you can see it' : x.kind === 'invite' ? "You're invited" : x.kind === 'event' ? 'Saved event' : x.kind === 'friend' ? 'Your partner\'s plan' : "You're in"}</Text>
                        {clashLine(x.key) ? <Text style={styles.clash}>{clashLine(x.key)}</Text> : null}
                      </View>
                      {x.kind === 'friend' ? null : <Text style={[styles.act, { color: col }]}>{x.kind === 'invite' ? "I'm in" : x.kind === 'draft' ? 'Edit' : 'Open'}</Text>}
                    </Pressable>
                  );
                })}
                {!list.length ? <Pressable onPress={() => onPlanDay(day)} accessibilityRole="button"><Text style={styles.muted}>Nothing yet. <Text style={{ color: C.fg, fontFamily: F.bodyBold }}>+ Plan something</Text></Text></Pressable> : null}
              </View>
            );
          })}
        </View>
      ) : <>

      <View style={styles.card}>
        <View style={styles.week}>
          {WEEKDAYS.map((w, i) => <Text key={i} style={styles.weekday}>{w}</Text>)}
        </View>
        {Array.from({ length: cells.length / 7 }, (_, r) => (
          <View key={r} style={styles.week}>
            {cells.slice(r * 7, r * 7 + 7).map((d, i) => {
              if (!d) return <View key={i} style={styles.cell} />;
              const items = byDay[dayKey(d)] || [];
              const evs = eventsByDay[dayKey(d)] || [];
              const dr = draftsByDay[dayKey(d)] || [];
              const clash = !!clashDays[dayKey(d)];
              const isToday = d.getTime() === today.getTime();
              const isPicked = d.getTime() === picked.getTime();
              const open = plannable(d);
              return (
                <Pressable key={i} style={styles.cell} onPress={() => setPicked(d)} testID={'cal-day-' + d.getDate()}
                  accessibilityRole="button" accessibilityState={{ selected: isPicked }}
                  accessibilityLabel={LONG_DAYS[d.getDay()] + ' ' + d.getDate() + (clash ? ', has a clash' : '') + (dr.length ? ', ' + dr.length + ' draft' + (dr.length > 1 ? 's' : '') : '') + (items.length ? ', ' + items.length + ' planned' : '') + (evs.length ? ', ' + evs.length + ' saved event' + (evs.length > 1 ? 's' : '') : '')}>
                  <View style={[styles.day, isToday && styles.dayToday, isPicked && styles.dayPicked, clash && !isPicked && styles.dayClash]}>
                    <Text style={[styles.dayNum, !open && !items.length && styles.dayDim, isPicked && styles.dayNumPicked]}>{d.getDate()}</Text>
                  </View>
                  <View style={styles.dots}>
                    {items.slice(0, 3).map((s) => (
                      <View key={s.id} style={[styles.dot, { backgroundColor: s.am_member ? C.on : C.thinking, shadowColor: s.am_member ? C.on : C.thinking }]} />
                    ))}
                    {evs.slice(0, Math.max(0, 3 - items.length)).map((e) => (
                      <View key={e.id} style={[styles.dot, { backgroundColor: EVENT_PINK, shadowColor: EVENT_PINK }]} />
                    ))}
                    {theirs.some((t) => dayKey(new Date(t.start)) === dayKey(d)) ? <View style={[styles.dot, { backgroundColor: PARTNER, shadowColor: PARTNER }]} /> : null}
                    {dr.slice(0, Math.max(0, 3 - items.length - evs.length)).map((x) => (
                      <View key={x.id} style={[styles.dot, styles.ring]} />
                    ))}
                  </View>
                </Pressable>
              );
            })}
          </View>
        ))}
        <View style={styles.legend}>
          <View style={styles.legendItem}><View style={[styles.dot, { backgroundColor: C.on }]} /><Text style={styles.legendText}>You're in</Text></View>
          <View style={styles.legendItem}><View style={[styles.dot, { backgroundColor: C.thinking }]} /><Text style={styles.legendText}>A friend's, join in</Text></View>
          {saved.length ? <View style={styles.legendItem}><View style={[styles.dot, { backgroundColor: EVENT_PINK }]} /><Text style={styles.legendText}>Saved event</Text></View> : null}
          {drafts.length ? <View style={styles.legendItem}><View style={[styles.dot, styles.ring]} /><Text style={styles.legendText}>Draft</Text></View> : null}
          {Object.keys(clashDays).length ? <View style={styles.legendItem}><View style={[styles.dot, { backgroundColor: C.off }]} /><Text style={styles.legendText}>Clash</Text></View> : null}
        </View>
      </View>

      <View style={styles.dayHead}>
        <Text style={styles.h2}>{pickedName}</Text>
        <Text style={styles.muted}>{list.length ? list.length + ' planned' : events.length || dayDrafts.length ? '' : 'Nothing planned'}</Text>
      </View>
      {events.map((e) => (
        <Pressable key={e.id} style={[styles.item, { borderColor: fade(EVENT_PINK, 0.5) }]} onPress={() => openEvent(e)} testID={'cal-event-' + e.id}
          accessibilityRole="button" accessibilityLabel={'Saved event: ' + e.title}>
          <Text style={[styles.time, { color: EVENT_PINK }]}>{e.time_to_confirm ? 'TBC' : fmtTime(new Date(e.starts_at).getTime())}</Text>
          <View style={styles.grow}>
            <Text style={styles.itemTitle} numberOfLines={1}>{'\u{1F39F} ' + e.title}</Text>
            <Text style={styles.muted} numberOfLines={1}>{e.place}</Text>
            {clashLine('e' + e.id) ? <Text style={styles.clash}>{clashLine('e' + e.id)}</Text> : null}
          </View>
          <Text style={[styles.act, { color: EVENT_PINK }]}>More</Text>
        </Pressable>
      ))}
      {list.map((s) => {
        const at = s.locked_venue && v.byId[s.locked_venue] ? v.byId[s.locked_venue].name : null;
        return (
          <Pressable key={s.id} style={[styles.item, { borderColor: fade(s.am_member ? C.on : C.thinking, 0.5) }]}
            onPress={() => (s.am_member ? onOpen(s.id) : onJoin(s.id))} testID={'cal-sesh-' + s.id}
            accessibilityRole="button" accessibilityLabel={(s.am_member ? 'Open ' : "I'm in: ") + (s.mine ? 'your sesh' : first(s.creator_name) + "'s sesh")}>
            <Text style={[styles.time, { color: s.am_member ? C.on : C.thinking }]}>{fmtTime(new Date(s.starts_at as string).getTime())}</Text>
            <View style={styles.grow}>
              <Text style={styles.itemTitle} numberOfLines={1}>{(s as any).name || (s.mine ? 'Your sesh' : first(s.creator_name) + "'s sesh")}</Text>
              <Text style={styles.muted} numberOfLines={1}>{s.private ? 'Private, ' : ''}{s.members.length} in{at ? ', ' + at : ''}</Text>
              {clashLine('s' + s.id) ? <Text style={styles.clash}>{clashLine('s' + s.id)}</Text> : null}
            </View>
            <Text style={[styles.act, s.am_member ? { color: C.on } : null]}>{s.am_member ? 'Open' : "I'm in"}</Text>
          </Pressable>
        );
      })}
      {dayDrafts.map((x) => (
        <Pressable key={x.id} style={[styles.item, { borderColor: fade(C.thinking, 0.5), borderStyle: 'dashed' }]} onPress={() => openPlanner(x)} testID={'cal-draft-' + x.id}
          accessibilityRole="button" accessibilityLabel={'Draft: ' + (x.name || 'Untitled plan')}>
          <Text style={[styles.time, { color: C.thinking }]}>{fmtTime(x.at)}</Text>
          <View style={styles.grow}>
            <Text style={styles.itemTitle} numberOfLines={1}>{x.name || 'Untitled plan'}</Text>
            <Text style={styles.muted} numberOfLines={1}>Draft, only you can see it</Text>
            {clashLine('d' + x.id) ? <Text style={styles.clash}>{clashLine('d' + x.id)}</Text> : null}
          </View>
          <Text style={styles.act}>Edit</Text>
        </Pressable>
      ))}
      {plannable(picked)
        ? <Button icon="plus" label={'Plan a sesh ' + (picked.getTime() === today.getTime() ? 'today' : 'on ' + LONG_DAYS[picked.getDay()] + ' ' + picked.getDate())} onPress={() => onPlanDay(picked)} testID="cal-plan-day" />
        : <Text style={styles.muted}>{picked < today ? 'That day has been and gone.' : 'You can plan up to a year ahead.'}</Text>}
      </>}
    </View>
  );
}

const styles = themed(() => StyleSheet.create({
  wrap: { gap: 14 },
  grow: { flex: 1, minWidth: 0 },
  back: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', minHeight: 40 },
  backText: { fontFamily: F.bodyMid, fontSize: 15, color: C.muted },
  headRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  eyebrow: { fontFamily: F.bodyBold, fontSize: 12, letterSpacing: 1.4, textTransform: 'uppercase', color: C.muted },
  h1: { fontFamily: F.display, fontSize: 30, letterSpacing: -0.6, color: C.fg },
  h2: { fontFamily: F.displayBold, fontSize: 19, color: C.fg },
  muted: { fontFamily: F.body, fontSize: 14, lineHeight: 20, color: C.muted },
  round: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: C.surface, borderWidth: 1, borderColor: C.line },
  roundOff: { opacity: 0.5 },
  card: { backgroundColor: C.surface, borderRadius: 24, borderWidth: 1, borderColor: C.line, padding: 10, gap: 2 },
  week: { flexDirection: 'row' },
  weekday: { flex: 1, textAlign: 'center', fontFamily: F.bodyBold, fontSize: 12, color: C.muted, paddingVertical: 6 },
  cell: { flex: 1, alignItems: 'center', paddingVertical: 3, minHeight: 50 },
  day: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center' },
  dayToday: { borderWidth: 1.5, borderColor: C.fg },
  dayPicked: { backgroundColor: C.accent, borderWidth: 0 },
  dayNum: { fontFamily: F.bodyBold, fontSize: 15, color: C.fg },
  dayNumPicked: { color: C.accentInk },
  seg: { flexDirection: 'row', padding: 3, borderRadius: 20, borderWidth: 1, borderColor: C.line, backgroundColor: C.surface },
  segBtn: { flex: 1, minHeight: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  segOn: { backgroundColor: C.accent },
  segText: { fontFamily: F.bodyBold, fontSize: 14, color: C.fg },
  segTextOn: { color: C.accentInk },
  remind: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12, borderRadius: 16, borderWidth: 1, borderColor: C.line, backgroundColor: C.surface },
  toggle: { width: 44, height: 26, borderRadius: 13, padding: 3, backgroundColor: C.line },
  knob: { width: 20, height: 20, borderRadius: 10, backgroundColor: '#FFFFFF' },
  dayClash: { borderWidth: 2, borderColor: C.off },
  ring: { backgroundColor: 'transparent', borderWidth: 1.5, borderColor: C.thinking, shadowOpacity: 0 },
  clash: { fontFamily: F.bodyBold, fontSize: 12, color: C.off, marginTop: 2 },
  dayDim: { color: C.muted, opacity: 0.55 },
  dots: { flexDirection: 'row', gap: 3, height: 7, marginTop: 2 },
  dot: { width: 7, height: 7, borderRadius: 4, shadowOpacity: 0.9, shadowRadius: 4, shadowOffset: { width: 0, height: 0 } },
  legend: { flexDirection: 'row', gap: 16, justifyContent: 'center', paddingTop: 6, paddingBottom: 2 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  legendText: { fontFamily: F.body, fontSize: 12, color: C.muted },
  dayHead: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' },
  item: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: 18, backgroundColor: C.surface, borderWidth: 1.5 },
  time: { fontFamily: F.displayBold, fontSize: 16, minWidth: 64 },
  itemTitle: { fontFamily: F.bodyBold, fontSize: 16, color: C.fg },
  act: { fontFamily: F.bodyBold, fontSize: 14, color: C.thinking }
}));
