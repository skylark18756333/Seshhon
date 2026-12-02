// The welcome card shown after sign-up, and again from "Show the tour" on the You page. Its button starts "Show me
// around" (tips.ts), which walks every function on the real screens; then the thanks card (Thanks, below) takes the
// person straight on to adding friends. After it, a tip pops up the first time each button is tapped.
import React, { useEffect, useRef, useState } from 'react';
import { Linking, Modal, PanResponder, Platform, Pressable, Share, StyleSheet, Text, View } from 'react-native';
import Logo from './Logo';
import { pauseTips, startGuide } from './tips';
import { C, F, fade, themed } from './theme';

type Step = { art: React.ReactNode; title: string; body: React.ReactNode };

function steps(name: string): Step[] {
  return [
    {
      art: <View style={styles.bigLogo}><Logo status="on" /></View>,
      title: name ? 'Welcome, ' + name + '.' : 'Welcome to Cruzy.',
      body: 'Cruzy is the social app that gets you off the apps and out with your mates. Let me show you round, then we\'ll get your friends on.'
    },
  ];
}

export default function Tour({ name, onClose, onGuide }: { name: string; onClose: () => void; onGuide?: () => void }) {
  const list = steps(name);
  const [at, setAt] = useState(0);
  // Tips wait while the walkthrough is open, then start once it closes.
  useEffect(() => { pauseTips(true); return () => pauseTips(false); }, []);
  const last = at === list.length - 1;
  const move = (by: number) => {
    const to = at + by;
    if (to < 0) return;
    if (to >= list.length) { onClose(); return; }
    setAt(to);
  };
  // Swipe left or right to move between steps.
  const moveRef = useRef(move);
  moveRef.current = move;
  const swipe = useRef(PanResponder.create({
    onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dx) > 20 && Math.abs(g.dx) > Math.abs(g.dy),
    onPanResponderRelease: (_, g) => { if (Math.abs(g.dx) > 50) moveRef.current(g.dx < 0 ? 1 : -1); }
  })).current;
  const s = list[at];
  return (
    <Modal transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <View style={styles.dim} {...swipe.panHandlers}>
        <View style={styles.card} accessibilityViewIsModal accessibilityLabel={s.title}>
          <View style={styles.headRow}>
            <Text style={styles.eyebrow}>{at + 1} of {list.length}</Text>
            <Pressable onPress={onClose} accessibilityRole="button" style={styles.skip}><Text style={styles.skipText}>{last ? "I'll explore myself" : 'Skip'}</Text></Pressable>
          </View>
          <View style={styles.art}>{s.art}</View>
          <Text style={styles.h1} accessibilityRole="header">{s.title}</Text>
          <Text style={styles.body}>{s.body}</Text>
          <View style={styles.dots}>
            {list.map((_, i) => <View key={i} style={[styles.dot, i === at && styles.dotOn]} />)}
          </View>
          <View style={styles.row}>
            {at ? (
              <Pressable style={[styles.btn, styles.btnGhost]} onPress={() => move(-1)} accessibilityRole="button">
                <Text style={[styles.btnText, { color: C.fg }]}>Back</Text>
              </Pressable>
            ) : null}
            {/* The last step hands over to "Show me around" on the real screens (tips.ts). */}
            <Pressable style={styles.btn} onPress={() => { if (last) { if (onGuide) onGuide(); else { onClose(); startGuide(); } } else move(1); }} accessibilityRole="button">
              <Text style={styles.btnText}>{last ? 'Show me around' : at ? 'Next' : 'Show me'}</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

// Shown once after sign-up, when the tour and "Show me around" are done (or skipped): invite 3 to 5 mates by WhatsApp
// or text so the app isn't empty on day one. Each tap opens WhatsApp or the SMS app with the invite link filled in, and
// fills one of the five lights. Always skippable ("Later"); "Add friends" still opens QR code and bump.
const GOAL = 3, MAX = 5;
export function Thanks({ name, invite, onFriends, onClose }: { name: string; invite?: string | null; onFriends: () => void; onClose: () => void }) {
  const [sent, setSent] = useState(0);
  const text = "Add me on Cruzy so we can see when we're both up for a catch-up. https://cruzy.au/?invite=" + invite;
  const send = (how: 'wa' | 'sms' | 'other') => {
    if (!invite) { onClose(); onFriends(); return; }
    const body = encodeURIComponent(text);
    const url = how === 'wa' ? 'https://wa.me/?text=' + body : 'sms:' + (Platform.OS === 'ios' ? '&' : '?') + 'body=' + body;
    const open = how === 'other' ? Share.share({ title: 'Cruzy', message: text }) : Linking.openURL(url);
    Promise.resolve(open).catch(() => Share.share({ title: 'Cruzy', message: text })).catch(() => {});
    setSent(n => Math.min(MAX, n + 1));
  };
  const done = sent >= GOAL;
  const title = done ? (sent >= MAX ? 'Legend. Your crew is on the way.' : 'Nice one. ' + sent + ' mates invited.')
    : name ? 'Invite your mates, ' + name + '.' : 'Invite your mates.';
  return (
    <Modal transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <View style={styles.dim}>
        <View style={styles.card} accessibilityViewIsModal accessibilityLabel="Invite your mates">
          <View style={styles.headRow}>
            <Text style={styles.eyebrow}>{done ? sent + ' invited' : 'Invite ' + GOAL + ' to ' + MAX + ' mates'}</Text>
            <Pressable onPress={onClose} accessibilityRole="button" style={styles.skip}><Text style={styles.skipText}>{done ? 'Done' : 'Later'}</Text></Pressable>
          </View>
          <View style={[styles.art, { height: 120 }]}>
            <View style={styles.lights} accessibilityLabel={sent + ' of ' + MAX + ' invites sent'}>
              {Array.from({ length: MAX }, (_, i) => {
                const lit = i < sent;
                const col = i < GOAL ? C.on : C.accent;
                return <View key={i} style={[styles.light, { borderColor: lit ? col : C.line }, lit && { backgroundColor: col, shadowColor: col, shadowOpacity: 0.9 }]} />;
              })}
            </View>
          </View>
          <Text style={styles.h1} accessibilityRole="header">{title}</Text>
          <Text style={styles.body}>{done ? 'Keep going or jump in. You\'ll see them on Home once they join and go green.' : 'Cruzy is better with your crew on it. Send your link to a few mates and they\'ll land straight in your friends.'}</Text>
          <View style={styles.row}>
            <Pressable style={[styles.btn, { backgroundColor: '#25D366' }]} onPress={() => send('wa')} accessibilityRole="button" accessibilityLabel="Invite by WhatsApp">
              <Text style={[styles.btnText, { color: '#04210F' }]}>WhatsApp</Text>
            </Pressable>
            <Pressable style={styles.btn} onPress={() => send('sms')} accessibilityRole="button" accessibilityLabel="Invite by text message">
              <Text style={styles.btnText}>Text</Text>
            </Pressable>
          </View>
          <View style={styles.row}>
            <Pressable style={[styles.btn, styles.btnGhost]} onPress={() => send('other')} accessibilityRole="button">
              <Text style={[styles.btnText, { color: C.fg }]}>Other apps</Text>
            </Pressable>
            <Pressable style={[styles.btn, styles.btnGhost]} onPress={() => { onClose(); onFriends(); }} accessibilityRole="button">
              <Text style={[styles.btnText, { color: C.fg }]}>QR or bump</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = themed(() => StyleSheet.create({
  dim: { flex: 1, justifyContent: 'flex-end', alignItems: 'center', padding: 16, backgroundColor: C.dark ? 'rgba(5, 5, 6, 0.82)' : 'rgba(17, 17, 20, 0.55)' },
  card: { width: '100%', maxWidth: 420, backgroundColor: C.dark ? C.bg : '#FFFFFF', borderWidth: 1, borderColor: C.line, borderRadius: 26, paddingTop: 18, paddingHorizontal: 20, paddingBottom: 20, gap: 14 },
  headRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 40 },
  eyebrow: { fontFamily: F.bodyBold, fontSize: 12, letterSpacing: 1.4, textTransform: 'uppercase', color: C.muted },
  skip: { minHeight: 40, paddingHorizontal: 4, justifyContent: 'center' },
  skipText: { fontFamily: F.body, fontSize: 14, color: C.muted, textDecorationLine: 'underline' },
  art: { height: 170, borderRadius: 18, backgroundColor: C.dark ? C.surface : C.bg, borderWidth: 1, borderColor: C.line, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  h1: { fontFamily: F.display, fontSize: 26, lineHeight: 29, letterSpacing: -0.5, color: C.fg },
  body: { fontFamily: F.body, fontSize: 16, lineHeight: 22, color: C.muted },
  strong: { fontFamily: F.bodyBold },
  dots: { flexDirection: 'row', justifyContent: 'center', gap: 6 },
  dot: { width: 7, height: 7, borderRadius: 4, backgroundColor: C.line },
  dotOn: { width: 20, backgroundColor: C.accent },
  row: { flexDirection: 'row', gap: 12 },
  btn: { flex: 1, minHeight: 54, borderRadius: 27, backgroundColor: C.accent, alignItems: 'center', justifyContent: 'center' },
  btnGhost: { backgroundColor: C.surface, borderWidth: 1, borderColor: C.line },
  btnText: { fontFamily: F.bodyBold, fontSize: 16, color: C.accentInk },

  lights: { flexDirection: 'row', gap: 14 },
  light: { width: 30, height: 30, borderRadius: 15, borderWidth: 2.5, shadowRadius: 10, shadowOpacity: 0, shadowOffset: { width: 0, height: 0 } },

  bigLogo: { transform: [{ scale: 1.5 }] },
  switchCard: { width: '86%', gap: 2 },
  switchEyebrow: { fontFamily: F.bodyBold, fontSize: 11, letterSpacing: 1.4, textTransform: 'uppercase', color: C.muted },
  switchWord: { fontFamily: F.display, fontSize: 26, lineHeight: 30, marginBottom: 8 },
  track: { flexDirection: 'row', height: 58, borderRadius: 29, backgroundColor: C.track, borderWidth: 1 },
  stop: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  stopDot: { width: 22, height: 22, borderRadius: 11, borderWidth: 2.5 },
  orb: { position: 'absolute', top: 4, bottom: 4, left: 4, right: 4, borderRadius: 25, shadowOpacity: 0.9, shadowRadius: 14, shadowOffset: { width: 0, height: 0 }, elevation: 6 },
  tiles: { width: '90%', flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  tile: { width: '48%', flexGrow: 1, height: 64, borderRadius: 16, padding: 10, justifyContent: 'space-between' },
  tileEmoji: { fontSize: 16 },
  tileTitle: { fontFamily: F.bodyBold, fontSize: 13, color: '#fff' },
  sesh: { width: '86%', borderRadius: 20, padding: 12, gap: 6 },
  livePill: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', backgroundColor: 'rgba(0, 0, 0, 0.25)', borderRadius: 10, paddingVertical: 3, paddingHorizontal: 8 },
  liveDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: C.on },
  liveText: { fontFamily: F.bodyBold, fontSize: 10, letterSpacing: 1.2, color: '#fff' },
  seshTitle: { fontFamily: F.display, fontSize: 22, color: '#fff' },
  seshFaces: { flexDirection: 'row', alignItems: 'center' },
  seshFace: { borderWidth: 2, borderColor: 'rgba(255, 255, 255, 0.9)', borderRadius: 14 },
  seshSmall: { fontFamily: F.body, fontSize: 12, color: 'rgba(255, 255, 255, 0.85)' },
  seg: { flexDirection: 'row', gap: 5 },
  segBtn: { flex: 1, height: 26, borderRadius: 10, backgroundColor: 'rgba(255, 255, 255, 0.18)', alignItems: 'center', justifyContent: 'center' },
  segOn: { backgroundColor: '#fff' },
  segText: { fontFamily: F.bodyBold, fontSize: 11, color: '#fff' },
  segTextOn: { color: '#111114' },
  faces: { flexDirection: 'row', width: '90%', justifyContent: 'space-around', alignItems: 'center' },
  face: { alignItems: 'center', gap: 4 },
  faceRing: { borderWidth: 2.5, borderRadius: 32, padding: 2, shadowRadius: 12, shadowOffset: { width: 0, height: 0 } },
  faceName: { fontFamily: F.bodyBold, fontSize: 13, color: C.fg },
  faceState: { fontFamily: F.body, fontSize: 11 },
  headBtns: { gap: 8 },
  headBtn: { width: 38, height: 38, borderRadius: 19, borderWidth: 1, borderColor: C.line, backgroundColor: C.surface2, alignItems: 'center', justifyContent: 'center' },
  map: { width: '100%', height: '100%', backgroundColor: C.dark ? '#141B2A' : '#E4E7EC' },
  road: { position: 'absolute', left: '-20%', width: '140%', height: 6, backgroundColor: C.dark ? '#3A4256' : '#FFFFFF' },
  roadThin: { height: 4, backgroundColor: C.dark ? '#2E3546' : '#F4F5F7' },
  radar: { position: 'absolute', left: '50%', top: '50%', width: 120, height: 120, marginLeft: -60, marginTop: -60, borderRadius: 60, borderWidth: 2, borderColor: C.on, backgroundColor: fade(C.on, 0.12), shadowColor: C.on, shadowOpacity: 0.8, shadowRadius: 12, shadowOffset: { width: 0, height: 0 } },
  blip: { position: 'absolute', width: 12, height: 12, marginLeft: -6, marginTop: -6, borderRadius: 6, backgroundColor: C.on, borderWidth: 2, borderColor: '#fff' },
  blipGold: { backgroundColor: '#FFC53D' },
  me: { position: 'absolute', left: '50%', top: '50%', width: 14, height: 14, marginLeft: -7, marginTop: -7, borderRadius: 7, backgroundColor: '#1F7BFF', borderWidth: 3, borderColor: '#fff' },
  kms: { position: 'absolute', top: 10, left: 10, flexDirection: 'row', gap: 5 },
  km: { paddingVertical: 4, paddingHorizontal: 9, borderRadius: 12, backgroundColor: C.tabBg, borderWidth: 1, borderColor: C.line },
  kmOn: { backgroundColor: C.on, borderColor: C.on },
  kmText: { fontFamily: F.bodyBold, fontSize: 11, color: C.fg },
  kmTextOn: { color: '#04210F' }
}));
