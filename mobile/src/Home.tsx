// The native Home screen: the logo with the three status lights, your status, who's up for it, and tonight's seshes.
// It shows the same things in the same words as home() in docs/app.js.
import React, { useEffect, useRef, useState } from 'react';
import { Animated, Easing, PanResponder, Pressable, ScrollView, Share, StyleSheet, Text, TextInput, View } from 'react-native';
import type { Colour, Friend } from './api';
import { CatchUpCards } from './Crews';
import { openFriend } from './FriendProfile';
import { Button, Face } from './Parts';
import { TipSpot } from './Tip';
import type { Frendzy } from './useFrendzy';
import GlowLight from './GlowLight';
import { C, COLOURS, F, LABELS, STATUS_COPY, fade, first, fmtLeft, initials, themed } from './theme';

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

// Your status as a little control deck: the word in your colour, then a wide switch.
// Sarah, 2026-12-07: the three colours are circles on the track. As you flick from one to another, the whole switch
// behind them fades through the colours in between (red into amber into green) and a spark carries the blend; once you
// land, the switch settles on a dim glow of your colour and your circle lights up like a lightsaber. No blend at rest.
// Every third of the track is a big tap target.
function StatusCard({ colour, word, note, onPick, compact }: { colour: Colour; word: string; note: React.ReactNode; onPick: (c: Colour) => void; compact?: boolean }) {
  const [w, setW] = useState(0);
  const at = Math.max(0, SWITCH.indexOf(colour));
  const slide = useRef(new Animated.Value(at)).current;
  // lit: 1 while resting on a colour (that circle glows), 0 while you flick or drag (a spark carries the blended colour).
  const lit = useRef(new Animated.Value(1)).current;
  const [on, setOn] = useState(at);
  const target = useRef(at);
  const settle = (to: number) => {
    target.current = to;
    setOn(-1);
    Animated.timing(lit, { toValue: 0, duration: 90, useNativeDriver: false }).start();
    Animated.timing(slide, { toValue: to, duration: 560, easing: Easing.bezier(0.45, 0, 0.2, 1), useNativeDriver: false }).start(({ finished }) => {
      if (finished && target.current === to) { setOn(to); Animated.timing(lit, { toValue: 1, duration: 320, easing: Easing.out(Easing.quad), useNativeDriver: false }).start(); }
    });
  };
  const first = useRef(true);
  useEffect(() => { if (first.current) { first.current = false; return; } if (target.current !== at) settle(at); }, [at]);   // eslint-disable-line react-hooks/exhaustive-deps
  const stop = w / 3;
  const mode = COLOURS[colour];
  // Drag the orb along the track and let go: it settles on the nearest colour. A tap on a stop still works.
  const live = useRef({ stop, at, onPick });
  live.current = { stop, at, onPick };
  const from = useRef(0);
  const drag = useRef(PanResponder.create({
    onMoveShouldSetPanResponderCapture: (_e, g) => Math.abs(g.dx) > 6 && Math.abs(g.dx) > Math.abs(g.dy),
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: () => {
      slide.stopAnimation((v) => { from.current = v; });
      setOn(-1);
      Animated.timing(lit, { toValue: 0, duration: 120, useNativeDriver: false }).start();
    },
    onPanResponderMove: (_e, g) => {
      const { stop: st } = live.current;
      if (st > 0) slide.setValue(Math.max(0, Math.min(2, from.current + g.dx / st)));
    },
    onPanResponderRelease: (_e, g) => {
      const { stop: st, at: was, onPick: pick } = live.current;
      const to = st > 0 ? Math.max(0, Math.min(2, Math.round(from.current + g.dx / st))) : was;
      settle(to);
      if (to !== was) pick(SWITCH[to]);
    }
  })).current;
  const spark = 30;
  const x = slide.interpolate({ inputRange: [0, 1, 2], outputRange: [stop / 2 - spark / 2, stop * 1.5 - spark / 2, stop * 2.5 - spark / 2] });
  // While you flick, the colour blends through the colours between, red into amber into green.
  const mix = slide.interpolate({ inputRange: [0, 1, 2], outputRange: SWITCH.map((k) => COLOURS[k]) });
  // The switch's outline and the card's edge blend along with it, so the whole thing changes colour seamlessly.
  const line = slide.interpolate({ inputRange: [0, 1, 2], outputRange: SWITCH.map((k) => fade(COLOURS[k], 0.6)) });
  const edge = slide.interpolate({ inputRange: [0, 1, 2], outputRange: SWITCH.map((k) => fade(COLOURS[k], 0.55)) });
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
                <View style={lit
                  ? [styles.slimLit, { backgroundColor: COLOURS[k], shadowColor: COLOURS[k] }]
                  : [styles.dotSlim, { backgroundColor: fade(COLOURS[k], 0.55) }]} />
              </Pressable>
            );
          })}
        </View>
      </View>
    );
  }
  return (
    <Animated.View style={[styles.statusCard, { borderColor: edge, shadowColor: mix }]}>
      <View style={styles.statusTop}>
        <Text style={styles.eyebrow}>Your status</Text>
        <Animated.Text style={[styles.statusWord, { color: mix }]}>{word}</Animated.Text>
        <Text style={[styles.muted, styles.small]}>{note}</Text>
      </View>
      <TipSpot id="home-switch">
      <Animated.View style={[styles.track, { borderColor: line, shadowColor: mix }]} onLayout={(e) => setW(e.nativeEvent.layout.width)} accessibilityLabel="Set your status" {...drag.panHandlers}>
        {/* the whole switch is softly lit in the blended colour, and settles on a dim glow of yours */}
        <Animated.View pointerEvents="none" style={[styles.trackTint, { backgroundColor: mix, opacity: C.dark ? 0.26 : 0.14 }]} />
        {w ? SWITCH.map((k, i) => (
          <Animated.View key={k} pointerEvents="none" style={[styles.light, { left: stop * (i + 0.5) - 22 },
            i === on ? { transform: [{ scale: lit.interpolate({ inputRange: [0, 1], outputRange: [1, 1.4] }) }] } : null]}>
            <GlowLight colour={COLOURS[k]} size={44} glow={i === on ? 20 : 8} />
          </Animated.View>
        )) : null}
        {w ? (
          <Animated.View pointerEvents="none" style={[styles.spark, { width: spark, height: spark, borderRadius: spark / 2, backgroundColor: mix, shadowColor: mix,
            opacity: lit.interpolate({ inputRange: [0, 1], outputRange: [1, 0] }), transform: [{ translateX: x }] }]} />
        ) : null}
        {SWITCH.map((k, i) => (
          <Pressable key={k} style={styles.stop} onPress={() => { settle(i); if (k !== colour) onPick(k); }} accessibilityRole="button"
            accessibilityLabel={LABELS[k]} accessibilityState={{ selected: k === colour }} />
        ))}
      </Animated.View>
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
  light: { position: 'absolute', top: 15, width: 44, height: 44 },
  spark: { position: 'absolute', top: 22, left: 0, shadowOpacity: 1, shadowRadius: 14, shadowOffset: { width: 0, height: 0 }, elevation: 14 },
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
