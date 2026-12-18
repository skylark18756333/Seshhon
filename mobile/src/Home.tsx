// The native Home screen: the logo with the three status lights, your status, who's up for it, and tonight's seshes.
// It shows the same things in the same words as home() in docs/app.js.
import { useMyLight } from './myLight';
import React, { useContext, useEffect, useRef, useState } from 'react';
import { Animated, Easing, PanResponder, Pressable, ScrollView, Share, StyleSheet, Text, TextInput, View } from 'react-native';
import type { Colour, Friend } from './api';
import { CatchUpCards } from './Crews';
import { openFriend } from './FriendProfile';
import { Button, Face, HoldScroll } from './Parts';
import { TipSpot } from './Tip';
import type { Frendzy } from './useFrendzy';
import { C, COLOURS, F, LABELS, STATUS_COPY, currentLook, fade, first, fmtLeft, initials, themed } from './theme';
import { LinearGradient } from 'expo-linear-gradient';
import Lamp, { LampGlow, darkLamp } from './Lamp';

const INVITE_BASE = 'https://cruzy.au/';
// The big switch runs red, amber, green from left to right.
const SWITCH: Colour[] = ['off', 'thinking', 'on'];

// compact: you're in a live sesh, so the switch shrinks to one slim bar and the sesh card leads the page.
export function HomeTop({ f, onOpenWeb, compact }: { f: Frendzy; onOpenWeb: (tab: string) => void; compact?: boolean }) {
  const me = f.state && f.state.me;
  const [linkShown, setLinkShown] = useState(false);
  const [friendName, setFriendName] = useState('');
  const [adding, setAdding] = useState(false);
  if (!me) return null;
  const colour = me.colour;
  const copy = STATUS_COPY[colour];
  const friends = f.state ? f.state.friends : [];
  const requests = f.state ? f.state.requests_in : [];

  const share = () => {
    const link = INVITE_BASE + '?invite=' + me.invite_code;
    setLinkShown(true);
    Share.share({ title: 'Cruzy', message: "Add me on Cruzy so we can see when we're both up for a catch-up. " + link }).catch(() => {});
  };

  return (
    <>
        {/* Your status: one card with the word, how long it lasts, and the switch to change it. */}
        <StatusCard compact={compact} colour={colour} word={copy[0]} note={colour !== 'off' && me.expires_at ? <Until at={me.expires_at} /> : copy[1]} onPick={(c) => { if (c !== colour) f.setColour(c); }} />

        {requests.length ? (
          <View style={styles.stack}>
            <Text style={styles.h2}>Friend requests</Text>
            {requests.map((r) => (
              <View key={r.friendship} style={styles.card}>
                <View style={styles.row}>
                  <View style={styles.avatar}><Text style={styles.avatarText}>{initials(r.name)}</Text></View>
                  <Text style={[styles.body, styles.grow]}><Text style={styles.strong}>{r.name}</Text> wants to add you</Text>
                </View>
                <View style={styles.row}>
                  <Button label="Accept" small onPress={() => f.answer(r.friendship, true)} />
                  <Button label="Decline" small ghost onPress={() => f.answer(r.friendship, false)} />
                </View>
              </View>
            ))}
          </View>
        ) : null}

        {!friends.length ? (
          <View style={styles.card}>
            <Text style={styles.h2}>Add your friends</Text>
            <Text style={[styles.muted, styles.small]}>Cruzy only works with friends on it. Add them by username or send them your invite link, then accept their request when it arrives.</Text>
            <View style={styles.field}>
              <Text style={styles.label}>Add by username</Text>
              <View style={styles.row}>
                <TextInput
                  style={[styles.input, styles.grow]}
                  value={friendName}
                  onChangeText={setFriendName}
                  placeholder="their username"
                  placeholderTextColor={C.muted}
                  autoCapitalize="none"
                  autoCorrect={false}
                  maxLength={21}
                />
                <Button
                  label="Add"
                  small
                  onPress={() => {
                    if (adding) return;
                    setAdding(true);
                    f.addFriend(friendName.trim()).then((ok) => { setAdding(false); if (ok) setFriendName(''); });
                  }}
                />
              </View>
            </View>
            <Text style={[styles.muted, styles.small]}>
              {f.username ? <Text>Your username is <Text style={styles.strong}>{f.username}</Text>. Tell your friends so they can add you.</Text>
                : 'Pick a username on the You page so friends can add you too.'}
            </Text>
            <Button label="Send your invite link" ghost onPress={share} />
            {linkShown ? (
              <>
                <Text style={[styles.muted, styles.small]}>Copy this link and send it to a friend:</Text>
                <Text selectable style={styles.linkbox}>{INVITE_BASE + '?invite=' + me.invite_code}</Text>
              </>
            ) : null}
          </View>
        ) : null}
    </>
  );
}

// Who's up for it now: a row of your green friends, right under the sesh card. Red friends are never shown, and
// amber friends stay out of sight here.
export function GreenRow({ f }: { f: Frendzy }) {
  const me = f.state && f.state.me;
  const friends = f.state ? f.state.friends : [];
  if (!me || !friends.length) return null;
  const colour = me.colour;
  const greens = friends.filter((x) => x.colour === 'on');
  return (
    <>
        {colour === 'off' ? (
          <View style={styles.card}>
            <Text style={styles.h2}>Friends are hidden while you're red</Text>
            <Text style={[styles.muted, styles.small]}>Slide the switch up top to green to see who's up for it tonight.</Text>
          </View>
        ) : (
          <View style={styles.stack}>
            <View style={[styles.row, styles.between]}>
              <Text style={styles.h2}>Up for it now</Text>
              <Text style={[styles.muted, styles.small]}>{greens.length} green</Text>
            </View>
            {/* A row of friends, each in a ring of their status colour, keenest first. */}
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.faces}>
              {greens.map((fr) => (
                <FriendFace key={fr.id} friend={fr} photos={f.photos} />
              ))}
            </ScrollView>
            {!greens.length ? <Text style={[styles.muted, styles.small]}>No friends are green right now.</Text> : null}
          </View>
        )}
    </>
  );
}

// What sits under the sesh part of the page: crew catch-up ideas, and what's on tonight when you're amber.
// Messages and Crews are in the header now (Messages, and Friends > Crews and besties).
export function HomeBottom({ f, onOpenWeb }: { f: Frendzy; onOpenWeb: (tab: string) => void }) {
  const me = f.state && f.state.me;
  const friends = f.state ? f.state.friends : [];
  if (!me) return null;
  const colour = me.colour;
  return (
    <>
      {friends.length ? <CatchUpCards f={f} onPlanned={() => onOpenWeb('home')} /> : null}
      {friends.length && colour === 'thinking' ? <Button label="See what's on tonight" colour={C.thinking} ink onPress={() => onOpenWeb('events')} /> : null}
    </>
  );
}

// "Back to red in 12:04." — counted down every second, as the web app does.
function Until({ at }: { at: string }) {
  const end = new Date(at).getTime();
  const [left, setLeft] = useState(end - Date.now());
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  useEffect(() => {
    timer.current = setInterval(() => setLeft(end - Date.now()), 1000);
    return () => { if (timer.current) clearInterval(timer.current); };
  }, [end]);
  return <Text>Back to red in {fmtLeft(left)}.</Text>;
}

// A friend as a round face in a ring of their status colour, lit from behind. Red friends are greyed out.
function FriendFace({ friend, photos }: { friend: Friend; photos: Record<string, string> }) {
  const away = friend.colour === 'off';
  const glow = away ? C.line : COLOURS[friend.colour];
  return (
    <Pressable style={styles.friend} onPress={() => openFriend(friend.id)} accessibilityRole="button" accessibilityLabel={'Open ' + friend.name + "'s profile"}>
      <View style={styles.facePad}>
        {!away ? (
          <>
            <View style={[styles.faceGlow, { backgroundColor: fade(glow, 0.07) }]} />
            <View style={[styles.faceGlowMid, { backgroundColor: fade(glow, 0.12) }]} />
            <View style={[styles.faceGlowInner, { backgroundColor: fade(glow, 0.2) }]} />
          </>
        ) : null}
        <View style={[styles.ring, { borderColor: away ? C.line : COLOURS[friend.colour] }]}>
          <Face id={friend.id} name={friend.name} photos={photos} size={58} font={20} away={away} />
        </View>
      </View>
      <Text numberOfLines={1} style={styles.faceName}>{first(friend.name)}</Text>
      <Text style={[styles.faceState, { color: away ? C.muted : COLOURS[friend.colour] }]}>{LABELS[friend.colour]}</Text>
    </Pressable>
  );
}

// The thin red, amber, green edge round the frosted switch (Midnight Pop only, for now).
function Glass({ on, children }: { on: boolean; children: React.ReactNode }) {
  if (!on) return <>{children}</>;
  return (
    <LinearGradient colors={[fade(C.off, 0.75), fade(C.thinking, 0.75), fade(C.on, 0.75)]} start={{ x: 0, y: 0.5 }} end={{ x: 1, y: 0.5 }} style={styles.glassEdge}>
      {children}
    </LinearGradient>
  );
}

const MARK = 22;   // the dark, unlit lights on the switch

// Your status as a little control deck: the word in your colour, then a wide switch.
// Sarah, 2026-12-07: three small colour lights on the track and one glowing light that glides between them. As it
// moves, its colour, the switch's tint and outline, the card's edge and the word all blend through the colours in
// between (red into amber into green); at rest only your colour shows. Every third of the track is a big tap target.
export function StatusCard({ colour: saved, word: savedWord, note: savedNote, onPick, compact }: { colour: Colour; word: string; note: React.ReactNode; onPick: (c: Colour) => void; compact?: boolean }) {
  // The colour you just picked shows at once, before the rest of Home catches up (Sarah, 2026-12-18: lag).
  const colour = useMyLight(saved);
  const word = colour === saved ? savedWord : STATUS_COPY[colour][0];
  const note = colour === saved ? savedNote : STATUS_COPY[colour][1];
  const [w, setW] = useState(0);
  const glass = currentLook() === 'pop';
  const hold = useContext(HoldScroll);
  const at = Math.max(0, SWITCH.indexOf(colour));
  // One value drives the glide and every colour (outline, tint, word), all on the native thread, so the light follows
  // your finger smoothly even while the app is busy. (Sarah, 2026-12-09: the old JS-thread colours made it stutter.)
  const pos = useRef(new Animated.Value(at)).current;
  const target = useRef(at);
  const pickedAt = useRef(0);
  const glide = (to: number) => {
    target.current = to;
    Animated.timing(pos, { toValue: to, duration: 240, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
  };
  // Your status can come back from the server a beat late (an older read still on its way), which used to throw the
  // switch back to the old colour. For a few seconds after you move it, the switch trusts your move.
  useEffect(() => {
    if (at === target.current) return;
    if (Date.now() - pickedAt.current < 6000) return;
    glide(at);
  }, [at]);   // eslint-disable-line react-hooks/exhaustive-deps
  const choose = (to: number) => {
    pickedAt.current = Date.now();
    glide(to);
    if (to !== live.current.at) live.current.onPick(SWITCH[to]);
  };
  const stop = w / 3;
  const mode = COLOURS[colour];
  // Drag the light along the track and let go: it settles on the nearest colour. A tap on a third picks that colour.
  // Why it used to stick (2026-12-09): the switch only took the finger after a clear sideways move, so a slightly
  // diagonal drag was grabbed first by the page scroll or pull-to-refresh, which then cut the switch off mid-drag and
  // threw the light back. Now the switch owns the finger from the first touch and holds the page still until you let go.
  const live = useRef({ stop, at, onPick, choose, hold });
  live.current = { stop, at, onPick, choose, hold };
  const from = useRef(0);
  const tapX = useRef(0);
  const moved = useRef(false);
  const drag = useRef(PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onStartShouldSetPanResponderCapture: () => true,
    onMoveShouldSetPanResponderCapture: () => true,
    onPanResponderTerminationRequest: () => false,
    onShouldBlockNativeResponder: () => true,
    onPanResponderGrant: (e) => {
      live.current.hold(true);
      pos.stopAnimation();
      from.current = target.current;
      tapX.current = e.nativeEvent.locationX;
      moved.current = false;
    },
    onPanResponderMove: (_e, g) => {
      const { stop: st } = live.current;
      if (!moved.current && Math.abs(g.dx) < 4) return;
      moved.current = true;
      if (st > 0) pos.setValue(Math.max(0, Math.min(2, from.current + g.dx / st)));
    },
    onPanResponderRelease: (_e, g) => {
      const { stop: st } = live.current;
      live.current.hold(false);
      if (!moved.current) {   // a tap: pick the third you touched
        if (st > 0) live.current.choose(Math.max(0, Math.min(2, Math.floor(tapX.current / st))));
        return;
      }
      const v = st > 0 ? from.current + g.dx / st : from.current;
      // A quick flick goes one step in the direction you flicked, even if it was short.
      const to = Math.max(0, Math.min(2, Math.abs(g.vx) > 0.5 && Math.round(v) === from.current ? from.current + Math.sign(g.vx) : Math.round(v)));
      live.current.choose(to);
    },
    onPanResponderTerminate: () => { live.current.hold(false); live.current.choose(target.current); }
  })).current;
  const knob = 30;
  const x = pos.interpolate({ inputRange: [0, 1, 2], outputRange: [stop / 2 - knob / 2, stop * 1.5 - knob / 2, stop * 2.5 - knob / 2] });
  // While you slide, the colour blends through the colours between, red into amber into green.
  const mix = pos.interpolate({ inputRange: [0, 1, 2], outputRange: SWITCH.map((k) => COLOURS[k]) });
  // The switch's outline and the card's edge blend along with it.
  const line = pos.interpolate({ inputRange: [0, 1, 2], outputRange: SWITCH.map((k) => fade(COLOURS[k], 0.6)) });
  const edge = pos.interpolate({ inputRange: [0, 1, 2], outputRange: SWITCH.map((k) => fade(COLOURS[k], 0.5)) });
  // In a live sesh: one slim bar, your colour in words on the left and three lights on the right. The lit one is
  // big and glowing; tap another to change.
  if (compact) {
    return (
      <View style={[styles.statusCard, styles.statusSlim, { borderColor: fade(mode, 0.55), shadowColor: mode }]}>
        <View style={styles.grow}>
          <Text style={[styles.statusWord, styles.statusWordSlim, { color: mode }]} numberOfLines={1}>{word}</Text>
          <Text style={[styles.muted, styles.tiny]} numberOfLines={1}>{note}</Text>
        </View>
        <View style={styles.slimLights} accessibilityLabel="Set your status">
          {SWITCH.map((k) => {
            const lit = k === colour;
            return (
              <Pressable key={k} style={styles.slimStop} onPress={() => onPick(k)} accessibilityRole="button" accessibilityLabel={LABELS[k]} accessibilityState={{ selected: lit }}>
                <Lamp colour={COLOURS[k]} on={lit} size={lit ? 24 : 16} />
              </Pressable>
            );
          })}
        </View>
      </View>
    );
  }
  return (
    <Animated.View style={[styles.statusCard, { borderColor: edge, shadowColor: mode }]}>
      <View style={styles.statusTop}>
        <Text style={styles.eyebrow}>Your status</Text>
        <Animated.Text style={[styles.statusWord, { color: mix }]}>{word}</Animated.Text>
        <Text style={[styles.muted, styles.small]}>{note}</Text>
      </View>
      <TipSpot id="home-switch">
      {/* Midnight Pop trial (Sarah, 2026-12-18, switch 8 "frosted glass"): a see-through frosted capsule inside a thin
          edge that fades red to amber to green. Other looks keep the dark pill track. */}
      <Glass on={glass}>
      <Animated.View style={[styles.track, glass ? styles.trackGlass : { borderColor: line, shadowColor: mode }]} onLayout={(e) => setW(e.nativeEvent.layout.width)}
        accessible accessibilityRole="adjustable" accessibilityLabel="Your status" accessibilityValue={{ text: LABELS[colour] }}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={(e) => choose(Math.max(0, Math.min(2, target.current + (e.nativeEvent.actionName === 'increment' ? 1 : -1))))}
        {...drag.panHandlers}>
        {/* the whole switch is softly lit in the blended colour, and settles on a dim glow of yours */}
        {glass ? null : <Animated.View pointerEvents="none" style={[styles.trackTint, { backgroundColor: mix, opacity: C.dark ? 0.26 : 0.14 }]} />}
        {w ? SWITCH.map((k, i) => (
          <View key={k} pointerEvents="none" style={[styles.mark, { left: stop * (i + 0.5) - MARK / 2, backgroundColor: darkLamp(COLOURS[k]) }]} />
        )) : null}
        {w ? (
          <Animated.View pointerEvents="none" style={[styles.knobWrap, { transform: [{ translateX: x }] }]}>
            {/* Style G (Sarah, 2026-12-18): your light is a flat solid dot with a big glow; only yours glows. */}
            {SWITCH.map((k, i) => (
              <Animated.View key={k} style={[styles.knobGlow, { opacity: pos.interpolate({ inputRange: [i - 1, i, i + 1], outputRange: [0, 1, 0], extrapolate: 'clamp' }) }]}>
                <LampGlow colour={COLOURS[k]} size={32} />
              </Animated.View>
            ))}
            <Animated.View style={[styles.knobLight, { backgroundColor: mix }]} />
          </Animated.View>
        ) : null}
      </Animated.View>
      </Glass>
      </TipSpot>
    </Animated.View>
  );
}

const styles = themed(() => StyleSheet.create({
  fill: { flex: 1 },
  view: { paddingHorizontal: 18, paddingTop: 20, paddingBottom: 24, gap: 20, maxWidth: 440, width: '100%', alignSelf: 'center' },

  stack: { gap: 10 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  between: { justifyContent: 'space-between' },
  grow: { flex: 1, minWidth: 0 },
  eyebrow: { fontFamily: F.bodyBold, fontSize: 12, letterSpacing: 1.4, textTransform: 'uppercase', color: C.muted },
  statusWord: { fontFamily: F.display, fontSize: 34, lineHeight: 40, letterSpacing: -0.8 },
  h2: { fontFamily: F.displayBold, fontSize: 19, letterSpacing: -0.2, color: C.fg },
  body: { fontFamily: F.body, fontSize: 16, color: C.fg },
  strong: { fontFamily: F.bodyBold },
  muted: { fontFamily: F.body, fontSize: 16, lineHeight: 22, color: C.muted },
  small: { fontSize: 14, lineHeight: 20 },
  card: { backgroundColor: C.surface, borderRadius: 22, padding: 16, gap: 10, borderWidth: 1, borderColor: C.line },
  avatar: { width: 40, height: 40, borderRadius: 20, borderWidth: 2, borderColor: C.line, backgroundColor: C.surface2, alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontFamily: F.bodyBold, fontSize: 13, color: C.fg },
  linkbox: { fontFamily: F.body, fontSize: 14, padding: 12, borderRadius: 12, backgroundColor: C.bg, borderWidth: 1, borderColor: C.line, color: C.fg },
  field: { gap: 8 },
  label: { fontFamily: F.bodyMid, fontSize: 16, color: C.fg },
  input: { height: 52, borderRadius: 14, borderWidth: 1, borderColor: C.line, backgroundColor: C.surface, paddingHorizontal: 16, color: C.fg, fontFamily: F.body, fontSize: 16 },

  // Your status, one line
  statusCard: { backgroundColor: C.surface, borderRadius: 30, padding: 16, gap: 14, borderWidth: 1.5, shadowOpacity: C.dark ? 0.4 : 0.15, shadowRadius: 20, shadowOffset: { width: 0, height: 0 } },
  statusTop: { gap: 2 },
  statusSlim: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10, paddingHorizontal: 14, borderRadius: 26 },
  statusWordSlim: { fontSize: 20, lineHeight: 24, letterSpacing: -0.4 },
  tiny: { fontSize: 12, lineHeight: 16 },
  slimLights: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: C.track, borderRadius: 24, padding: 4, borderWidth: 1, borderColor: C.line },
  slimStop: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  slimLit: { width: 34, height: 34, borderRadius: 17, borderWidth: 3, borderColor: C.surface, shadowOpacity: 0.9, shadowRadius: 10, shadowOffset: { width: 0, height: 0 }, elevation: 5 },
  dotSlim: { width: 14, height: 14, borderRadius: 7 },
  track: { flexDirection: 'row', height: 78, borderRadius: 39, backgroundColor: C.track, borderWidth: 1.5, shadowOpacity: C.dark ? 0.7 : 0.25, shadowRadius: 16, shadowOffset: { width: 0, height: 0 } },
  trackTint: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, borderRadius: 39 },
  trackGlass: { borderWidth: 0, backgroundColor: 'rgba(40, 30, 62, 0.92)', shadowOpacity: 0 },
  glassEdge: { borderRadius: 41, padding: 1.5 },
  mark: { position: 'absolute', top: 39 - MARK / 2 - 1, width: MARK, height: MARK, borderRadius: MARK / 2 },
  knobWrap: { position: 'absolute', top: 23, left: 0, width: 30, height: 30, alignItems: 'center', justifyContent: 'center' },
  knobGlow: { position: 'absolute' },
  knobLight: { width: 32, height: 32, borderRadius: 16 },
  stop: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 2 },
  night: { borderWidth: 1, borderColor: fade(C.on, 0.45), shadowColor: C.on, shadowOpacity: C.dark ? 0.25 : 0, shadowRadius: 18, shadowOffset: { width: 0, height: 0 } },
  nightPlace: { fontFamily: F.display, fontSize: 22, letterSpacing: -0.4, color: C.fg },
  strongBody: { fontFamily: F.bodyBold, fontSize: 16, color: C.fg },

  // Friends
  faces: { flexDirection: 'row', gap: 6, paddingTop: 4, paddingRight: 8 },
  friend: { width: 82, alignItems: 'center', gap: 2 },
  ring: { borderWidth: 3, borderRadius: 40, padding: 3 },
  facePad: { alignItems: 'center', justifyContent: 'center', marginTop: 10, marginBottom: 8, width: 76, height: 76 },
  faceGlow: { position: 'absolute', width: 100, height: 100, borderRadius: 50 },
  faceGlowMid: { position: 'absolute', width: 88, height: 88, borderRadius: 44 },
  faceGlowInner: { position: 'absolute', width: 76, height: 76, borderRadius: 38 },
  faceName: { fontFamily: F.bodyBold, fontSize: 14, color: C.fg, maxWidth: '100%' },
  faceState: { fontFamily: F.body, fontSize: 12 }
}));
