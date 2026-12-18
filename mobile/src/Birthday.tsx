// Birthdays on screen (migration 0057): balloons that float up and fly away when you open the app on your birthday,
// the birthday cards on Home (yours, friends' today, coming up), the settings in You, and the occasion chips the
// planner uses. See birthdays.ts and occasions.ts.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { LinearGradient } from 'expo-linear-gradient';
import React, { useEffect, useRef, useState } from 'react';
import { Animated, Dimensions, Easing, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import type { Friend } from './api';
import { MONTHS, MONTH_DAYS, daysUntil, isToday, loadBirthdays, nextBirthdayAt, saveMyBirthday, setPrefs, useBirthdays, type Who } from './birthdays';
import { openFriend } from './FriendProfile';
import { OCCASIONS, holidaysNear, occasionOf, type Occasion } from './occasions';
import CruzyIcon from './CruzyIcon';
import { Button } from './Parts';
import { C, F, first, inkOn, themed, tintGradient } from './theme';

/* ---------- balloons ---------- */
const BALLOON_COLOURS = ['#F0524B', '#F5C542', '#3DDC84', '#7CF3FF', '#FF4FA0', '#9B5BFF', '#FF9A1F'];
let shownThisLaunch = false;
const FRIEND_BALLOONS_KEY = 'cruzy-friend-balloons-day';

// On your birthday the balloons go up each time the app is opened; on a friend's birthday, once that day.
// They never block a tap, and they're gone in about five seconds.
export function Balloons() {
  const s = useBirthdays();
  const [go, setGo] = useState(false);
  useEffect(() => {
    if (shownThisLaunch || !s.ready || !s.prefs.balloons) return;
    if (s.mine && isToday(s.mine.day, s.mine.month)) { shownThisLaunch = true; setGo(true); return; }
    if (s.prefs.friends && s.friends.some((b) => isToday(b.day, b.month))) {
      const today = new Date().toDateString();
      shownThisLaunch = true;
      AsyncStorage.getItem(FRIEND_BALLOONS_KEY).catch(() => null).then((d) => {
        if (d === today) return;
        AsyncStorage.setItem(FRIEND_BALLOONS_KEY, today).catch(() => {});
        setGo(true);
      });
    }
  }, [s.ready, s.mine, s.friends, s.prefs]);
  if (!go) return null;
  return <BalloonFlight onDone={() => setGo(false)} />;
}

function BalloonFlight({ onDone }: { onDone: () => void }) {
  const { width, height } = Dimensions.get('window');
  const list = useRef(Array.from({ length: 9 }, (_, i) => ({
    x: (width / 9) * i + Math.random() * 18,
    size: 38 + Math.random() * 16,
    delay: i * 180 + Math.random() * 250,
    time: 3200 + Math.random() * 1400,
    drift: (Math.random() - 0.5) * 60,
    colour: BALLOON_COLOURS[i % BALLOON_COLOURS.length],
    v: new Animated.Value(0)
  }))).current;
  useEffect(() => {
    // The JS driver, like the dock and logo (native-driven nodes on mounting views crashed some phones).
    const anims = list.map((b) => Animated.timing(b.v, { toValue: 1, duration: b.time, delay: b.delay, easing: Easing.in(Easing.quad), useNativeDriver: false }));
    Animated.parallel(anims).start(() => onDone());
    return () => anims.forEach((a) => a.stop());
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" testID="birthday-balloons">
      {list.map((b, i) => {
        const y = b.v.interpolate({ inputRange: [0, 1], outputRange: [height + 40, -b.size * 3] });
        const x = b.v.interpolate({ inputRange: [0, 0.5, 1], outputRange: [0, b.drift, -b.drift / 2] });
        const r = b.v.interpolate({ inputRange: [0, 0.5, 1], outputRange: ['-6deg', '6deg', '-4deg'] });
        const o = b.v.interpolate({ inputRange: [0, 0.8, 1], outputRange: [1, 1, 0] });
        return (
          <Animated.View key={i} style={{ position: 'absolute', left: b.x, top: 0, opacity: o, transform: [{ translateY: y }, { translateX: x }, { rotate: r }] }}>
            <View style={{ width: b.size, height: b.size * 1.2, borderRadius: b.size / 2, backgroundColor: b.colour }}>
              <View style={{ position: 'absolute', left: b.size * 0.22, top: b.size * 0.18, width: b.size * 0.2, height: b.size * 0.3, borderRadius: b.size, backgroundColor: 'rgba(255,255,255,0.45)' }} />
            </View>
            <View style={{ alignSelf: 'center', width: 0, height: 0, borderLeftWidth: 4, borderRightWidth: 4, borderBottomWidth: 6, borderLeftColor: 'transparent', borderRightColor: 'transparent', borderBottomColor: b.colour, transform: [{ rotate: '180deg' }] }} />
            <View style={{ alignSelf: 'center', width: 1, height: b.size * 0.9, backgroundColor: 'rgba(160,160,170,0.7)' }} />
          </Animated.View>
        );
      })}
    </View>
  );
}

/* ---------- Home cards ---------- */
export type PlanFor = { occasion: string; name: string; at: number; friendId?: string };

export function BirthdayCards({ myId, myName, friends, onPlan }: { myId: string; myName: string; friends: Friend[]; onPlan: (p: PlanFor) => void }) {
  const s = useBirthdays();
  useEffect(() => { loadBirthdays(myId); }, [myId, friends.length]);
  if (!s.ready) return null;
  const nameOf = (id: string) => (friends.filter((x) => x.id === id)[0] || { name: '' }).name;
  const mine = s.mine;
  const myToday = !!mine && isToday(mine.day, mine.month);
  const mySoon = mine ? daysUntil(mine.day, mine.month) : 999;
  const shown = s.prefs.friends ? s.friends.filter((b) => nameOf(b.user_id)) : [];
  const today = shown.filter((b) => isToday(b.day, b.month));
  const soon = shown.map((b) => ({ b, n: daysUntil(b.day, b.month) })).filter((x) => x.n > 0 && x.n <= 14).sort((a, b) => a.n - b.n).slice(0, 3);
  if (!myToday && mySoon > 14 && !today.length && !soon.length) return null;
  const birthday = occasionOf('birthday') as Occasion;
  return (
    <View style={styles.stack}>
      {myToday ? (
        <LinearGradient colors={tintGradient()} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.hero} testID="my-birthday">
          <CruzyIcon name="cake" size={40} colour={C.fg} />
          <Text style={styles.heroTitle}>Happy birthday, {first(myName)}!</Text>
          <Text style={styles.heroNote}>{mine && mine.who !== 'me' ? "Your friends can see it's your day." : 'Only you can see this.'}</Text>
          <Pressable onPress={() => onPlan({ occasion: 'birthday', name: 'My birthday', at: nextBirthdayAt(mine!.day, mine!.month) })} style={styles.heroBtn} accessibilityRole="button" testID="plan-my-birthday">
            <Text style={styles.heroBtnText}>Plan my birthday</Text>
          </Pressable>
        </LinearGradient>
      ) : mine && mySoon <= 14 ? (
        <View style={styles.card}>
          <Text style={styles.h2}>Your birthday is in {mySoon} day{mySoon === 1 ? '' : 's'}</Text>
          <Text style={[styles.muted, styles.small]}>Plan it now and your crew can say they're in.</Text>
          <Button small label="Plan my birthday" onPress={() => onPlan({ occasion: 'birthday', name: 'My birthday', at: nextBirthdayAt(mine.day, mine.month) })} />
        </View>
      ) : null}
      {today.map((b) => {
        const n = nameOf(b.user_id);
        return (
          <View key={b.user_id} style={styles.card}>
            <Text style={styles.h2}>It's {first(n)}'s birthday today</Text>
            <Text style={[styles.muted, styles.small]}>Send a wish or get everyone together.</Text>
            <View style={styles.row}>
              <Button small ghost label="Say happy birthday" onPress={() => openFriend(b.user_id)} />
              <Button small label="Plan a birthday catch-up" onPress={() => onPlan({ occasion: 'birthday', name: first(n) + "'s birthday", at: nextBirthdayAt(b.day, b.month), friendId: b.user_id })} />
            </View>
          </View>
        );
      })}
      {soon.length ? (
        <View style={styles.card}>
          <Text style={styles.h2}>Birthdays coming up</Text>
          {soon.map(({ b, n }) => {
            const name = nameOf(b.user_id);
            return (
              <Pressable key={b.user_id} style={[styles.row, styles.between]} accessibilityRole="button" accessibilityLabel={'Plan a birthday catch-up for ' + name}
                onPress={() => onPlan({ occasion: 'birthday', name: first(name) + "'s birthday", at: nextBirthdayAt(b.day, b.month), friendId: b.user_id })}>
                <Text style={styles.body}>{first(name)} · {b.day} {MONTHS[b.month - 1].slice(0, 3)}</Text>
                <Text style={[styles.muted, styles.small]}>{n === 1 ? 'Tomorrow' : 'in ' + n + ' days'} · Plan</Text>
              </Pressable>
            );
          })}
        </View>
      ) : null}
    </View>
  );
}

/* ---------- You > Your birthday ---------- */
export function BirthdaySettings({ myId, onSay }: { myId: string; onSay: (t: string) => void }) {
  const s = useBirthdays();
  useEffect(() => { loadBirthdays(myId); }, [myId]);
  const [day, setDay] = useState<number>(s.mine ? s.mine.day : 1);
  const [month, setMonth] = useState<number>(s.mine ? s.mine.month : 1);
  const [who, setWho] = useState<Who>(s.mine ? s.mine.who : 'friends');
  const [cake, setCake] = useState(s.mine ? s.mine.cake : true);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (s.mine) { setDay(s.mine.day); setMonth(s.mine.month); setWho(s.mine.who); setCake(s.mine.cake); } }, [s.mine]);
  if (!s.ready) return <Text style={[styles.muted, styles.small]}>Birthdays aren't switched on yet. Check again after the next update.</Text>;
  const on = !!s.mine;
  const save = (next: { on: boolean; day?: number; month?: number; who?: Who; cake?: boolean }) => {
    if (busy) return;
    setBusy(true);
    const d = next.day ?? day, m = next.month ?? month;
    const fixedDay = Math.min(d, MONTH_DAYS[m - 1]);
    saveMyBirthday(next.on ? { day: fixedDay, month: m, who: next.who ?? who, cake: next.cake ?? cake } : null)
      .then(() => onSay(next.on ? 'Birthday saved.' : 'Birthday removed.'), (e) => onSay((e && e.message) || "Couldn't save that. Try again."))
      .finally(() => setBusy(false));
  };
  return (
    <View style={styles.stack}>
      <Text style={[styles.muted, styles.small]}>Optional. Day and month only, never the year. This is separate from sign-up, where your date of birth is only used to check your age and isn't kept.</Text>
      <ToggleRow label="Celebrate my birthday" value={on} onChange={(v) => save({ on: v })} testID="birthday-on" />
      {on ? (
        <>
          <Text style={styles.label}>Day</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
            {Array.from({ length: MONTH_DAYS[month - 1] }, (_, i) => i + 1).map((d) => (
              <Chip key={d} label={String(d)} on={d === day} onPress={() => { setDay(d); save({ on: true, day: d }); }} />
            ))}
          </ScrollView>
          <Text style={styles.label}>Month</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
            {MONTHS.map((m, i) => <Chip key={m} label={m.slice(0, 3)} on={i + 1 === month} onPress={() => { setMonth(i + 1); save({ on: true, month: i + 1 }); }} />)}
          </ScrollView>
          <Text style={styles.label}>Who can see it</Text>
          <View style={styles.wrap}>
            {([['me', 'Just me'], ['besties', 'Besties'], ['friends', 'All friends']] as [Who, string][]).map(([k, l]) => (
              <Chip key={k} label={l} on={who === k} onPress={() => { setWho(k); save({ on: true, who: k }); }} />
            ))}
          </View>
          <ToggleRow label="Cake on my photo" value={cake} onChange={(v) => { setCake(v); save({ on: true, cake: v }); }} />
        </>
      ) : null}
      <ToggleRow label="Balloons when I open the app" value={s.prefs.balloons} onChange={(v) => setPrefs({ balloons: v })} />
      <ToggleRow label="Show friends' birthdays" value={s.prefs.friends} onChange={(v) => setPrefs({ friends: v })} />
    </View>
  );
}

function ToggleRow({ label, value, onChange, testID }: { label: string; value: boolean; onChange: (v: boolean) => void; testID?: string }) {
  return (
    <View style={[styles.row, styles.between]}>
      <Text style={[styles.body, styles.grow]}>{label}</Text>
      <Switch value={value} onValueChange={onChange} trackColor={{ true: C.on, false: C.surface2 }} thumbColor="#fff" accessibilityLabel={label} testID={testID} />
    </View>
  );
}

function Chip({ label, on, onPress, emoji, tint }: { label: string; on: boolean; onPress: () => void; emoji?: string; tint?: string }) {
  return (
    <Pressable onPress={onPress} style={[styles.chip, on && styles.chipOn, on && tint ? { backgroundColor: tint, borderColor: tint } : null]} accessibilityRole="button" accessibilityState={{ selected: on }} accessibilityLabel={label}>
      <Text style={[styles.chipText, on && styles.chipTextOn, on && tint ? { color: inkOn(tint) } : null]}>{label}</Text>
    </Pressable>
  );
}

/* ---------- the planner's "What's the occasion?" row ---------- */
// Parties first, then any holiday within 3 weeks of the plan's date; More shows every occasion. Tap again to clear.
export function OccasionRow({ value, at, onChange, tint }: { value: string | null; at: number; onChange: (key: string | null) => void; tint?: string }) {
  const [more, setMore] = useState(false);
  const near = holidaysNear(at);
  const parties = OCCASIONS.filter((o) => o.group === 'party');
  const picked = occasionOf(value);
  const list: Occasion[] = more ? OCCASIONS : [...parties.slice(0, 6), ...near.slice(0, 3)];
  if (picked && !list.some((o) => o.key === picked.key)) list.unshift(picked);
  return (
    <View style={styles.stack}>
      <View style={styles.wrap} testID="occasion-row">
        {list.map((o) => <Chip key={o.key} tint={tint} emoji={o.emoji} label={o.label} on={value === o.key} onPress={() => onChange(value === o.key ? null : o.key)} />)}
        <Chip label={more ? 'Fewer' : 'More…'} on={false} onPress={() => setMore(!more)} />
      </View>
      {more ? <Text style={[styles.muted, styles.tiny]}>Parties, WA public holidays, and religious and cultural days.</Text> : null}
    </View>
  );
}

const styles = themed(() => StyleSheet.create({
  stack: { gap: 10 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  between: { justifyContent: 'space-between' },
  grow: { flex: 1 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chips: { gap: 6, paddingVertical: 2 },
  card: { gap: 8, padding: 14, borderRadius: 18, borderWidth: 1, borderColor: C.line, backgroundColor: C.surface },
  hero: { gap: 6, padding: 18, borderRadius: 22, alignItems: 'center' },
  heroEmoji: { fontSize: 30 },
  heroTitle: { color: '#fff', fontFamily: F.display, fontSize: 22, textAlign: 'center' },
  heroNote: { color: 'rgba(255,255,255,0.88)', fontFamily: F.body, fontSize: 13, textAlign: 'center' },
  heroBtn: { marginTop: 6, paddingVertical: 10, paddingHorizontal: 18, borderRadius: 14, backgroundColor: '#fff' },
  heroBtnText: { color: '#111114', fontFamily: F.bodyBold, fontSize: 14 },
  h2: { color: C.fg, fontFamily: F.bodyBold, fontSize: 15 },
  body: { color: C.fg, fontFamily: F.body, fontSize: 14 },
  label: { color: C.muted, fontFamily: F.bodyMid, fontSize: 12 },
  muted: { color: C.muted, fontFamily: F.body },
  small: { fontSize: 13 },
  tiny: { fontSize: 11 },
  chip: { paddingVertical: 6, paddingHorizontal: 11, borderRadius: 999, borderWidth: 1, borderColor: C.line, backgroundColor: C.surface },
  chipOn: { backgroundColor: C.accent, borderColor: C.accent },
  chipText: { color: C.fg, fontFamily: F.bodyMid, fontSize: 13 },
  chipTextOn: { color: C.accentInk, fontFamily: F.bodyBold }
}));
