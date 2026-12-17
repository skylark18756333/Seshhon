// The dock at the bottom: a flat bar with Home, Chats, your status lights, Map and Events (Chats sits right beside
// the lights, Sarah 2026-12-14). Icons only, no names:
// a house, a map with a pin, a party popper and two chat bubbles. Every icon takes your status colour; the open tab glows brightest, with a small
// dot under it. The three lights in the middle show your status; tap them and red, amber and green fan out above, so
// you can change your status from any tab, or push them sideways (right towards green, left towards red). Swiping along
// the rest of the bar moves between the tabs.
import { tapHomeAgain } from './Shown';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, PanResponder, Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Defs, Path, RadialGradient, Stop } from 'react-native-svg';
import type { Colour } from './api';
import { useWaiting } from './Parts';
import { Tip } from './Tip';
import { C, COLOURS, F, LABELS, fade, themed } from './theme';
import { Keyboard } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

// The dock floats over every screen, so each screen leaves this much room at the bottom to scroll its last item clear.
// While the keyboard is up the dock is behind it, so no room is needed.
export const DOCK_SPACE = 84;
export function useDockSpace(): number {
  const inset = useSafeAreaInsets();
  const [up, setUp] = useState(false);
  useEffect(() => {
    const a = Keyboard.addListener('keyboardDidShow', () => setUp(true));
    const b = Keyboard.addListener('keyboardDidHide', () => setUp(false));
    return () => { a.remove(); b.remove(); };
  }, []);
  return up ? 0 : DOCK_SPACE + inset.bottom;
}

const TABS: [string, string][] = [['home', 'Home'], ['messages', 'Chats'], ['orb', ''], ['map', 'Map'], ['events', 'Events']];
const ORDER: Colour[] = ['off', 'thinking', 'on'];   // red, amber, green, left to right as on the logo
const PAGES = TABS.map(([k]) => k).filter((k) => k !== 'orb');   // the tabs a swipe along the bar moves between
const STEP = 64;      // how far a finger moves along the bar to go one tab over
const NUDGE = 24;     // how far the orb is pushed sideways to change colour
const sideways = (dx: number, dy: number, min: number) => Math.abs(dx) > min && Math.abs(dx) > Math.abs(dy) * 1.5;

// The dock icons (Sarah's pick, 2026-11-29). Closed shapes, so the open tab can take a soft fill of its colour.
const ICON: Record<string, string> = {
  home: 'M4 10.6 12 4l8 6.6V19a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 19zM10 20.5V16a2 2 0 0 1 4 0v4.5',
  map: 'M8 5 3.5 6.8v12.7L8 17.7l5 1.8M8 5v12.7M8 5l4 1.4M18 9a3 3 0 0 0-3 3c0 2.3 3 5 3 5s3-2.7 3-5a3 3 0 0 0-3-3z',
  events: 'M4.5 19.5 9 7l8 8zM9 7l8 8M14 3.5l.4 2M19 5.5 17.5 7M20.5 10h-2',
  messages: 'M15 9.5c0-2.5-2.7-4.5-6-4.5S3 7 3 9.5c0 1.2.6 2.3 1.6 3.1L4 15l2.7-1.2c.7.2 1.5.2 2.3.2M10 14.5c0 2.5 2.5 4.5 5.5 4.5.7 0 1.4-.1 2-.3L20 20l-.6-2.4c1-.8 1.6-1.9 1.6-3.1 0-2.5-2.5-4.5-5.5-4.5S10 12 10 14.5z'
};
// Every dock icon takes your status colour (Sarah, 2026-12-13), the way the header and status card do: the open tab
// in full colour with a soft fill, the others a softer shade of it. With no status yet, the theme's colour.
const themeTint = () => (C.dark && !C.accentTo ? C.on : C.accent);
// Your status colour, for screens that tint to it like the dock (Chats, Notifications).
export const statusTint = (colour: Colour | null | undefined) => (colour ? COLOURS[colour] : themeTint());

function DockIcon({ name, on, ink: base }: { name: string; on: boolean; ink: string }) {
  const ink = on ? base : fade(base, C.dark ? 0.62 : 0.7);
  return (
    <Svg width={40} height={40} viewBox="0 0 24 24">
      <Path d={ICON[name] || ICON.home} fill={on ? fade(ink, 0.18) : 'none'} stroke={ink} strokeWidth={on ? 2 : 1.7} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

// The status pop-up (Sarah, 2026-12-17): a small solid deck above the orb, like a mini Home switch, so nothing blurs
// over the screen behind it. Yours is one crisp light with a white-hot centre and a short, tight glow (the Home
// switch's lightsaber light); the other two are small plain dots. No big blobs, no ring, no circle inside a circle.
const mixHex = (hex: string, to: string, t: number) => {
  const a = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)), b = [1, 3, 5].map((i) => parseInt(to.slice(i, i + 2), 16));
  return '#' + a.map((x, i) => Math.round(x + (b[i] - x) * t).toString(16).padStart(2, '0')).join('');
};
const LIT = 58, CORE = 15;   // the lit light's box and the radius where its solid edge ends
function FanLight({ colour, on }: { colour: string; on: boolean }) {
  if (!on) return <View style={[styles.fanOff, { backgroundColor: colour }]} />;
  const id = 'fl' + colour.slice(1), r = LIT / 2, k = CORE / r;
  return (
    <Svg width={LIT} height={LIT}>
      <Defs>
        <RadialGradient id={id} cx="50%" cy="50%" r="50%">
          <Stop offset="0" stopColor={mixHex(colour, '#ffffff', 0.85)} />
          <Stop offset={k * 0.5} stopColor={mixHex(colour, '#ffffff', 0.35)} />
          <Stop offset={k * 0.92} stopColor={colour} />
          <Stop offset={k} stopColor={colour} stopOpacity={0.55} />
          <Stop offset={k + (1 - k) * 0.35} stopColor={colour} stopOpacity={0.18} />
          <Stop offset="1" stopColor={colour} stopOpacity={0} />
        </RadialGradient>
      </Defs>
      <Circle cx={r} cy={r} r={r} fill={'url(#' + id + ')'} />
    </Svg>
  );
}

export default function Tabs({ tab, requests, colour, onPick, onColour }: {
  tab: string; requests: number; colour: Colour | null; onPick: (tab: string) => void; onColour: (c: Colour) => void;
}) {
  const [open, setOpen] = useState(false);
  const waiting = useWaiting(!!colour);
  const tint = () => (colour ? COLOURS[colour] : themeTint());   // new messages, shown on Chats
  const [shown, setShown] = useState(false);   // the fan stays mounted only while open or closing, so it never sits over the screen
  const fan = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (open) setShown(true);
    Animated.spring(fan, { toValue: open ? 1 : 0, useNativeDriver: false, friction: 7, tension: 90 }).start(({ finished }) => {
      if (finished && !open) setShown(false);
    });
  }, [open, fan]);
  useEffect(() => { setOpen(false); }, [tab]);

  // Swipe along the bar: the highlight follows your finger, one tab over for every STEP you move.
  const live = useRef({ tab, colour, onPick, onColour });
  live.current = { tab, colour, onPick, onColour };
  // When a swipe along the bar ends on a tab, that tab's tap is ignored (the swipe already picked the page).
  const swipedAt = useRef(0);
  const barSwipe = useMemo(() => PanResponder.create({
    onMoveShouldSetPanResponder: (_e, g) => sideways(g.dx, g.dy, 12),
    onPanResponderRelease: (_e, g) => {
      const steps = Math.round(g.dx / STEP) || Math.sign(g.dx);
      const at = Math.max(0, PAGES.indexOf(live.current.tab));
      const to = PAGES[Math.min(PAGES.length - 1, Math.max(0, at + steps))];
      setOpen(false);
      swipedAt.current = Date.now();
      if (to !== live.current.tab) live.current.onPick(to);
    }
  }), []);
  // Push the orb sideways: right goes towards green, left towards red. The orb leans with your finger.
  const lean = useRef(new Animated.Value(0)).current;
  const orbSwipe = useMemo(() => PanResponder.create({
    onMoveShouldSetPanResponder: (_e, g) => !!live.current.colour && sideways(g.dx, g.dy, 8),
    onPanResponderTerminationRequest: () => false,
    onPanResponderMove: (_e, g) => lean.setValue(Math.max(-30, Math.min(30, g.dx / 2))),
    onPanResponderRelease: (_e, g) => {
      Animated.spring(lean, { toValue: 0, useNativeDriver: false, friction: 5 }).start();
      const c = live.current.colour;
      if (!c || Math.abs(g.dx) < NUDGE) return;
      const to = ORDER[Math.min(2, Math.max(0, ORDER.indexOf(c) + (g.dx > 0 ? 1 : -1)))];
      setOpen(false);
      if (to !== c) live.current.onColour(to);
    },
    onPanResponderTerminate: () => { Animated.spring(lean, { toValue: 0, useNativeDriver: false }).start(); }
  }), [lean]);

  return (
    <View style={styles.wrap} pointerEvents="box-none">
      {/* The status deck pops up above the orb. */}
      {colour && shown ? (
        <View style={styles.fanRow} pointerEvents={open ? 'box-none' : 'none'}>
          <Animated.View style={[styles.deck, { borderColor: fade(COLOURS[colour], 0.6), shadowColor: COLOURS[colour] },
            { opacity: fan, transform: [{ translateY: fan.interpolate({ inputRange: [0, 1], outputRange: [24, 0] }) }, { scale: fan.interpolate({ inputRange: [0, 1], outputRange: [0.85, 1] }) }] }]}>
            {ORDER.map((c) => (
              <Pressable key={c} onPress={() => { setOpen(false); if (c !== colour) onColour(c); }} accessibilityRole="button" accessibilityLabel={'Go ' + LABELS[c].toLowerCase()} testID={'dock-' + c}
                style={styles.fanDot}>
                <FanLight colour={COLOURS[c]} on={c === colour} />
              </Pressable>
            ))}
          </Animated.View>
        </View>
      ) : null}
      <View style={styles.nav} accessibilityRole="tablist" accessibilityLabel="Sections"
        {...barSwipe.panHandlers} testID="dock-bar">
        {TABS.map(([key, name]) => {
          if (key === 'orb') {
            return (
              <Animated.View key={key} {...orbSwipe.panHandlers} style={[styles.orbWrap, { transform: [{ translateX: lean }] }]}>
                <Tip id="dock-status" onPress={() => setOpen((o) => !o)}>{(press) => (
                <Pressable onPress={open ? () => setOpen(false) : press} disabled={!colour} accessibilityRole="button" testID="dock-orb"
                  accessibilityLabel={colour ? 'Your status: ' + LABELS[colour] + '. Tap or swipe to change' : 'Your status'}
                  style={styles.orb}>
                  {ORDER.map((c) => (
                    <View key={c} style={[styles.light, { backgroundColor: COLOURS[c] }, c === colour ? [styles.lightOn, { shadowColor: COLOURS[c] }] : null]} />
                  ))}
                </Pressable>
                )}</Tip>
              </Animated.View>
            );
          }
          const here = key === tab;
          return (
            <Tip key={key} id={'tab-' + key} style={styles.slot} onPress={() => { setOpen(false); if (here && key === 'home') tapHomeAgain(); onPick(key); }}>{(press) => (
            <Pressable style={styles.button} onPress={() => { if (Date.now() - swipedAt.current < 400) return; if (here) { setOpen(false); if (key === 'home') tapHomeAgain(); onPick(key); } else press(); }}
              accessibilityRole="tab" accessibilityLabel={key === 'messages' && waiting > 0 ? name + ', ' + waiting + ' new' : name} accessibilityState={{ selected: here }}>
              <DockIcon name={key} on={here} ink={tint()} />
              <View style={[styles.mark, here && { backgroundColor: tint(), shadowColor: tint() }]} />
              {key === 'home' && requests > 0 ? (
                <View style={styles.badge}><Text style={styles.badgeText}>{requests}</Text></View>
              ) : null}
              {key === 'messages' && waiting > 0 ? (
                <View style={styles.badge}><Text style={styles.badgeText}>{waiting > 9 ? '9+' : waiting}</Text></View>
              ) : null}
            </Pressable>
            )}</Tip>
          );
        })}
      </View>
    </View>
  );
}

const styles = themed(() => StyleSheet.create({
  wrap: { alignItems: 'center' },
  nav: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', alignSelf: 'stretch', height: 76,
    paddingHorizontal: 18, backgroundColor: 'transparent'   // seamless: no line, the screen runs straight into it
  },
  slot: { flex: 1, alignItems: 'stretch' },
  button: { height: 66, alignItems: 'center', justifyContent: 'center', gap: 4 },
  mark: { width: 6, height: 6, borderRadius: 3, backgroundColor: 'transparent', shadowOpacity: 0.9, shadowRadius: 6, shadowOffset: { width: 0, height: 0 } },
  orbWrap: {},
  orb: { height: 56, paddingHorizontal: 10, flexDirection: 'row', alignItems: 'center', gap: 8 },
  light: { width: 13, height: 13, borderRadius: 7, opacity: 0.3 },
  lightOn: { opacity: 1, width: 16, height: 16, borderRadius: 8, shadowOpacity: 1, shadowRadius: 8, shadowOffset: { width: 0, height: 0 }, elevation: 4 },
  fanRow: { position: 'absolute', bottom: 80, left: 0, right: 0, alignItems: 'center', zIndex: 5 },
  deck: { flexDirection: 'row', gap: 4, padding: 6, borderRadius: 40, borderWidth: 1.5, backgroundColor: C.track,
    shadowOpacity: C.dark ? 0.6 : 0.3, shadowRadius: 18, shadowOffset: { width: 0, height: 0 }, elevation: 8 },
  fanDot: { width: 58, height: 58, alignItems: 'center', justifyContent: 'center', overflow: 'visible' },
  fanOff: { width: 14, height: 14, borderRadius: 7, opacity: 0.55 },
  badge: { position: 'absolute', top: 2, left: '50%', marginLeft: 6, minWidth: 18, height: 18, paddingHorizontal: 5, borderRadius: 9, backgroundColor: C.off, alignItems: 'center', justifyContent: 'center' },
  badgeText: { fontFamily: F.bodyBold, fontSize: 11, color: '#fff' }
}));
