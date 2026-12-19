// Crew group chats (Sarah, 2026-12-17; migration 0098_crew_chats). Locked like friend messages (Messages.tsx): this
// phone locks one copy of each message for every other member with that member's lock, the database holds only the
// scrambled copies until each phone collects its own, then deletes them. History lives on this phone only.
// A catch-up can be linked to the chat: it travels as a locked message with a hidden marker and shows as a card
// (its name, when, and whether you're in). Linking invites the crew members who are the organiser's friends.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Crypto from 'expo-crypto';
import nacl from 'tweetnacl';
import { decodeBase64, decodeUTF8, encodeBase64, encodeUTF8 } from 'tweetnacl-util';
import { loadCrews, type Crew } from './api';
import Icon from './Icon';
import KeyboardSafe from './KeyboardSafe';
import { ensureKey } from './Messages';
import { Group } from './Notifications';
import { Button, Face } from './Parts';
import { newDraft, openPlanner } from './plans';
import { rpc, type ApiError } from './session';
import { statusTint, useDockSpace } from './Tabs';
import type { Frendzy } from './useFrendzy';
import { C, F, fade, first, fmtTime, fmtWhen, themed } from './theme';

nacl.setPRNG((x, n) => { x.set(Crypto.getRandomBytes(n)); });

export type CrewMsg = { id: string; from: string; name: string; me: boolean; text: string; at: string; state?: 'sending' | 'failed' };
type CrewHistory = { chats: Record<string, CrewMsg[]>; seen: Record<string, string> };
const MAX_KEPT = 300;

/* ---------- a linked catch-up, inside a message ---------- */
// Hidden marker, the card's details, then words an older app shows instead.
const CARD = '\u2063C:';
type Card = { id: string; name: string; at?: string | null };
function cardText(c: Card): string { return CARD + JSON.stringify(c) + '\u2063 Linked a catch-up: ' + c.name; }
function readCard(text: string): Card | null {
  if (!text.startsWith(CARD)) return null;
  const end = text.indexOf('\u2063', CARD.length);
  try { const c = JSON.parse(text.slice(CARD.length, end)); return c && typeof c.id === 'string' ? { id: c.id, name: String(c.name || 'Catch-up'), at: c.at || null } : null; } catch (_) { return null; }
}
function preview(m: CrewMsg): string { const c = readCard(m.text); return c ? 'Catch-up: ' + c.name : m.text; }

/* ---------- which catch-ups belong to a crew chat (Sarah, 2026-12-19) ---------- */
// A catch-up started or linked in a crew chat uses that crew chat as its chat, instead of the usual catch-up chat.
// The link is only known on the phones (from the card), kept here; the crew chat itself stays on the phones after
// the catch-up ends.
let links: Record<string, string> = {};
let linksFor = '';
const linkSubs = new Set<(l: Record<string, string>) => void>();
async function loadLinks(uid: string): Promise<void> {
  if (!uid || linksFor === uid) return;
  linksFor = uid;
  try { const raw = await AsyncStorage.getItem('crew-links-' + uid); links = raw ? JSON.parse(raw) || {} : {}; } catch (_) { links = {}; }
  linkSubs.forEach((f) => f(links));
}
function noteLink(uid: string, sesh: string, crew: string): void {
  if (links[sesh] === crew) return;
  links = { ...links, [sesh]: crew };
  AsyncStorage.setItem('crew-links-' + uid, JSON.stringify(links)).catch(() => {});
  linkSubs.forEach((f) => f(links));
}
export function useCrewLinks(uid: string): Record<string, string> {
  const [l, setL] = useState(links);
  useEffect(() => { linkSubs.add(setL); loadLinks(uid).then(() => setL(links)); return () => { linkSubs.delete(setL); }; }, [uid]);
  return l;
}
// Messages (or wherever) opens a crew's chat: App.tsx registers how.
let crewOpener: ((id: string) => void) | null = null;
export function onCrewChatWanted(fn: (id: string) => void) { crewOpener = fn; }
export function openCrewChat(id: string) { if (crewOpener) crewOpener(id); }

/* ---------- history kept on this phone ---------- */
async function load(uid: string): Promise<CrewHistory> {
  try { const raw = await AsyncStorage.getItem('crew-history-' + uid); if (raw) { const h = JSON.parse(raw); return { chats: h.chats || {}, seen: h.seen || {} }; } } catch (_) { /* start empty */ }
  return { chats: {}, seen: {} };
}
function save(uid: string, h: CrewHistory): void {
  const chats: Record<string, CrewMsg[]> = {};
  for (const k of Object.keys(h.chats)) chats[k] = h.chats[k].filter((m) => !m.state);
  AsyncStorage.setItem('crew-history-' + uid, JSON.stringify({ chats, seen: h.seen })).catch(() => {});
}
function add(h: CrewHistory, crew: string, m: CrewMsg): CrewHistory {
  const list = h.chats[crew] || [];
  if (list.some((x) => x.id === m.id)) return h;
  return { ...h, chats: { ...h.chats, [crew]: list.concat(m).sort((a, b) => a.at.localeCompare(b.at)).slice(-MAX_KEPT) } };
}

/* ---------- send and collect ---------- */
async function lockAndSend(uid: string, crew: string, text: string): Promise<string> {
  const kp = await ensureKey(uid);
  const keys: { id: string; key: string }[] = await rpc('crew_message_keys', { p_crew: crew });
  if (!keys || !keys.length) throw Object.assign(new Error("Nobody else in this crew has opened Messages yet, so there's no lock for them."), { shown: true });
  const items = keys.map((k) => {
    const nonce = nacl.randomBytes(nacl.box.nonceLength);
    const box = nacl.box(decodeUTF8(text), nonce, decodeBase64(k.key), kp.secretKey);
    return { to: k.id, body: encodeBase64(nonce) + '.' + encodeBase64(box) };
  });
  return rpc('send_crew_message', { p_crew: crew, p_sender_key: encodeBase64(kp.publicKey), p_items: items });
}
type Row = { id: string; msg: string; crew: string; from: string; name: string; key: string; body: string; at: string };
async function collect(uid: string, h: CrewHistory): Promise<CrewHistory> {
  const kp = await ensureKey(uid);
  const rows: Row[] = await rpc('my_crew_messages');
  if (!rows || !rows.length) return h;
  let next = h;
  for (const r of rows) {
    let text = "Couldn't open this message.";
    try {
      const [n, b] = r.body.split('.');
      const opened = nacl.box.open(decodeBase64(b), decodeBase64(n), decodeBase64(r.key), kp.secretKey);
      if (opened) text = encodeUTF8(opened);
    } catch (_) { /* leave the note */ }
    const card = readCard(text);
    if (card) noteLink(uid, card.id, r.crew);
    next = add(next, r.crew, { id: r.msg, from: r.from, name: r.name, me: false, text, at: r.at });
  }
  save(uid, next);
  await rpc('got_crew_messages', { p_ids: rows.map((r) => r.id) });
  return next;
}

// Opening Messages straight on a crew's chat (the Chat button on a crew).
let pendingCrew: string | null = null;
export function chatWithCrew(id: string | null) { pendingCrew = id; }
export function takePendingCrew(): string | null { const p = pendingCrew; pendingCrew = null; return p; }

/* ---------- the crews and their chats, while Messages is open ---------- */
export type CrewChats = {
  crews: Crew[]; hist: CrewHistory; open: string | null; setOpen: (id: string | null) => void;
  send: (crew: string, text: string) => void; retry: (crew: string, m: CrewMsg) => void; refresh: () => Promise<void>;
};
export function useCrewChats(f: Frendzy, uid: string): CrewChats {
  const [crews, setCrews] = useState<Crew[]>([]);
  const [hist, setHist] = useState<CrewHistory>({ chats: {}, seen: {} });
  const [open, setOpenRaw] = useState<string | null>(() => takePendingCrew());
  const live = useRef(hist);
  live.current = hist;
  const tick = useRef<() => Promise<void>>(async () => {});
  useEffect(() => {
    if (!uid) return;
    let gone = false;
    const run = async () => {
      try {
        const base = live.current;
        const next = await collect(uid, base);
        if (!gone && next !== base) setHist((cur) => {
          if (cur === base) return next;
          let m = cur;
          for (const k of Object.keys(next.chats)) for (const x of next.chats[k]) m = add(m, k, x);
          return m;
        });
      } catch (_) { /* not set up yet or offline: try again next time */ }
    };
    tick.current = run;
    loadLinks(uid);
    load(uid).then((h) => { if (gone) return; setHist(h); live.current = h; run(); });
    const readCrews = () => loadCrews().then((c) => { if (!gone && c !== 'off') setCrews(c.crews.filter((x) => x.state === 'member')); }, () => {});
    readCrews();
    const t1 = setInterval(run, 4000), t2 = setInterval(readCrews, 30000);
    return () => { gone = true; clearInterval(t1); clearInterval(t2); };
  }, [uid]);
  const markSeen = (id: string, h: CrewHistory): CrewHistory => {
    const l = h.chats[id]; const m = l && l[l.length - 1];
    if (!m) return h;
    const n = { ...h, seen: { ...h.seen, [id]: m.at } }; save(uid, n); return n;
  };
  const setOpen = (id: string | null) => { setOpenRaw(id); if (id) setHist((h) => markSeen(id, h)); };
  useEffect(() => { if (open) setHist((h) => markSeen(open, h)); }, [open, (open && hist.chats[open]?.length) || 0]);
  const deliver = useCallback((crew: string, local: CrewMsg) => {
    lockAndSend(uid, crew, local.text).then((id) => {
      setHist((h) => { const list = (h.chats[crew] || []).filter((x) => x.id !== local.id); const n = add({ ...h, chats: { ...h.chats, [crew]: list } }, crew, { ...local, id, state: undefined }); save(uid, n); return n; });
    }, (e: ApiError) => {
      setHist((h) => ({ ...h, chats: { ...h.chats, [crew]: (h.chats[crew] || []).map((x) => (x.id === local.id ? { ...x, state: 'failed' as const } : x)) } }));
      if (!e.signedOut && !e.network && e.message) f.say(e.message);
    });
  }, [uid, f]);
  const send = useCallback((crew: string, text: string) => {
    const card = readCard(text);
    if (card) noteLink(uid, card.id, crew);
    const local: CrewMsg = { id: 'local-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7), from: uid, name: '', me: true, text, at: new Date().toISOString(), state: 'sending' };
    setHist((h) => add(h, crew, local));
    deliver(crew, local);
  }, [uid, deliver]);
  const retry = useCallback((crew: string, m: CrewMsg) => {
    if (m.state !== 'failed') return;
    const again = { ...m, state: 'sending' as const };
    setHist((h) => ({ ...h, chats: { ...h.chats, [crew]: (h.chats[crew] || []).map((x) => (x.id === m.id ? again : x)) } }));
    deliver(crew, again);
  }, [deliver]);
  return { crews, hist, open, setOpen, send, retry, refresh: () => tick.current() };
}

/* ---------- the crew rows in the Messages list ---------- */
export function CrewRows({ f, cc, tint }: { f: Frendzy; cc: CrewChats; tint: string }) {
  if (!cc.crews.length) return null;
  const last = (id: string) => { const l = cc.hist.chats[id]; return l && l[l.length - 1]; };
  const list = cc.crews.slice().sort((a, b) => (last(b.id)?.at || '').localeCompare(last(a.id)?.at || '') || a.name.localeCompare(b.name));
  return (
    <>
      <Group label="Crews" />
      {list.map((c) => {
        const m = last(c.id);
        const un = !!m && !m.me && m.at > (cc.hist.seen[c.id] || '');
        const faces = c.members.filter((x) => x.state === 'member').slice(0, 3);
        return (
          <Pressable key={c.id} onPress={() => cc.setOpen(c.id)} testID={'crew-chat-' + c.name}
            style={({ pressed }) => [styles.card, un && { borderColor: fade(tint, 0.55), backgroundColor: fade(tint, C.dark ? 0.08 : 0.06) }, pressed && { opacity: 0.75 }]}
            accessibilityRole="button" accessibilityLabel={c.name + ' crew chat' + (un ? ', new message' : '')}>
            <View style={styles.stack}>
              {faces.map((x, i) => (
                <View key={x.id} style={[styles.stackFace, { left: i * 12, top: i % 2 ? 14 : 2, zIndex: 3 - i }]}>
                  <Face id={x.id} name={x.name} photos={f.photos} size={26} font={11} />
                </View>
              ))}
            </View>
            <View style={styles.grow}>
              <View style={styles.titleRow}>
                <Text style={[styles.body, styles.strong, styles.shrink]} numberOfLines={1}>{c.name}</Text>
                {m ? <Text style={[styles.muted, styles.tiny, un && { color: tint }]}>{fmtTime(m.at)}</Text> : null}
              </View>
              <Text style={[styles.muted, styles.small, un && styles.unreadText]} numberOfLines={1}>
                {m ? (m.me ? 'You' : first(m.name)) + ': ' + preview(m) : c.members.filter((x) => x.state === 'member').length + ' in the crew. Say hi'}
              </Text>
            </View>
            {un ? <View style={[styles.lightCore, { backgroundColor: tint, shadowColor: tint }]} /> : null}
          </Pressable>
        );
      })}
    </>
  );
}

/* ---------- one crew's chat ---------- */
export function CrewChatView({ f, cc, onSesh }: { f: Frendzy; cc: CrewChats; onSesh: () => void }) {
  const dock = useDockSpace();
  const me = f.state && f.state.me;
  const crew = cc.crews.find((c) => c.id === cc.open);
  const [text, setText] = useState('');
  const [sheet, setSheet] = useState(false);
  const scroll = useRef<ScrollView>(null);
  if (!me || !cc.open) return null;
  const crewId = cc.open;
  const msgs = cc.hist.chats[crewId] || [];
  const tint = statusTint(me.colour);
  const members = crew ? crew.members.filter((x) => x.state === 'member') : [];
  const friendIds = new Set(((f.state && f.state.friends) || []).map((x) => x.id));
  const others = members.filter((x) => x.id !== me.id).map((x) => x.id);
  const seshes = (f.state && f.state.seshes) || [];
  const mineOpen = seshes.filter((s) => s.mine);
  const send = () => { const b = text.trim().slice(0, 1000); if (!b) return; setText(''); cc.send(crewId, b); };

  // Link a catch-up of yours: crew members who are your friends get an invite, then the card goes in the chat.
  const link = async (id: string, fallback: string) => {
    setSheet(false);
    const s = seshes.find((x) => x.id === id);
    try {
      const d: any = await rpc('sesh_details', { p_sesh: id }).catch(() => null);
      const ask = others.filter((x) => friendIds.has(x));
      if (s && s.private && ask.length) await rpc('invite_to_sesh', { p_sesh: id, p_friends: ask });
      cc.send(crewId, cardText({ id, name: (d && d.name) || fallback, at: s && s.planned ? s.starts_at || null : null }));
    } catch (e: any) { f.say((e && e.message) || "Couldn't link that catch-up."); }
  };
  const startNow = async () => {
    setSheet(false);
    if (me.colour !== 'on') { f.say('Slide your switch to green to start a catch-up.'); return; }
    const ask = others.filter((x) => friendIds.has(x));
    if (!ask.length) { f.say('Nobody in this crew is on your friends list yet.'); return; }
    const name = (crew ? crew.name : 'Crew') + ' catch-up';
    try {
      const s: any = await rpc('start_private_sesh', { p_friends: ask });
      try { await rpc('set_sesh_details', { p_sesh: s.id, p_name: name, p_emoji: null, p_private: true, p_colour: null }); } catch (_) { /* the name is a nice-to-have */ }
      cc.send(crewId, cardText({ id: s.id, name, at: null }));
      f.refresh();
    } catch (e: any) { f.say((e && e.message) || "Couldn't start it."); }
  };
  const plan = () => {
    setSheet(false);
    if (!crew) return;
    openPlanner(newDraft({ name: crew.name + ' catch-up', who: { kind: 'crew', id: crew.id, label: crew.name, members: others } }));
  };

  const cardView = (c: Card, mine: boolean) => {
    const s = seshes.find((x) => x.id === c.id);
    const future = !!s && !!s.starts_at && new Date(s.starts_at).getTime() > Date.now();
    const line = !s ? 'Ended, or not open to you' : s.am_member ? (future ? "You're in · " + fmtWhen(s.starts_at!) : "You're in · Live now") : future ? 'Invited · ' + fmtWhen(s.starts_at!) : "You're invited · Live now";
    return (
      <Pressable onPress={() => (s ? onSesh() : f.say(mine ? 'That catch-up has ended.' : 'That catch-up has ended, or only the organiser\'s friends can join.'))}
        style={[styles.seshCard, { borderColor: s ? fade(tint, 0.7) : C.line, shadowColor: tint, shadowOpacity: s && C.dark ? 0.6 : 0 }, !s && { opacity: 0.6 }]}
        accessibilityRole="button" accessibilityLabel={'Catch-up ' + c.name + '. ' + line}>
        <LinearGradient colors={[fade(tint, 0.9), fade(tint, 0.45)]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.seshIcon}>
          <Icon name="bolt" size={18} colour="#fff" />
        </LinearGradient>
        <View style={styles.grow}>
          <Text style={[styles.body, styles.strong]} numberOfLines={1}>{c.name}</Text>
          <Text style={[styles.muted, styles.small, s && { color: tint }]} numberOfLines={1}>{line}</Text>
        </View>
        {s ? <Icon name="arrow" size={18} colour={C.muted} /> : null}
      </Pressable>
    );
  };

  return (
    <View style={styles.fill}>
      <View style={styles.top}>
        <Pressable onPress={() => cc.setOpen(null)} accessibilityRole="button" accessibilityLabel="Back" style={styles.backBtn}>
          <Icon name="back" size={22} colour={C.fg} />
        </Pressable>
        <View style={[styles.grow, { justifyContent: 'center', minHeight: 48 }]}>
          <Text style={styles.whoName} numberOfLines={1} accessibilityRole="header">{crew ? crew.name : 'Crew'}</Text>
          <Text style={styles.whoLine} numberOfLines={1}>{members.map((x) => (x.id === me.id ? 'You' : first(x.name))).join(', ')}</Text>
        </View>
        <Pressable onPress={() => setSheet(true)} style={[styles.linkBtn, { borderColor: fade(tint, 0.6), backgroundColor: fade(tint, C.dark ? 0.14 : 0.1) }]}
          accessibilityRole="button" accessibilityLabel="Catch-up: start, plan or link one" testID="crew-chat-catchup">
          <Icon name="bolt" size={16} colour={tint} />
          <Text style={[styles.linkText, { color: tint }]}>Catch-up</Text>
        </Pressable>
      </View>
      <KeyboardSafe style={styles.fill}>
        <ScrollView ref={scroll} style={styles.fill} contentContainerStyle={[styles.view, styles.bottomUp]} keyboardShouldPersistTaps="handled"
          onContentSizeChange={() => scroll.current?.scrollToEnd({ animated: false })}>
          <Text style={[styles.muted, styles.small]}>Locked: only people in this crew can read these. Cruzy never keeps them, they live on your phones.</Text>
          {msgs.map((m, i) => {
            const prev = msgs[i - 1];
            const runStart = !prev || prev.from !== m.from || new Date(m.at).getTime() - new Date(prev.at).getTime() > 5 * 60000;
            const c = readCard(m.text);
            return (
              <View key={m.id} style={m.me ? styles.mineWrap : styles.theirsWrap}>
                {!m.me && runStart ? <Text style={styles.sender}>{first(m.name)}</Text> : null}
                <View style={styles.msgRow}>
                  {!m.me ? (runStart ? <Face id={m.from} name={m.name} photos={f.photos} size={28} font={11} /> : <View style={{ width: 28 }} />) : null}
                  {c ? cardView(c, m.me) : (
                    <Pressable onPress={() => (m.state === 'failed' ? cc.retry(crewId, m) : undefined)}
                      style={[styles.bubble, m.me ? styles.mine : styles.theirs, m.state === 'sending' && { opacity: 0.7 }, m.state === 'failed' && { opacity: 0.55 }]}>
                      <Text style={[styles.body, m.me && { color: C.accentInk }]}>{m.text}</Text>
                    </Pressable>
                  )}
                </View>
                {m.state === 'failed' ? <Text style={[styles.meta, { color: C.off }]}>Not sent. Tap it to try again</Text>
                  : <Text style={styles.meta}>{m.state === 'sending' ? 'Sending...' : fmtTime(m.at)}</Text>}
              </View>
            );
          })}
          {!msgs.length ? <Text style={styles.muted}>No messages yet. Say hi, or tap Catch-up to get one going.</Text> : null}
        </ScrollView>
        <View style={[styles.compose, { paddingBottom: 10 + dock }]}>
          <TextInput style={[styles.input, styles.grow]} value={text} onChangeText={setText} placeholder={'Message ' + (crew ? crew.name : 'the crew')}
            placeholderTextColor={C.muted} maxLength={1000} multiline accessibilityLabel="Message" />
          <Pressable style={[styles.send, !text.trim() && { opacity: 0.6 }]} onPress={send} disabled={!text.trim()} accessibilityRole="button" accessibilityLabel="Send" testID="crew-chat-send">
            <View style={{ width: 22, height: 22 }} pointerEvents="none"><Icon name="send" size={22} colour={C.accentInk} weight={2.4} /></View>
          </Pressable>
        </View>
      </KeyboardSafe>
      <Modal visible={sheet} transparent animationType="fade" onRequestClose={() => setSheet(false)}>
        <Pressable style={styles.shade} onPress={() => setSheet(false)}>
          <Pressable style={styles.sheet} onPress={() => {}}>
            <Text style={styles.sheetTitle}>Catch-up with {crew ? crew.name : 'the crew'}</Text>
            <Text style={[styles.muted, styles.small]}>It shows in the chat as a card, and this crew chat becomes its chat. Crew members who are your friends get an invite.</Text>
            {mineOpen.map((s) => (
              <Button key={s.id} ghost icon="bolt" label={'Link ' + (s.planned && s.starts_at ? 'your plan, ' + fmtWhen(s.starts_at) : 'your live catch-up')}
                onPress={() => link(s.id, s.planned ? 'Planned catch-up' : first(me.name) + "'s catch-up")} testID="crew-chat-link" />
            ))}
            <Button label="Start one now" icon="bolt" onPress={startNow} testID="crew-chat-start" />
            <Button ghost label="Plan one for later" onPress={plan} testID="crew-chat-plan" />
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  );
}

const styles = themed(() => StyleSheet.create({
  fill: { flex: 1 },
  top: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, paddingTop: 12, paddingBottom: 6, maxWidth: 440, width: '100%', alignSelf: 'center' },
  backBtn: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  view: { paddingHorizontal: 18, paddingTop: 14, paddingBottom: 24, gap: 10, maxWidth: 440, width: '100%', alignSelf: 'center' },
  bottomUp: { flexGrow: 1, justifyContent: 'flex-end' },
  grow: { flex: 1, minWidth: 0 },
  shrink: { flexShrink: 1 },
  body: { fontFamily: F.body, fontSize: 16, color: C.fg },
  strong: { fontFamily: F.bodyBold },
  muted: { fontFamily: F.body, fontSize: 16, lineHeight: 22, color: C.muted },
  small: { fontSize: 14, lineHeight: 20 },
  tiny: { fontSize: 12, lineHeight: 16 },
  unreadText: { color: C.fg, fontFamily: F.bodyBold },
  titleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  card: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 10, borderRadius: 18, borderWidth: 1, borderColor: C.line, backgroundColor: C.surface, overflow: 'hidden' },
  stack: { width: 46, height: 46 },
  stackFace: { position: 'absolute', borderRadius: 15, borderWidth: 2, borderColor: C.surface },
  lightCore: { width: 10, height: 10, borderRadius: 5, shadowOpacity: 0.9, shadowRadius: 6, shadowOffset: { width: 0, height: 0 } },
  whoName: { fontFamily: F.bodyBold, fontSize: 18, lineHeight: 22, color: C.fg },
  whoLine: { fontFamily: F.body, fontSize: 13, lineHeight: 17, color: C.muted },
  linkBtn: { flexDirection: 'row', alignItems: 'center', gap: 5, height: 36, paddingHorizontal: 12, borderRadius: 18, borderWidth: 1 },
  linkText: { fontFamily: F.bodyBold, fontSize: 14 },
  mineWrap: { alignItems: 'flex-end' },
  theirsWrap: { alignItems: 'flex-start' },
  msgRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 8, maxWidth: '88%' },
  sender: { fontFamily: F.bodyBold, fontSize: 12, color: C.muted, marginLeft: 42, marginBottom: 2 },
  bubble: { borderRadius: 20, paddingHorizontal: 14, paddingVertical: 9, flexShrink: 1 },
  mine: { backgroundColor: C.accent },
  theirs: { backgroundColor: C.surface, borderWidth: 1, borderColor: C.line },
  meta: { fontFamily: F.body, fontSize: 11, lineHeight: 14, color: C.muted, marginTop: 3, marginHorizontal: 6 },
  seshCard: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 10, borderRadius: 18, borderWidth: 1.5, backgroundColor: C.surface, minWidth: 230, flexShrink: 1,
    shadowRadius: 12, shadowOffset: { width: 0, height: 0 } },
  seshIcon: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center' },
  compose: { flexDirection: 'row', alignItems: 'flex-end', gap: 10, paddingHorizontal: 14, paddingTop: 8, maxWidth: 440, width: '100%', alignSelf: 'center' },
  input: { minHeight: 48, maxHeight: 120, borderRadius: 16, borderWidth: 1, borderColor: C.line, backgroundColor: C.surface, paddingHorizontal: 14, paddingTop: 12, color: C.fg, fontFamily: F.body, fontSize: 16 },
  send: { width: 46, height: 46, borderRadius: 23, backgroundColor: C.accent, borderWidth: 1, borderColor: C.line, alignItems: 'center', justifyContent: 'center' },
  shade: { flex: 1, backgroundColor: 'rgba(0, 0, 0, 0.55)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: C.surface, borderTopLeftRadius: 26, borderTopRightRadius: 26, borderWidth: 1, borderColor: C.line, padding: 20, gap: 10, maxWidth: 440, width: '100%', alignSelf: 'center' },
  sheetTitle: { fontFamily: F.display, fontSize: 20, color: C.fg, marginBottom: 4 }
}));
