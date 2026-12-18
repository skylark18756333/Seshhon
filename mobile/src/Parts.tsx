// Pieces more than one native screen uses: the header with the logo and you, the status glow, faces,
// buttons and the toast. Same look as the web app's topBar(), avatar() and .btn in docs/.
import { LinearGradient } from 'expo-linear-gradient';
import React, { useCallback, useEffect, useState } from 'react';
import { AppState, Image, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { Colour } from './api';
import { useCakeToday } from './birthdays';
import Icon from './Icon';
import CruzyIcon from './CruzyIcon';
import Logo from './Logo';
import { rpc } from './session';
import { Tip } from './Tip';
import type { Frendzy } from './useFrendzy';
import { C, COLOURS, F, fade, hue, initials, setMyTint, themed } from './theme';

// The top of the screen glows in your status colour, so you can tell at a glance where you are. App.tsx draws it
// from the very top edge, behind the status bar. One smooth gradient with many stops along the same curve, so the
// fade has no visible steps (the old stack of 5 px strips showed as bands behind the logo and status card).
const GLOW_HEIGHT = 320;
const GLOW_TOP = 0.5;
// How strongly the colour shows at a depth below the status bar: GLOW_TOP at the top, easing to nothing at GLOW_HEIGHT.
function glowAlpha(depth: number): number {
  const t = Math.min(1, Math.max(0, depth / GLOW_HEIGHT));
  return GLOW_TOP * Math.pow(1 - t, 2.2);
}
const GLOW_STOPS = 48;
// Memoised: it only needs drawing again when your colour or the status bar height changes.
export const Glow = React.memo(function Glow({ colour }: { colour: Colour }) {
  const inset = useSafeAreaInsets().top;
  const rgb = COLOURS[colour];
  const total = GLOW_HEIGHT + inset;
  const colors: string[] = [fade(rgb, GLOW_TOP)];
  const locations: number[] = [0];
  for (let i = 0; i <= GLOW_STOPS; i++) {
    const depth = (GLOW_HEIGHT * i) / GLOW_STOPS;
    colors.push(fade(rgb, glowAlpha(depth)));
    locations.push((inset + depth) / total);
  }
  return (
    <LinearGradient pointerEvents="none" colors={colors as unknown as readonly [string, string, ...string[]]} locations={locations as unknown as readonly [number, number, ...number[]]}
      dither style={[styles.glow, { top: 0, height: total }]} />
  );
});

// Mix two #rrggbb colours: part 0 is all a, part 1 is all b.
function mix(a: string, b: string, part: number): string {
  const n = (h: string) => { const x = h.replace('#', ''); const v = parseInt(x.length === 3 ? x.replace(/(.)/g, '$1$1') : x, 16); return [(v >> 16) & 255, (v >> 8) & 255, v & 255]; };
  const [p, q] = [n(a), n(b)];
  return '#' + p.map((c, k) => Math.round(c + (q[k] - c) * part).toString(16).padStart(2, '0')).join('');
}

// The logo bar that stays put at the top while the page scrolls under it, the way the Map's does. Its background is
// the screen's own background and status glow redrawn exactly, so it can't be told apart from the page, and its
// lower edge fades out so the page slides under it with no line. onHeight tells the page how much room to leave.
export function FloatHead({ colour, onHeight, children }: { colour?: Colour | null; onHeight: (h: number) => void; children: React.ReactNode }) {
  const inset = useSafeAreaInsets().top;
  const [h, setH] = useState(0);
  const rgb = colour ? COLOURS[colour] : null;
  const edge = rgb ? mix(C.bg, rgb, glowAlpha(h)) : C.bg;
  return (
    <View style={styles.floatHead} pointerEvents="box-none" onLayout={(e) => { const v = Math.round(e.nativeEvent.layout.height); setH(v); onHeight(v); }}>
      <View style={[StyleSheet.absoluteFill, styles.floatBack]} pointerEvents="none">
        {colour ? <View style={{ position: 'absolute', left: 0, right: 0, top: -inset, height: GLOW_HEIGHT + inset }}><Glow colour={colour} /></View> : null}
      </View>
      {children}
      <LinearGradient pointerEvents="none" colors={[edge, fade(edge, 0)]} style={styles.floatFade} />
    </View>
  );
}

// How many locked friend messages are waiting to be collected (migration 0038). Checked when a screen with the
// header opens and every half minute after; only the count is read here, the Messages screen opens them.
let waitingNow = 0;
const waitingListeners = new Set<(n: number) => void>();
export function setWaiting(n: number) { waitingNow = n; waitingListeners.forEach((l) => l(n)); }
export function useWaiting(on: boolean): number {
  const [n, setN] = useState(waitingNow);
  useEffect(() => {
    waitingListeners.add(setN);
    if (!on) return () => { waitingListeners.delete(setN); };
    const check = () => {
      if (AppState.currentState !== 'active') return;
      rpc('my_friend_messages').then((rows: unknown) => setWaiting(Array.isArray(rows) ? rows.length : 0), () => {});
    };
    check();
    const t = setInterval(check, 30000);
    return () => { clearInterval(t); waitingListeners.delete(setN); };
  }, [on]);
  return n;
}

// The header above every tab: the logo with the status lights on the left; Friends and you on the right.
// Messages live in the dock's Chats tab, which carries the new-message count.
export function TopBar({ f, onOpenWeb }: { f: Frendzy; onOpenWeb: (tab: string) => void }) {
  const me = f.state && f.state.me;
  const requests = f.state ? f.state.requests_in.length : 0;
  if (!me) return null;
  setMyTint(C[me.colour] || C.on);
  return (
    <View style={styles.top}>
      <Logo status={me.colour} onPick={(c) => { if (c !== me.colour) f.setColour(c); }} onHome={() => onOpenWeb('home')} />
      <View style={styles.topRight}>
        {f.admin ? (
          // Cruzy staff only: switches to the Admin portal (the same one as cruzy.au/admin/).
          <Pressable onPress={() => onOpenWeb('admin')} accessibilityRole="button" accessibilityLabel="Open the Admin portal" style={[styles.adminBtn, { borderColor: C[me.colour] || C.on }]} testID="open-admin">
            <Text style={styles.adminText}>Admin</Text>
          </Pressable>
        ) : null}
        <Tip id="top-friends" onPress={() => onOpenWeb('friends')}>{(press) => (
        <Pressable onPress={press} accessibilityRole="button" accessibilityLabel={'Friends' + (requests ? ', ' + requests + ' new requests' : '')} style={styles.headBtn} testID="open-friends">
          <Icon name="sesh" size={17} colour={C.fg} />
          {requests ? <View style={styles.headBadge}><Text style={styles.headBadgeText}>{requests}</Text></View> : null}
        </Pressable>
        )}</Tip>
        <Tip id="top-you" onPress={() => onOpenWeb('you')}>{(press) => (
        <Pressable onPress={press} accessibilityRole="button" accessibilityLabel="You" style={[styles.profile, { borderColor: COLOURS[me.colour] }]}>
          <Face id={me.id} name={me.name} photos={f.photos} size={32} font={11} />
        </Pressable>
        )}</Tip>
      </View>
    </View>
  );
}

// Someone's photo if they added one and you're allowed to see it, otherwise their initials on a colour of their own.
// Memoised, like Avatar below: a photo is only decoded and drawn again when it (or the face) changes.
export const Face = React.memo(function Face({ id, name, photos, size, font, away }: { id: string; name: string; photos: Record<string, string>; size: number; font: number; away?: boolean }) {
  const pic = photos[id];
  const h = hue(name);
  const cake = useCakeToday(id);   // a little cake on their birthday, if they share it (0057)
  const ring = (
    <View style={[styles.face, { width: size, height: size, borderRadius: size / 2, opacity: away ? 0.45 : 1, borderColor: away ? C.line : C.faceRing }]}>
      {pic
        ? <Image source={{ uri: pic }} style={{ width: size, height: size, borderRadius: size / 2 }} />
        : (
          <LinearGradient
            colors={[`hsl(${h}, 70%, 58%)`, `hsl(${(h + 40) % 360}, 65%, 38%)`]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={[styles.faceFill, { borderRadius: size / 2 }]}
          >
            <Text style={[styles.faceInitials, { fontSize: font }]}>{initials(name)}</Text>
          </LinearGradient>
        )}
    </View>
  );
  if (!cake) return ring;
  return (
    <View style={{ width: size, height: size }}>
      {ring}
      <View style={[styles.cake, { right: -size * 0.08, bottom: -size * 0.06 }]} accessibilityLabel="Birthday today"><CruzyIcon name="cake" size={Math.max(14, Math.round(size * 0.38))} colour="#FFFFFF" /></View>
    </View>
  );
});

// The web app's .avatar: a face in a ring of a colour (status colour, or green for people in the sesh).
export const Avatar = React.memo(function Avatar({ id, name, photos, ring, size, font }: { id?: string; name: string; photos: Record<string, string>; ring?: string; size?: number; font?: number }) {
  const s = size || 40;
  const pic = id ? photos[id] : undefined;
  return (
    <View style={[styles.avatar, { width: s, height: s, borderRadius: s / 2, borderColor: ring || C.line }]}>
      {pic ? <Image source={{ uri: pic }} style={{ width: s - 4, height: s - 4, borderRadius: (s - 4) / 2 }} />
        : <Text style={[styles.avatarText, { fontSize: font || (s < 40 ? 12 : 13) }]}>{initials(name)}</Text>}
    </View>
  );
});

export function Button({ label, onPress, small, ghost, colour, ink, disabled, icon, pressed, testID }: {
  label: string; onPress: () => void; small?: boolean; ghost?: boolean; colour?: string; ink?: boolean;
  disabled?: boolean; icon?: string; pressed?: boolean; testID?: string;
}) {
  const textStyle = [styles.btnText, small && styles.btnTextSmall, ghost && styles.btnTextGhost, ink ? { color: C.ink } : null, disabled && styles.btnTextOff];
  const iconColour = disabled ? C.muted : ghost ? C.fg : ink ? C.ink : C.accentInk;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled, ...(pressed === undefined ? {} : { selected: pressed }) }}
      disabled={disabled}
      onPress={onPress}
      testID={testID}
      style={[styles.btn, small && styles.btnSmall, ghost && styles.btnGhost, colour ? { backgroundColor: colour } : null, disabled && styles.btnOff]}
    >
      {C.accentTo && !ghost && !colour && !disabled
        ? <LinearGradient colors={[C.accent, C.accentTo]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={styles.btnFade} />
        : null}
      <View style={styles.btnRow}>
        {icon ? <Icon name={icon} size={small ? 14 : 16} colour={iconColour} /> : null}
        <Text style={textStyle}>{label}</Text>
      </View>
    </Pressable>
  );
}

// Sits above the dock (84 high plus the phone's bottom edge), so the dock never covers it.
export function Toast({ text }: { text: string | null }) {
  const inset = useSafeAreaInsets();
  if (!text) return null;
  return <View style={[styles.toast, { bottom: 92 + inset.bottom }]} pointerEvents="none"><Text style={styles.toastText}>{text}</Text></View>;
}

const styles = themed(() => StyleSheet.create({
  glow: { position: 'absolute', left: 0, right: 0 },
  floatHead: { position: 'absolute', top: 0, left: 0, right: 0, zIndex: 3 },
  floatBack: { overflow: 'hidden', backgroundColor: C.bg },
  floatFade: { position: 'absolute', left: 0, right: 0, top: '100%', height: 32 },
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, paddingHorizontal: 16, paddingTop: 0, paddingBottom: 4, maxWidth: 440, width: '100%', alignSelf: 'center' },
  topRight: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  adminBtn: { height: 34, paddingHorizontal: 12, borderRadius: 17, borderWidth: 1, borderColor: C.accent, backgroundColor: C.surface, alignItems: 'center', justifyContent: 'center' },
  adminText: { color: C.fg, fontFamily: F.bodyBold, fontSize: 13 },
  headBtn: { width: 34, height: 34, borderRadius: 17, borderWidth: 1, borderColor: C.line, backgroundColor: C.surface, alignItems: 'center', justifyContent: 'center' },
  headBadge: { position: 'absolute', top: -3, right: -3, minWidth: 18, height: 18, paddingHorizontal: 4, borderRadius: 9, backgroundColor: C.off, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: C.bg },
  headBadgeText: { fontFamily: F.bodyBold, fontSize: 10, color: '#fff' },
  pill: { fontFamily: F.bodyBold, fontSize: 12, letterSpacing: 0.8, textTransform: 'uppercase', paddingVertical: 5, paddingHorizontal: 10, borderRadius: 999, borderWidth: 1, borderColor: C.off, color: C.off },
  profile: { width: 36, height: 36, borderRadius: 18, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },

  face: { borderWidth: 2, overflow: 'hidden' },
  cake: { position: 'absolute' },
  faceFill: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  faceInitials: { fontFamily: F.display, color: '#fff' },
  avatar: { borderWidth: 2, backgroundColor: C.surface2, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  avatarText: { fontFamily: F.bodyBold, color: C.fg },

  btn: { minHeight: 54, paddingHorizontal: 20, borderRadius: 27, backgroundColor: C.accent, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  btnRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  btnFade: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, borderRadius: 27 },
  btnSmall: { minHeight: 44, paddingHorizontal: 18, borderRadius: 22 },
  btnGhost: { backgroundColor: C.surface, borderWidth: 1, borderColor: C.line },
  btnOff: { backgroundColor: C.surface2, borderWidth: 0 },
  btnText: { fontFamily: F.bodyBold, fontSize: 16, color: C.accentInk },
  btnTextSmall: { fontSize: 14 },
  btnTextGhost: { color: C.fg },
  btnTextOff: { color: C.muted },

  toast: { position: 'absolute', left: 16, right: 16, bottom: 16, alignItems: 'center', zIndex: 20, elevation: 20 },
  toastText: { fontFamily: F.bodyBold, fontSize: 14, color: C.bg, backgroundColor: C.fg, paddingVertical: 12, paddingHorizontal: 18, borderRadius: 24, textAlign: 'center', overflow: 'hidden' }
}));

// Pull down to refresh, for a screen's main list: spins in the look's colour until the read is done.
// While a control on the page is being dragged sideways (the Home status switch), the page must not scroll or start a
// pull-to-refresh: on Android either one used to steal the finger part-way, so the switch stuck and jumped back.
export const HoldScroll = React.createContext<(on: boolean) => void>(() => {});

export function usePullRefresh(load: () => Promise<unknown> | void, enabled = true) {
  const [on, setOn] = useState(false);
  const pull = useCallback(() => {
    setOn(true);
    Promise.resolve().then(load).catch(() => {}).then(() => setOn(false));
  }, [load]);
  return <RefreshControl enabled={enabled} refreshing={on} onRefresh={pull} tintColor={C.fg} colors={[C.on, C.thinking, C.off]} progressBackgroundColor={C.bg} />;
}
