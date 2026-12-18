// Your plans: the Cruzy social calendar (Sarah, 2026-11-30). A real calendar first: a month grid (or a week strip) with a
// dot for everything on a day, today ringed, a red ring on a day with a clash; swipe or use the arrows to move. Tap a day
// to see its plans under it, and tap a plan to open its sesh page (a draft opens the planner, a saved event its details).
// Plans show their own names (sesh_details, 0044). Your partner's shared plans (0060, 0061) show in their own colour and
// never count as clashes. Reminders and "Free to go out" sit behind the settings button so the calendar comes first.
// Seshes can be planned up to a year ahead (plan_sesh, 0043). Nothing new is stored here.
// Holidays (Sarah, 2026-12-15, holidays.ts): public holidays for your state (from the phone's time zone, or picked in
// settings, or all of Australia) show as a blue day with a blue dot; special days (Mother's Day, Women's Day, faith days)
// as a blue ring.
// Phone calendar (deviceCalendar.ts): opt-in, read-only; your own events (Google Calendar and others on the phone) show
// in grey and count as clashes with plans. Read on the phone only, never sent or stored. The month's holidays are listed under the calendar and tapping one picks its day.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Linking, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { ask } from './Ask';
import { unsaveEvent, useSavedEvents, type SavedEvent } from './savedEvents';
import type { Sesh as SeshT } from './api';
import Icon from './Icon';
import { Button } from './Parts';
import { C, F, fade, first, fmtTime, themed } from './theme';
import type { Venues } from './venues';
import { PLAN_AHEAD_DAYS } from './config';
import { useRemindersOn } from './reminders';
import { rpc } from './session';
import { calendarItems, clashesWith, openPlanner, useDrafts, type CalItem } from './plans';
import { occasionOf, occasionTitle } from './occasions';
import { hangoutOf, type Details } from './SeshDetails';
import { PHONE_CALENDAR_AVAILABLE, isHidden, phoneCalendars, useHiddenPhoneItems, useOffCalendars, usePhoneCalendarOn, usePhoneEvents, type PhoneCal } from './deviceCalendar';
import { holidayKey, holidayLine, holidayMap, STATES, useHolidayPrefs, type Holiday } from './holidays';

const WEEKDAYS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const LONG_DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const SHORT_DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const DAY = 86400000;
const EVENT_PINK = '#FF4FA3';   // saved events, the same in every look
const PARTNER = '#B57BFF';      // your partner's shared plans
const HOLIDAY = '#38C6F4';
const BUSY = '#8A8FA3';         // your phone calendar's events      // public holidays (solid) and special days (ring)

const dayKey = (d: Date) => d.getFullYear() + '-' + d.getMonth() + '-' + d.getDate();
const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const mondayOf = (d: Date) => { const m = startOfDay(d); m.setDate(m.getDate() - ((m.getDay() + 6) % 7)); return m; };

// Each planned sesh's own name, emoji, occasion or hangout, read once per sesh while the calendar is open.
const nameCache: Record<string, Details | null> = {};
function useSeshNames(ids: string[]): Record<string, Details | null> {
  const [, setTick] = useState(0);
  const key = ids.join(',');
  useEffect(() => {
    let live = true;
    ids.filter((id) => !(id in nameCache)).forEach((id) => {
      nameCache[id] = null;
      rpc<Details | null>('sesh_details', { p_sesh: id }).then((d) => { nameCache[id] = d || null; if (live) setTick((n) => n + 1); }, () => {});
    });
    return () => { live = false; };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return nameCache;
}
function seshTitle(d: Details | null | undefined, fallback: string): string {
  if (!d) return fallback;
  const occ = occasionOf(d.occasion), hang = hangoutOf(d);
  const emoji = d.emoji || (occ ? occ.emoji : hang ? hang[1] : '');
  const name = d.name || (occ ? occasionTitle(occ) : hang ? hang[2] + ' catch-up' : fallback);
  return (emoji ? emoji + ' ' : '') + name;
}

export default function CalendarView({ seshes, v, onBack, onOpen, onJoin, onPlanDay, onFree, friends }: {
  seshes: SeshT[]; v: Venues;
  onBack: () => void; onOpen: (id: string) => void; onJoin: (id: string) => void; onPlanDay: (day: Date) => void; onFree?: () => void; friends?: { id: string; name: string }[];
}) {
  const today = startOfDay(new Date());
  const last = new Date(today.getTime() + PLAN_AHEAD_DAYS * DAY);
  const [view, setView] = useState<'month' | 'week'>('month');
  const [month, setMonth] = useState(new Date(today.getFullYear(), today.getMonth(), 1));
  const [picked, setPicked] = useState<Date>(today);
  const [settings, setSettings] = useState(false);
  const [remind, setRemind] = useRemindersOn();
  const [hp, setHp] = useHolidayPrefs();
  const hols = useMemo(() => holidayMap([today.getFullYear(), today.getFullYear() + 1], hp.state, hp.specials), [hp.state, hp.specials, today.getFullYear()]); // eslint-disable-line react-hooks/exhaustive-deps
  const holsOn = (d: Date): Holiday[] => hols[holidayKey(d)] || [];
  const [phoneOn, setPhoneOn] = usePhoneCalendarOn();
  const [phoneRefused, setPhoneRefused] = useState(false);
  const drafts = useDrafts();
  const saved = useSavedEvents();
  const names = useSeshNames(seshes.filter((s) => s.starts_at).map((s) => s.id));

  // Your partner's shared plans, and their ask if they've asked.
  const [shares, setShares] = useState<{ friend: string; state: string }[]>([]);
  const [theirs, setTheirs] = useState<CalItem[]>([]);
  const nameOf = (id: string) => { const fr = (friends || []).filter((x) => x.id === id)[0]; return fr ? first(fr.name) : 'Your partner'; };
  const loadShares = () => {
    rpc('my_plan_shares').then(async (l: any) => {
      if (!Array.isArray(l)) return;
      setShares(l);
      const out: CalItem[] = [];
      for (const x of l.filter((y: any) => y.state === 'on')) {
        try {
          const ps: any = await rpc('friend_plans', { p_friend: x.friend });
          (Array.isArray(ps) ? ps : []).forEach((p: any, i: number) => { const t = new Date(p.at).getTime(); out.push({ key: 'f' + x.friend + i, title: (p.emoji ? p.emoji + ' ' : '') + p.name, start: t, end: t + 3 * 3600000, kind: 'friend' }); });
        } catch (e) { /* skip */ }
      }
      setTheirs(out);
    }, () => {});
  };
  useEffect(loadShares, []); // eslint-disable-line react-hooks/exhaustive-deps
  const partner = shares.filter((x) => x.state === 'on')[0];
  const answer = (friend: string, yes: boolean) => rpc(yes ? 'share_plans' : 'stop_sharing_plans', { p_friend: friend }).then(loadShares, () => {});

  // Your phone calendar for the month on show (and a week either side, for the week view).
  const rangeFrom = new Date(month.getFullYear(), month.getMonth(), -7), rangeTo = new Date(month.getFullYear(), month.getMonth() + 1, 8);
  const [offCals, toggleCal] = useOffCalendars();
  const [cals, setCals] = useState<PhoneCal[]>([]);
  const [showCals, setShowCals] = useState(false);
  useEffect(() => { if (phoneOn) phoneCalendars().then(setCals, () => setCals([])); else setCals([]); }, [phoneOn]);
  const allBusy = usePhoneEvents(phoneOn, rangeFrom, rangeTo, offCals);
  // Items you've hidden from Cruzy (one, or every one with that name) stay out of the calendar and clashes.
  const { hidden, hideOne, hideAll, showAll } = useHiddenPhoneItems();
  const busy = useMemo(() => allBusy.filter((b) => !isHidden(hidden, b)), [allBusy, hidden]);
  const hiddenCount = hidden.keys.length + hidden.titles.length;
  const [hideOpen, setHideOpen] = useState<string | null>(null);   // the phone item whose Hide buttons are showing

  // Everything on the calendar, with the plans' real names.
  const all = useMemo(() => calendarItems(seshes, drafts, saved).map((x) => {
    if (x.key.charAt(0) !== 's') return x;
    const s = seshes.filter((y) => 's' + y.id === x.key)[0];
    return { ...x, title: seshTitle(names[x.key.slice(1)], s && s.mine ? 'Your plan' : s ? first(s.creator_name || 'A friend') + "'s plan" : x.title) };
  }).concat(theirs, busy.map((b) => ({ key: b.key, title: b.title, start: b.start, end: b.end, kind: 'busy' as const, allDay: b.allDay })))
    .sort((a, b) => a.start - b.start), [seshes, drafts, saved, theirs, names, busy]);
  const clashOf = useMemo(() => {
    const out: Record<string, CalItem[]> = {};
    const timed = all.filter((x) => !x.allDay);   // an all-day event in your phone calendar doesn't make you busy
    all.forEach((x) => { if (x.kind === 'friend' || x.kind === 'busy') return; const c = clashesWith(x.start, x.end, timed, x.key); if (c.length) out[x.key] = c; });
    return out;
  }, [all]);
  const onDay = (d: Date) => { const a = d.getTime(), b = a + DAY; return all.filter((x) => x.start < b && Math.max(x.end - 1, x.start) >= a && (x.kind !== 'event' || x.start >= a || a === today.getTime())); };
  const clashOn = (d: Date) => onDay(d).some((x) => clashOf[x.key] && x.kind !== 'invite');
  const colourOf = (x: CalItem) => (x.kind === 'event' ? EVENT_PINK : x.kind === 'draft' || x.kind === 'invite' ? C.thinking : x.kind === 'friend' ? PARTNER : x.kind === 'busy' ? BUSY : C.on);

  const connectCard = Platform.OS === 'android' ? (
    <>
        <View style={[styles.connect, phoneOn && styles.connectOn]} testID="cal-connect">
          <Text style={{ fontSize: 22 }}>📅</Text>
          <View style={styles.grow}>
            <Text style={styles.itemTitle}>{phoneOn ? 'Your calendar is connected' : 'Connect your calendar'}</Text>
            <Text style={styles.muted}>
              {!PHONE_CALENDAR_AVAILABLE ? 'Install the latest Cruzy app to see Google, Samsung and other calendars here.'
                : phoneRefused ? "Calendar access is off for Cruzy. Tap Settings, then Permissions, then Calendar, and pick Allow."
                : phoneOn ? (busy.length ? 'Your events show in grey. ' : 'No events found this month. ') + 'Read only, stays on your phone.'
                : 'See your Google, Samsung or Outlook events here, so plans never clash. Read only, stays on your phone.'}
            </Text>
          </View>
          {phoneOn && cals.length ? (
            <Pressable onPress={() => setShowCals((x) => !x)} hitSlop={8} accessibilityRole="button" testID="cal-pick">
              <Text style={[styles.muted, { color: HOLIDAY, fontFamily: F.bodyBold }]}>{showCals ? 'Done' : 'Calendars'}</Text>
            </Pressable>
          ) : null}
          {PHONE_CALENDAR_AVAILABLE ? (
            phoneRefused
              ? <Button small label="Settings" onPress={() => { Linking.openSettings().catch(() => {}); setPhoneRefused(false); }} testID="cal-connect-settings" />
              : <Button small ghost={phoneOn} label={phoneOn ? 'Turn off' : 'Connect'} onPress={() => setPhoneOn(!phoneOn).then((ok) => setPhoneRefused(!ok))} testID="cal-connect-btn" />
          ) : null}
        </View>
      {phoneOn && showCals ? (
        <View style={[styles.card, { paddingVertical: 8 }]} testID="cal-pick-list">
          <Text style={[styles.eyebrow, { paddingHorizontal: 4, paddingBottom: 2 }]}>Calendars on this phone</Text>
          {cals.map((c) => {
            const shown = !offCals.includes(c.id);
            return (
              <Pressable key={c.id} onPress={() => toggleCal(c.id)} style={styles.setRow} accessibilityRole="switch" accessibilityState={{ checked: shown }}>
                <View style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: c.colour }} />
                <Text style={styles.grow} numberOfLines={2}><Text style={styles.itemTitle}>{c.title}{'\n'}</Text><Text style={styles.muted}>{c.account}</Text></Text>
                <View style={[styles.toggle, shown && { backgroundColor: C.on }]}><View style={[styles.knob, shown && { alignSelf: 'flex-end' }]} /></View>
              </Pressable>
            );
          })}
          <Text style={[styles.muted, { padding: 4 }]}>Switch off any calendar you don't want in Cruzy, like a work one. Your choice stays on this phone.</Text>
        </View>
      ) : null}
    </>
  ) : null;

  // Swipe left or right on the calendar to move a month (or a week).
  const swipe = useRef<number | null>(null);
  const move = (n: number) => {
    if (view === 'month') {
      const m = new Date(month.getFullYear(), month.getMonth() + n, 1);
      if (m < new Date(today.getFullYear(), today.getMonth(), 1) || m > last) return;
      setMonth(m);
    } else {
      const p = new Date(picked.getTime() + n * 7 * DAY);
      if (mondayOf(p) < mondayOf(today) || p > last) return;
      setPicked(startOfDay(p)); setMonth(new Date(p.getFullYear(), p.getMonth(), 1));
    }
  };

  const cells: (Date | null)[] = [];
  if (view === 'month') {
    const lead = (month.getDay() + 6) % 7;
    for (let i = 0; i < lead; i++) cells.push(null);
    const n = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
    for (let d = 1; d <= n; d++) cells.push(new Date(month.getFullYear(), month.getMonth(), d));
    while (cells.length % 7) cells.push(null);
  } else {
    const mon = mondayOf(picked);
    for (let i = 0; i < 7; i++) cells.push(new Date(mon.getTime() + i * DAY + 3600000 * 2)); // +2h keeps DST days on their date
    for (let i = 0; i < 7; i++) cells[i] = startOfDay(cells[i] as Date);
  }
  const plannable = (d: Date) => d >= today && d <= last;
  const list = onDay(picked);
  const pickedName = picked.getTime() === today.getTime() ? 'Today' : LONG_DAYS[picked.getDay()] + ' ' + picked.getDate() + ' ' + MONTHS[picked.getMonth()].slice(0, 3);
  const openEvent = (e: SavedEvent) => ask(e.title, e.place + ', ' + (e.time_to_confirm ? 'time to confirm' : fmtTime(new Date(e.starts_at).getTime())), [
    ...(e.source_url ? [{ text: 'Get tickets', onPress: () => { Linking.openURL(e.source_url as string).catch(() => {}); } }] : []),
    { text: 'Take off my calendar', style: 'destructive' as const, onPress: () => unsaveEvent(e.id) },
    { text: 'Close', style: 'cancel' as const }
  ]);
  const openItem = (x: CalItem) => {
    const id = x.key.slice(1);
    if (x.kind === 'draft') { const dr = drafts.filter((y) => y.id === id)[0]; if (dr) openPlanner(dr); }
    else if (x.kind === 'event') { const e = saved.filter((y) => y.id === id)[0]; if (e) openEvent(e); }
    else if (x.kind === 'invite') onJoin(id);
    else if (x.kind === 'plan') onOpen(id);
  };
  const clashLine = (key: string) => {
    const c = clashOf[key];
    return c ? 'Clashes with ' + c.slice(0, 2).map((x) => x.title + ' (' + fmtTime(x.start) + ')').join(' and ') + (c.length > 2 ? ' and more' : '') : null;
  };
  const venueOf = (x: CalItem) => {
    const s = x.kind === 'plan' || x.kind === 'invite' ? seshes.filter((y) => 's' + y.id === x.key)[0] : null;
    return s && s.locked_venue && v.byId[s.locked_venue] ? v.byId[s.locked_venue].name : null;
  };
  const asks = shares.filter((x) => x.state === 'asked_me');

  return (
    <View style={styles.wrap}>
      <View style={styles.headRow}>
        <Pressable style={styles.round} onPress={onBack} accessibilityRole="button" accessibilityLabel="Back to Home"><Icon name="back" size={18} colour={C.fg} /></Pressable>
        <View style={styles.grow}>
          <Text style={styles.eyebrow}>Your plans</Text>
          <Text style={styles.h1}>{MONTHS[(view === 'month' ? month : picked).getMonth()]}</Text>
        </View>
        <Pressable style={[styles.round, settings && { backgroundColor: C.accent, borderColor: C.accent }]} onPress={() => setSettings((x) => !x)} accessibilityRole="button" accessibilityLabel="Calendar settings" testID="cal-settings">
          <Text style={{ fontSize: 18 }}>⚙️</Text>
        </Pressable>
      </View>

      {settings ? (
        <View style={styles.card}>
          <Pressable onPress={() => setRemind(!remind)} style={styles.setRow} accessibilityRole="switch" accessibilityState={{ checked: remind }} testID="cal-reminders">
            <Text style={styles.grow}><Text style={styles.itemTitle}>🔔 Reminders{'\n'}</Text><Text style={styles.muted}>The day before and an hour before each plan</Text></Text>
            <View style={[styles.toggle, remind && { backgroundColor: C.on }]}><View style={[styles.knob, remind && { alignSelf: 'flex-end' }]} /></View>
          </Pressable>
          {onFree ? (
            <Pressable onPress={onFree} style={styles.setRow} accessibilityRole="button" testID="cal-free">
              <Text style={styles.grow}><Text style={styles.itemTitle}>🙋 Free to go out?{'\n'}</Text><Text style={styles.muted}>Mark when you're free. Only friends you pick see it, never your plans.</Text></Text>
              <View style={{ transform: [{ scaleX: -1 }] }}><Icon name="back" size={16} colour={C.muted} /></View>
            </Pressable>
          ) : null}
          <View style={styles.setRow}>
            <Text style={styles.grow}><Text style={styles.itemTitle}>🗓️ Public holidays for{'\n'}</Text><Text style={styles.muted}>Set from your phone's time zone. Change it if you're somewhere else.</Text></Text>
          </View>
          <View style={styles.chips}>
            {([...STATES, 'AU'] as const).map((st) => (
              <Pressable key={st} onPress={() => setHp({ state: st })} style={[styles.chip, hp.state === st && styles.chipOn]} accessibilityRole="button" accessibilityState={{ selected: hp.state === st }} testID={'cal-state-' + st}>
                <Text style={[styles.chipText, hp.state === st && styles.chipTextOn]}>{st === 'AU' ? 'All of Australia' : st}</Text>
              </Pressable>
            ))}
          </View>
          <Pressable onPress={() => setHp({ specials: !hp.specials })} style={styles.setRow} accessibilityRole="switch" accessibilityState={{ checked: hp.specials }} testID="cal-specials">
            <Text style={styles.grow}><Text style={styles.itemTitle}>💐 Special days{'\n'}</Text><Text style={styles.muted}>Mother's and Father's Day, Women's Day, religious and cultural days</Text></Text>
            <View style={[styles.toggle, hp.specials && { backgroundColor: C.on }]}><View style={[styles.knob, hp.specials && { alignSelf: 'flex-end' }]} /></View>
          </Pressable>
          {phoneOn ? connectCard : null}
          {phoneOn && hiddenCount ? (
            <Pressable onPress={showAll} style={styles.setRow} accessibilityRole="button" testID="cal-unhide">
              <Text style={styles.grow}><Text style={styles.itemTitle}>Hidden phone items{'\n'}</Text><Text style={styles.muted}>{hiddenCount === 1 ? '1 item or name hidden' : hiddenCount + ' items or names hidden'} from Cruzy. Your phone calendar isn't changed.</Text></Text>
              <Text style={[styles.muted, { color: HOLIDAY, fontFamily: F.bodyBold }]}>Show again</Text>
            </Pressable>
          ) : null}
          {partner ? <Text style={styles.muted}>💞 Sharing plans with {nameOf(partner.friend)}. Stop it from their profile.</Text> : null}
        </View>
      ) : null}

      {asks.map((x) => (
        <View key={x.friend} style={[styles.card, { gap: 8 }]}>
          <Text style={styles.itemTitle}>💞 {nameOf(x.friend)} wants to share plans as partners</Text>
          <Text style={styles.muted}>You'd each see the other's plans (name and time only). Either of you can stop any time.</Text>
          <View style={styles.headRow}>
            <View style={styles.grow}><Button small label="Yes, share" onPress={() => answer(x.friend, true)} /></View>
            <View style={styles.grow}><Button small ghost label="No thanks" onPress={() => answer(x.friend, false)} /></View>
          </View>
        </View>
      ))}

      {phoneOn ? null : connectCard}

      <View style={styles.seg}>
        {([['month', 'Month'], ['week', 'Week']] as const).map(([k, label]) => (
          <Pressable key={k} onPress={() => setView(k)} style={[styles.segBtn, view === k && styles.segOn]} accessibilityRole="button" accessibilityState={{ selected: view === k }} testID={'cal-view-' + k}>
            <Text style={[styles.segText, view === k && styles.segTextOn]}>{label}</Text>
          </Pressable>
        ))}
      </View>

      <View style={styles.card} onTouchStart={(e) => { swipe.current = e.nativeEvent.pageX; }}
        onTouchEnd={(e) => { const s = swipe.current; swipe.current = null; if (s === null) return; const dx = e.nativeEvent.pageX - s; if (Math.abs(dx) > 60) move(dx < 0 ? 1 : -1); }}>
        <View style={styles.navRow}>
          <Pressable onPress={() => move(-1)} hitSlop={10} accessibilityRole="button" accessibilityLabel={view === 'month' ? 'Previous month' : 'Previous week'} style={styles.navBtn}><Icon name="back" size={16} colour={C.fg} /></Pressable>
          <Text style={styles.navText}>{view === 'month' ? MONTHS[month.getMonth()] + ' ' + month.getFullYear() : 'Week of ' + mondayOf(picked).getDate() + ' ' + MONTHS[mondayOf(picked).getMonth()].slice(0, 3)}</Text>
          <Pressable onPress={() => move(1)} hitSlop={10} accessibilityRole="button" accessibilityLabel={view === 'month' ? 'Next month' : 'Next week'} style={styles.navBtn}><View style={{ transform: [{ scaleX: -1 }] }}><Icon name="back" size={16} colour={C.fg} /></View></Pressable>
        </View>
        <View style={styles.week}>
          {(view === 'month' ? WEEKDAYS : cells.map((d) => SHORT_DAYS[(d as Date).getDay()])).map((w, i) => <Text key={i} style={styles.weekday}>{w}</Text>)}
        </View>
        {Array.from({ length: cells.length / 7 }, (_, r) => (
          <View key={r} style={styles.week}>
            {cells.slice(r * 7, r * 7 + 7).map((d, i) => {
              if (!d) return <View key={i} style={styles.cell} />;
              const items = onDay(d), hs = holsOn(d), pubHol = hs.some((h) => h.kind === 'public');
              const isToday = d.getTime() === today.getTime(), isPicked = d.getTime() === picked.getTime(), clash = clashOn(d);
              return (
                <Pressable key={i} style={[styles.cell, view === 'week' && styles.cellWeek]} onPress={() => setPicked(d)} testID={'cal-day-' + d.getDate()}
                  accessibilityRole="button" accessibilityState={{ selected: isPicked }}
                  accessibilityLabel={LONG_DAYS[d.getDay()] + ' ' + d.getDate() + (hs.length ? ', ' + hs.map((h) => h.name).join(', ') : '') + (items.length ? ', ' + items.length + ' on' : '') + (clash ? ', has a clash' : '')}>
                  <View style={[styles.day, isToday && styles.dayToday, clash && styles.dayClash, isPicked && styles.dayPicked]}>
                    <Text style={[styles.dayNum, pubHol && { color: HOLIDAY }, d < today && styles.dayDim, isPicked && styles.dayNumPicked]}>{d.getDate()}</Text>
                  </View>
                  <View style={styles.dots}>
                    {hs.length ? <View style={[styles.dot, { backgroundColor: HOLIDAY, shadowColor: HOLIDAY }, !pubHol && styles.holRing]} /> : null}
                    {items.slice(0, hs.length ? 2 : 3).map((x) => <View key={x.key} style={[styles.dot, { backgroundColor: colourOf(x), shadowColor: colourOf(x) }, x.kind === 'draft' && styles.ring]} />)}
                  </View>
                </Pressable>
              );
            })}
          </View>
        ))}
      </View>

      {view === 'month' ? (() => {
        const n = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
        const rows: [Date, Holiday][] = [];
        for (let i = 1; i <= n; i++) { const d = new Date(month.getFullYear(), month.getMonth(), i); holsOn(d).forEach((h) => rows.push([d, h])); }
        if (!rows.length) return null;
        return (
          <View style={[styles.card, { paddingVertical: 8 }]} testID="cal-month-holidays">
            <Text style={[styles.eyebrow, { paddingHorizontal: 4, paddingBottom: 2 }]}>Holidays and special days</Text>
            {rows.map(([d, h], i) => (
              <Pressable key={i} onPress={() => setPicked(d)} style={styles.holRow} accessibilityRole="button" accessibilityLabel={h.name + ', ' + LONG_DAYS[d.getDay()] + ' ' + d.getDate()}>
                <Text style={[styles.holDate, { color: h.kind === 'public' ? HOLIDAY : C.muted }]}>{SHORT_DAYS[d.getDay()]} {d.getDate()}</Text>
                <Text style={styles.grow} numberOfLines={1}><Text style={styles.holName}>{h.emoji} {h.name}</Text>{h.kind === 'public' && (hp.state === 'AU' || h.part || h.area) ? <Text style={styles.muted}>{'  ' + holidayLine(h, hp.state).replace('Public holiday ', '')}</Text> : null}</Text>
              </Pressable>
            ))}
          </View>
        );
      })() : null}

      <View style={styles.dayHead}>
        <Text style={styles.h2}>{pickedName}</Text>
        <Text style={styles.muted}>{list.length ? list.length + ' on' : ''}</Text>
      </View>
      {holsOn(picked).map((h, i) => (
        <View key={'h' + i} style={[styles.item, { borderColor: fade(HOLIDAY, 0.55) }, h.kind === 'special' && { borderStyle: 'dashed' }]} testID={'cal-holiday-' + i}>
          <View style={[styles.bar, { backgroundColor: HOLIDAY }]} />
          <Text style={{ fontSize: 22, minWidth: 62, textAlign: 'center' }}>{h.emoji}</Text>
          <View style={styles.grow}>
            <Text style={styles.itemTitle} numberOfLines={1}>{h.name}</Text>
            <Text style={styles.muted} numberOfLines={2}>{holidayLine(h, hp.state)}</Text>
          </View>
        </View>
      ))}
      {list.map((x) => {
        const col = colourOf(x), where = venueOf(x), canOpen = x.kind !== 'friend' && x.kind !== 'busy', phone = x.kind === 'busy';
        const row = (
          <Pressable key={x.key} onPress={() => (phone ? setHideOpen((k) => (k === x.key ? null : x.key)) : openItem(x))} disabled={!canOpen && !phone} testID={'cal-item-' + x.key}
            style={({ pressed }) => [styles.item, { borderColor: fade(col, 0.55) }, x.kind === 'draft' && { borderStyle: 'dashed' }, pressed && { opacity: 0.8 }]}
            accessibilityRole={canOpen ? 'button' : undefined} accessibilityLabel={x.title + ' at ' + fmtTime(x.start)}>
            <View style={[styles.bar, { backgroundColor: col }]} />
            <Text style={[styles.time, { color: col }]}>{x.allDay ? 'All day' : fmtTime(x.start)}</Text>
            <View style={styles.grow}>
              <Text style={styles.itemTitle} numberOfLines={1}>{x.kind === 'event' ? '🎟 ' : ''}{x.title}</Text>
              <Text style={styles.muted} numberOfLines={1}>
                {x.kind === 'draft' ? 'Draft, only you can see it' : x.kind === 'invite' ? "You're invited, tap to join" : x.kind === 'event' ? 'Saved event' : x.kind === 'busy' ? (hideOpen === x.key ? "Hidden in Cruzy only, not on your phone" : 'From your phone calendar, tap to hide') : x.kind === 'friend' ? '💞 ' + (partner ? nameOf(partner.friend) : 'Your partner') + "'s plan" : "You're in" + (where ? ' · ' + where : '')}
              </Text>
              {clashLine(x.key) ? <Text style={styles.clash}>{clashLine(x.key)}</Text> : null}
            </View>
            {canOpen ? <View style={{ transform: [{ scaleX: -1 }] }}><Icon name="back" size={16} colour={C.muted} /></View> : null}
          </Pressable>
        );
        if (!phone || hideOpen !== x.key) return row;
        // Tap a phone calendar item to hide it from Cruzy: just this one, or every one with the same name (repeats).
        const repeats = all.filter((y) => y.kind === 'busy' && y.title.trim().toLowerCase() === x.title.trim().toLowerCase()).length > 1;
        return (
          <View key={x.key} style={{ gap: 8 }}>
            {row}
            <View style={styles.headRow} testID={'cal-hide-' + x.key}>
              <View style={styles.grow}><Button small ghost label="Hide this one" onPress={() => { hideOne(x.key); setHideOpen(null); }} /></View>
              {repeats ? <View style={styles.grow}><Button small ghost label="Hide all repeats" onPress={() => { hideAll(x.title); setHideOpen(null); }} /></View> : null}
            </View>
          </View>
        );
      })}
      {!list.length && !holsOn(picked).length ? <Text style={styles.muted}>Nothing on {picked.getTime() === today.getTime() ? 'today' : 'this day'}.</Text> : null}
      {plannable(picked)
        ? <Button icon="plus" label={'Plan something ' + (picked.getTime() === today.getTime() ? 'today' : 'on ' + LONG_DAYS[picked.getDay()] + ' ' + picked.getDate())} onPress={() => onPlanDay(picked)} testID="cal-plan-day" />
        : <Text style={styles.muted}>{picked < today ? 'That day has been and gone.' : 'You can plan up to a year ahead.'}</Text>}
    </View>
  );
}

const styles = themed(() => StyleSheet.create({
  wrap: { gap: 14 },
  grow: { flex: 1, minWidth: 0 },
  headRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  eyebrow: { fontFamily: F.bodyBold, fontSize: 12, letterSpacing: 1.4, textTransform: 'uppercase', color: C.muted },
  h1: { fontFamily: F.display, fontSize: 30, letterSpacing: -0.6, color: C.fg },
  h2: { fontFamily: F.displayBold, fontSize: 19, color: C.fg },
  muted: { fontFamily: F.body, fontSize: 14, lineHeight: 20, color: C.muted },
  round: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: C.surface, borderWidth: 1, borderColor: C.line },
  card: { backgroundColor: C.surface, borderRadius: 24, borderWidth: 1, borderColor: C.line, padding: 12, gap: 4 },
  setRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8 },
  seg: { flexDirection: 'row', padding: 3, borderRadius: 20, borderWidth: 1, borderColor: C.line, backgroundColor: C.surface },
  segBtn: { flex: 1, minHeight: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  segOn: { backgroundColor: C.accent },
  segText: { fontFamily: F.bodyBold, fontSize: 14, color: C.fg },
  segTextOn: { color: C.accentInk },
  navRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 4, paddingBottom: 4 },
  navBtn: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: C.surface2 },
  navText: { fontFamily: F.bodyBold, fontSize: 15, color: C.fg },
  week: { flexDirection: 'row' },
  weekday: { flex: 1, textAlign: 'center', fontFamily: F.bodyBold, fontSize: 12, color: C.muted, paddingVertical: 6 },
  cell: { flex: 1, alignItems: 'center', paddingVertical: 3, minHeight: 50 },
  cellWeek: { minHeight: 64, paddingVertical: 6 },
  day: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center' },
  dayToday: { borderWidth: 1.5, borderColor: C.fg },
  dayClash: { borderWidth: 2, borderColor: C.off },
  dayPicked: { backgroundColor: C.accent, borderWidth: 0 },
  dayNum: { fontFamily: F.bodyBold, fontSize: 15, color: C.fg },
  dayNumPicked: { color: C.accentInk },
  dayDim: { color: C.muted, opacity: 0.55 },
  dots: { flexDirection: 'row', gap: 3, height: 7, marginTop: 3 },
  dot: { width: 7, height: 7, borderRadius: 4, shadowOpacity: 0.9, shadowRadius: 4, shadowOffset: { width: 0, height: 0 } },
  ring: { backgroundColor: 'transparent', borderWidth: 1.5, borderColor: C.thinking, shadowOpacity: 0 },
  dayHead: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' },
  item: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 14, paddingRight: 14, borderRadius: 18, backgroundColor: C.surface, borderWidth: 1.5, overflow: 'hidden' },
  bar: { width: 5, alignSelf: 'stretch' },
  time: { fontFamily: F.displayBold, fontSize: 15, minWidth: 62 },
  itemTitle: { fontFamily: F.bodyBold, fontSize: 16, color: C.fg },
  clash: { fontFamily: F.bodyBold, fontSize: 12, color: C.off, marginTop: 2 },
  connect: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: 20, borderWidth: 1.5, borderColor: fade(HOLIDAY, 0.6), backgroundColor: C.surface },
  connectOn: { borderWidth: 0, paddingHorizontal: 0, paddingVertical: 8, backgroundColor: 'transparent' },   // inside the settings card once connected
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, paddingBottom: 6 },
  chip: { paddingHorizontal: 12, minHeight: 34, borderRadius: 17, justifyContent: 'center', borderWidth: 1, borderColor: C.line, backgroundColor: C.surface2 },
  chipOn: { backgroundColor: HOLIDAY, borderColor: HOLIDAY },
  chipText: { fontFamily: F.bodyBold, fontSize: 13, color: C.fg },
  chipTextOn: { color: '#0B1020' },
  holRing: { backgroundColor: 'transparent', borderWidth: 1.5, borderColor: HOLIDAY, shadowOpacity: 0 },
  holRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 7, paddingHorizontal: 4 },
  holDate: { fontFamily: F.bodyBold, fontSize: 13, minWidth: 52 },
  holName: { fontFamily: F.bodyBold, fontSize: 14, color: C.fg },
  toggle: { width: 44, height: 26, borderRadius: 13, padding: 3, backgroundColor: C.line },
  knob: { width: 20, height: 20, borderRadius: 10, backgroundColor: '#FFFFFF' }
}));
