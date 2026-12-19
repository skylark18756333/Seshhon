// Messages between friends that Cruzy can't read and doesn't keep (migration 0038_friend_messages).
// Each phone makes its own pair of keys (tweetnacl, "box"): the lock (public key) goes to the database so friends
// can lock a message for you, and the unlock (secret key) stays in this phone's secure storage and never leaves it.
// A message is locked here, sits in the database as scrambled text until your friend's phone collects it, then it
// is deleted there. The history you see is kept on this phone only (AsyncStorage). Lose the phone, lose the chat.
import { statusTint, useDockSpace } from './Tabs';
import { LinearGradient } from 'expo-linear-gradient';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { joinTyping, SHOW_FOR_MS, type TypingLink } from './typing';
import { MyTypingRow, TypingRow } from './TypingLights';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import nacl from 'tweetnacl';
import { decodeBase64, decodeUTF8, encodeBase64, encodeUTF8 } from 'tweetnacl-util';
import { REPORT_REASONS, getMessages, reportUser, type Friend, type Message, type Sesh } from './api';
import { openSeshChat } from './plans';
import Icon from './Icon';
import CruzyIcon, { isCruzyIcon } from './CruzyIcon';
import { Button, Face, Toast, TopBar, setWaiting, usePullRefresh } from './Parts';
import { ReactBar, ReactChips } from './Reactions';
import { useBubble } from './levels';
import KeyboardSafe from './KeyboardSafe';
import { openFriend } from './FriendProfile';
import { setNickname, useNicknames } from './nicknames';
import Notifications, { Group, seshInvites, useHiddenSeshes, useNews, type NewChat } from './Notifications';
import { onAlertsWanted } from './push';
import { CrewChatView, CrewRows, useCrewChats, useCrewLinks } from './CrewChat';
import { rpc, type ApiError } from './session';
import type { Frendzy } from './useFrendzy';
import { C, COLOURS, F, LABELS, fade, first, fmtTime, fmtWhen, inkOn, themed, tintGradient } from './theme';
import { hangoutOf, useSeshDetails } from './SeshDetails';

nacl.setPRNG((x, n) => { x.set(Crypto.getRandomBytes(n)); });

// state: a message of mine still on its way ('sending') or that didn't go ('failed'). Only kept on screen, never saved.
type Msg = { id: string; me: boolean; text: string; at: string; myReact?: string; theirReact?: string; state?: 'sending' | 'failed' };
// A reaction travels as a locked message of its own: a hidden marker, the message id and the emoji, then words an
// older app shows instead ("Reacted ❤️"). Nothing about it is stored anywhere but the two phones.
const REACT = '\u2063R:';
function reactText(id: string, emoji: string): string { return REACT + id + ':' + emoji + '\u2063 ' + (emoji ? 'Reacted ' + emoji : 'Took a reaction off'); }
// Also reads one that lost its hidden marker, or that an older app saved as a plain message, so the raw
// "R:<id>:🔥 Reacted 🔥" text never shows (Sarah, 2026-11-04).
const REACT_RE = /^\u2063?R:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}):([^\u2063\s]*)/i;
function readReact(text: string): { id: string; emoji: string } | null {
  const m = REACT_RE.exec(text);
  return m ? { id: m[1], emoji: m[2] } : null;
}
// Turn reactions saved as plain messages into reactions on the message they belong to, and drop the bubbles.
function tidyReactions(h: History): History {
  let next = h;
  for (const friend of Object.keys(h.chats)) {
    const list = h.chats[friend];
    if (!list.some((x) => readReact(x.text))) continue;
    next = { ...next, chats: { ...next.chats, [friend]: list.filter((x) => !readReact(x.text)) } };
    for (const x of list) {
      const re = readReact(x.text);
      if (re) next = setReact(next, friend, re.id, x.me ? 'myReact' : 'theirReact', re.emoji);
    }
  }
  return next;
}
function setReact(h: History, friend: string, id: string, field: 'myReact' | 'theirReact', emoji: string): History {
  const list = h.chats[friend];
  if (!list || !list.some((x) => x.id === id)) return h;
  return { ...h, chats: { ...h.chats, [friend]: list.map((x) => (x.id === id ? { ...x, [field]: emoji || undefined } : x)) } };
}
type History = { chats: Record<string, Msg[]>; seen: Record<string, string> };
const MAX_KEPT = 300;

/* ---------- keys ---------- */
let published = '';
async function myKeys(uid: string): Promise<nacl.BoxKeyPair> {
  const name = 'dm-secret-' + uid;
  let stored = await SecureStore.getItemAsync(name);
  if (!stored) {
    stored = encodeBase64(nacl.box.keyPair().secretKey);
    await SecureStore.setItemAsync(name, stored);
  }
  return nacl.box.keyPair.fromSecretKey(decodeBase64(stored));
}
// Make sure friends can find my lock.
export async function ensureKey(uid: string): Promise<nacl.BoxKeyPair> {
  const kp = await myKeys(uid);
  const pub = encodeBase64(kp.publicKey);
  if (published !== uid + pub) { await rpc('set_message_key', { p_key: pub }); published = uid + pub; }
  return kp;
}

/* ---------- history kept on this phone ---------- */
async function loadHistory(uid: string): Promise<History> {
  try {
    const raw = await AsyncStorage.getItem('dm-history-' + uid);
    if (raw) { const h = JSON.parse(raw); return tidyReactions({ chats: h.chats || {}, seen: h.seen || {} }); }
  } catch (_) { /* start empty */ }
  return { chats: {}, seen: {} };
}
function saveHistory(uid: string, h: History): void {
  const chats: Record<string, Msg[]> = {};
  for (const k of Object.keys(h.chats)) chats[k] = h.chats[k].filter((m) => !m.state);
  AsyncStorage.setItem('dm-history-' + uid, JSON.stringify({ chats, seen: h.seen })).catch(() => {});
}
function add(h: History, friend: string, m: Msg): History {
  const list = h.chats[friend] || [];
  if (list.some((x) => x.id === m.id)) return h;
  const next = list.concat(m).sort((a, b) => a.at.localeCompare(b.at)).slice(-MAX_KEPT);
  return { ...h, chats: { ...h.chats, [friend]: next } };
}

/* ---------- send and collect ---------- */
// Friends' locks, kept while the app is open so a message is one trip to the server, not three.
const lockOf: Record<string, string> = {};
async function lockAndSend(uid: string, to: string, text: string): Promise<Msg> {
  const kp = await ensureKey(uid);
  const theirs: string | null = lockOf[to] || await rpc('friend_message_key', { p_friend: to });
  if (theirs) lockOf[to] = theirs;
  if (!theirs) throw Object.assign(new Error("They haven't opened Messages yet, so there's no lock for them. Ask them to open it once."), { shown: true });
  const nonce = nacl.randomBytes(nacl.box.nonceLength);
  const box = nacl.box(decodeUTF8(text), nonce, decodeBase64(theirs), kp.secretKey);
  let id: string;
  try {
    id = await rpc('send_friend_message', { p_to: to, p_sender_key: encodeBase64(kp.publicKey), p_body: encodeBase64(nonce) + '.' + encodeBase64(box) });
  } catch (e) { delete lockOf[to]; throw e; }   // their lock may have changed (new phone): fetch it fresh next time
  return { id, me: true, text, at: new Date().toISOString() };
}
type Row = { id: string; from: string; key: string; body: string; at: string };
// Fetch what is waiting, unlock it, keep it here, then tell the database it can delete its copies.
async function collect(uid: string, h: History): Promise<History> {
  const kp = await ensureKey(uid);
  const rows: Row[] = await rpc('my_friend_messages');
  setWaiting(0);   // this screen collects them, so the header's count clears
  if (!rows.length) return h;
  let next = h;
  for (const r of rows) {
    let text = "Couldn't open this message.";
    try {
      const [n, b] = r.body.split('.');
      const opened = nacl.box.open(decodeBase64(b), decodeBase64(n), decodeBase64(r.key), kp.secretKey);
      if (opened) text = encodeUTF8(opened);
    } catch (_) { /* leave the note */ }
    const re = readReact(text);
    next = re ? setReact(next, r.from, re.id, 'theirReact', re.emoji) : add(next, r.from, { id: r.id, me: false, text, at: r.at });
  }
  saveHistory(uid, next);
  await rpc('got_friend_messages', { p_ids: rows.map((r) => r.id) });
  return next;
}

// Opening Messages straight on one friend's chat (the Message button on a friend's profile, or a face on Friends).
// The newest message in each chat, newest chat first, for the Crew chats widget on Home. Read from this phone only.
export async function recentChats(uid: string): Promise<{ friend: string; text: string; at: string; me: boolean; unread: boolean }[]> {
  const h = await loadHistory(uid);
  return Object.keys(h.chats).map((friend) => {
    const l = h.chats[friend] || [];
    const m = l[l.length - 1];
    return m ? { friend, text: m.text, at: m.at, me: m.me, unread: !m.me && (!h.seen[friend] || h.seen[friend] < m.at) } : null;
  }).filter((x): x is { friend: string; text: string; at: string; me: boolean; unread: boolean } => !!x).sort((a, b) => (a.at < b.at ? 1 : -1));
}
let pendingChat: string | null = null;
export function chatWith(id: string | null) { pendingChat = id; }
// Send one message to a friend from another screen (an event suggested from Events): locked the same way, and kept in
// this phone's history so it shows in that chat.
export async function sendToFriend(uid: string, to: string, text: string): Promise<void> {
  const m = await lockAndSend(uid, to, text);
  saveHistory(uid, add(await loadHistory(uid), to, m));
}
// New messages and reactions from a collect, laid over what's on screen now (which may hold a message still sending).
function mergeIn(cur: History, got: History): History {
  const chats = { ...cur.chats };
  for (const k of Object.keys(got.chats)) {
    const now = cur.chats[k] || [];
    const has: Record<string, Msg> = {};
    for (const m of got.chats[k]) if (!m.state) has[m.id] = m;
    const ids = new Set(now.map((m) => m.id));
    const kept = now.map((m) => (has[m.id] && has[m.id].theirReact !== m.theirReact ? { ...m, theirReact: has[m.id].theirReact } : m));
    chats[k] = kept.concat(Object.values(has).filter((m) => !ids.has(m.id))).sort((a, b) => a.at.localeCompare(b.at)).slice(-MAX_KEPT);
  }
  return { ...cur, chats };
}
// "Today", "Yesterday" or "Sat 28 Nov", for the line between days in a chat.
function dayLine(iso: string): string {
  const d = new Date(iso), t = new Date();
  const days = Math.round((new Date(t.getFullYear(), t.getMonth(), t.getDate()).getTime() - new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()) / 86400000);
  return days === 0 ? 'Today' : days === 1 ? 'Yesterday' : fmtWhen(iso).split(',')[0];
}
// Red is never shown: a friend who is red, or hides from you, comes back as 'off'.
function statusLine(c: string): string { return c === 'on' ? 'Green, up for it' : c === 'thinking' ? 'Amber, maybe later' : 'Not out right now'; }
const RUN_GAP_MS = 5 * 60000;   // bubbles closer than 5 minutes from the same person sit together, with one time under them
const TONIGHT_MS = 12 * 3600000;
function reactCounts(m: Msg): Record<string, number> {
  const out: Record<string, number> = {};
  for (const e of [m.myReact, m.theirReact]) if (e) out[e] = (out[e] || 0) + 1;
  return out;
}   // chats with a message in the last 12 hours sit under "Tonight"

/* ---------- the screen ---------- */
// One live catch-up's chat in the Chats list: its newest line, time, and a light when it's unread. Tapping opens
// that catch-up's chat on Home.
function SeshChatRow({ s, myId, tint, open }: { s: Sesh; myId: string; tint: string; open: boolean }) {
  const [lastMsg, setLastMsg] = useState<Message | null>(null);
  const [seen, setSeen] = useState('');
  useEffect(() => {
    setLastMsg(null); setSeen('');
    if (open) return;
    let gone = false;
    AsyncStorage.getItem('cruzy-sesh-seen-' + s.id).then((v) => { if (!gone) setSeen(v || ''); }, () => {});
    const read = () => getMessages(s.id).then((l) => { if (!gone) setLastMsg(l.length ? l[l.length - 1] : null); }, () => {});
    read();
    const timer = setInterval(read, 6000);
    return () => { gone = true; clearInterval(timer); };
  }, [s.id, open]);
  const unreadNow = !!lastMsg && lastMsg.sender !== myId && lastMsg.at > seen;
  // The catch-up's own name (or its hangout, "Night out catch-up"); "Your catch-up" only when it has neither.
  const d = useSeshDetails(s.id).details;
  const hang = hangoutOf(d);
  const title = (d && d.name && d.name.trim()) || (hang ? hang[2] + ' catch-up' : s.mine ? 'Your catch-up' : first(s.creator_name) + "'s catch-up");
  const go = () => {
    if (lastMsg) { setSeen(lastMsg.at); AsyncStorage.setItem('cruzy-sesh-seen-' + s.id, lastMsg.at).catch(() => {}); }
    openSeshChat(s.id);
  };
  return (
    <Pressable onPress={go} testID="messages-sesh"
      style={({ pressed }) => [styles.card, unreadNow && { borderColor: fade(tint, 0.55), backgroundColor: fade(tint, C.dark ? 0.08 : 0.06) }, pressed && styles.cardDown]}
      accessibilityRole="button" accessibilityLabel={'Open the catch-up chat' + (unreadNow ? ', new message' : '')}>
      <LinearGradient colors={tintGradient(tint)} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.liveIcon}>
        {hang && isCruzyIcon(hang[0]) ? <CruzyIcon name={hang[0]} size={24} colour="#fff" /> : <Icon name="bolt" size={20} colour="#fff" />}
      </LinearGradient>
      <View style={styles.grow}>
        <View style={styles.titleRow}>
          <Text style={[styles.body, styles.strong, styles.shrink]} numberOfLines={1}>{title}</Text>
          <View style={[styles.livePin, { backgroundColor: fade(tint, C.dark ? 0.18 : 0.14) }]}><View style={[styles.liveDot, { backgroundColor: tint }]} /><Text style={[styles.livePinText, { color: tint }]}>LIVE</Text></View>
          {lastMsg ? <Text style={[styles.muted, styles.tiny, unreadNow && { color: tint }]}>{fmtTime(lastMsg.at)}</Text> : null}
        </View>
        <Text style={[styles.muted, styles.small, unreadNow && styles.unreadText]} numberOfLines={1}>
          {lastMsg ? (lastMsg.sender === myId ? 'You' : first(lastMsg.name)) + ': ' + lastMsg.body : s.members.length + " in. Say where you're heading"}
        </Text>
      </View>
      {unreadNow ? (
        <View style={styles.light} accessibilityElementsHidden>
          <View style={[styles.lightHalo, { backgroundColor: fade(tint, C.dark ? 0.32 : 0.22) }]} />
          <View style={[styles.lightCore, { backgroundColor: tint }]} />
        </View>
      ) : null}
    </Pressable>
  );
}

export default function Messages({ f, onBack, onSesh, onOpenWeb }: { f: Frendzy; onBack: () => void; onSesh: () => void; onOpenWeb: (tab: string) => void }) {
  const dock = useDockSpace();
  const bubble = useBubble();   // your own bubble colour (level 5, levels.ts)
  const me = f.state && f.state.me;
  const friends = (f.state && f.state.friends) || [];
  const uid = me ? me.id : '';
  const [hist, setHist] = useState<History>({ chats: {}, seen: {} });
  const [open, setOpen] = useState<string | null>(() => { const p = pendingChat; pendingChat = null; return p; });
  const [text, setText] = useState('');
  const live = useRef({ hist, uid });
  live.current = { hist, uid };

  // Typing lights in an open chat: the Cruzy bubble shows while your friend types (Realtime broadcast on a channel
  // for the two of you, nothing stored; see typing.ts). They go when the message arrives or they stop.
  const typingLink = useRef<TypingLink | null>(null);
  const tickNow = useRef<() => Promise<void>>(async () => {});
  const [theyTypeUntil, setTheyTypeUntil] = useState(0);
  useEffect(() => {
    setTheyTypeUntil(0);
    if (!uid || !open) return;
    const pair = [uid, open].sort().join('-');
    const l = joinTyping('dm-' + pair, uid, {
      onTyping: (id) => { if (id === open) setTheyTypeUntil(Date.now() + SHOW_FOR_MS); },
      onStopped: (id) => { if (id === open) setTheyTypeUntil(0); },
      // They just sent something: fetch it now, so it lands the moment it's sent.
      onMessage: (id) => { if (id === open) { setTheyTypeUntil(0); tickNow.current(); } }
    });
    typingLink.current = l;
    return () => { l.stopped(); l.close(); if (typingLink.current === l) typingLink.current = null; };
  }, [uid, open]);
  // The lights go off on their own a few seconds after the last note. One timer for that, instead of redrawing the
  // whole chat every second.
  useEffect(() => {
    if (!theyTypeUntil) return;
    const t = setTimeout(() => setTheyTypeUntil((u) => (u <= Date.now() ? 0 : u)), Math.max(0, theyTypeUntil - Date.now()) + 50);
    return () => clearTimeout(t);
  }, [theyTypeUntil]);
  const theyType = theyTypeUntil > Date.now();
  const onText = (v: string) => {
    setText(v);
    if (typingLink.current) { if (v.trim()) typingLink.current.typing(); else typingLink.current.stopped(); }
  };
  const scroll = useRef<ScrollView>(null);

  // Load the history kept on this phone, then check for new messages every few seconds while this screen is open.
  useEffect(() => {
    if (!uid) return;
    let gone = false;
    const tick = async () => {
      try {
        const base = live.current.hist;
        const next = await collect(uid, base);
        if (!gone && next !== base) setHist((cur) => (cur === base ? next : mergeIn(cur, next)));
      } catch (_) { /* offline or not set up yet: try again next time */ }
    };
    tickNow.current = tick;
    loadHistory(uid).then((h) => { if (gone) return; setHist(h); live.current.hist = h; tick(); });
    const timer = setInterval(tick, 4000);
    return () => { gone = true; clearInterval(timer); };
  }, [uid]);

  // Pull down on the chat list or Notifications: check for new messages and everything else straight away.
  const pull = usePullRefresh(useCallback(() => Promise.all([f.refresh(), tickNow.current()]), [f]));

  const last = (id: string): Msg | undefined => { const l = hist.chats[id]; return l && l[l.length - 1]; };
  const unread = (id: string): boolean => { const m = last(id); return !!m && !m.me && m.at > (hist.seen[id] || ''); };
  const openChat = (id: string) => {
    setOpen(id);
    const m = last(id);
    if (m) setHist((h) => { const n = { ...h, seen: { ...h.seen, [id]: m.at } }; saveHistory(uid, n); return n; });
  };
  useEffect(() => { if (open) setTimeout(() => scroll.current?.scrollToEnd({ animated: false }), 50); }, [open, hist.chats[open || '']?.length]);

  // Sending shows your bubble straight away; it goes quietly once the server has it, or says "Not sent, tap to try
  // again". Then a ping on your chat's live channel makes your friend's phone fetch it at once.
  const deliver = useCallback((to: string, local: Msg) => {
    lockAndSend(uid, to, local.text).then((m) => {
      setHist((h) => {
        const list = (h.chats[to] || []).filter((x) => x.id !== local.id);
        const n = add({ ...h, chats: { ...h.chats, [to]: list } }, to, { ...m, at: local.at });
        saveHistory(uid, n); return n;
      });
      if (typingLink.current) typingLink.current.sent();
    }, (e: ApiError) => {
      setHist((h) => ({ ...h, chats: { ...h.chats, [to]: (h.chats[to] || []).map((x) => (x.id === local.id ? { ...x, state: 'failed' as const } : x)) } }));
      if (!e.signedOut && !e.network && e.message) f.say(e.message);
    });
  }, [uid, f]);
  const send = useCallback(() => {
    const body = text.trim().slice(0, 1000);
    if (!open || !body) return;
    if (typingLink.current) typingLink.current.stopped();
    setText('');
    const local: Msg = { id: 'local-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7), me: true, text: body, at: new Date().toISOString(), state: 'sending' };
    setHist((h) => add(h, open, local));
    deliver(open, local);
  }, [text, open, deliver]);
  // Double tap a message for a quick heart (again takes it off).
  const lastTap = useRef({ id: '', at: 0 });
  const tapped = (m: Msg) => {
    const t = Date.now();
    if (lastTap.current.id === m.id && t - lastTap.current.at < 320) { lastTap.current = { id: '', at: 0 }; react(m, '\u2764\ufe0f'); }
    else { lastTap.current = { id: m.id, at: t }; if (reacting) setReacting(null); }
  };
  const retry = (m: Msg) => {
    if (!open || m.state !== 'failed') return;
    const again = { ...m, state: 'sending' as const };
    setHist((h) => ({ ...h, chats: { ...h.chats, [open]: (h.chats[open] || []).map((x) => (x.id === m.id ? again : x)) } }));
    deliver(open, again);
  };

  // Emoji reactions: hold a message to pick one; the same one again takes it off.
  const [reacting, setReacting] = useState<string | null>(null);
  // The switch at the top of Chats: your messages, or everything waiting on you (Notifications.tsx).
  const [side, setSide] = useState<'messages' | 'alerts'>('messages');
  const [hiddenSeshes, hideSesh] = useHiddenSeshes();
  // Cruzy news, checked when Chats opens and each time you switch sides. A tapped news notification opens this side.
  const [news, closeNews] = useNews(side);
  useEffect(() => onAlertsWanted(() => { setOpen(null); setSide('alerts'); }), []);
  const react = (m: Msg, e: string) => {
    if (!open) return;
    setReacting(null);
    if (m.state) return;   // not on their phone yet
    const emoji = m.myReact === e ? '' : e;
    const before = m.myReact || '';
    const friendId = open;
    // Shows at once; goes back if it couldn't be sent.
    setHist((h) => { const n = setReact(h, friendId, m.id, 'myReact', emoji); saveHistory(uid, n); return n; });
    lockAndSend(uid, friendId, reactText(m.id, emoji)).then(() => {
      if (typingLink.current) typingLink.current.sent();
    }, (x: ApiError) => {
      setHist((h) => { const n = setReact(h, friendId, m.id, 'myReact', before); saveHistory(uid, n); return n; });
      if (!x.signedOut) f.say(x.network ? 'No signal, that reaction didn\'t go.' : (x.message || "Couldn't send that."));
    });
  };

  // The options under a friend's photo in their chat. Catch-up request sends straight away: into your catch-up if you're in
  // one, otherwise a new sesh just for the two of you (that needs you on green, like everywhere else).
  const [opts, setOpts] = useState<{ id: string; hidden: boolean | null; block?: boolean; nick?: string; report?: boolean } | null>(null);
  const nicks = useNicknames();
  const nm = (fr: Friend) => nicks.given[fr.id] || fr.name;   // what you call them, only between you two
  // Reporting from a chat: the server can't read friend chats, so the phone attaches their last 10 messages here.
  const report = (id: string, reason: string) => {
    const theirs = (hist.chats[id] || []).filter((m) => !m.me && !m.text.startsWith(REACT)).slice(-10);
    const details = theirs.length ? 'Their last messages in the chat:\n' + theirs.map((m) => m.at.slice(0, 16).replace('T', ' ') + ' UTC: ' + m.text.slice(0, 180)).join('\n') : 'Reported from chat (no messages from them).';
    setOpts(null);
    reportUser(id, reason, details).then(() => f.say('Reported. Thanks for telling us. You can block them too.'), (e: ApiError) => f.say(e.message));
  };
  const openOptions = (id: string) => {
    setOpts({ id, hidden: null });
    rpc('my_status_hides').then((l: any) => setOpts((o) => (o && o.id === id ? { ...o, hidden: Array.isArray(l) && l.includes(id) } : o)), () => {});
  };
  const seshRequest = (id: string, name: string) => {
    const mine = ((f.state && f.state.seshes) || []).filter((x) => x.mine && !x.planned)[0];
    setOpts(null);
    if (mine) f.act('invite_to_sesh', { p_sesh: mine.id, p_friends: [id] }, name + "'s invited to your catch-up.");
    else if (!me || me.colour !== 'on') f.say('Slide your switch to green to send a catch-up request.');
    else f.act('start_private_sesh', { p_friends: [id] }, 'Catch-up request sent to ' + name + '.');
  };

  // Every live catch-up you're in has its chat in the list like any other chat (more than one at once since 0098).
  const liveSeshes = ((f.state && f.state.seshes) || []).filter((x) => x.am_member && !(x.planned && x.starts_at && new Date(x.starts_at).getTime() > Date.now()));
  const crewChats = useCrewChats(f, uid);
  const crewLinks = useCrewLinks(uid);   // a catch-up linked to a crew uses the crew chat, so no row of its own
  if (!me) return null;
  if (crewChats.open) return <View style={styles.fill}><CrewChatView f={f} cc={crewChats} onSesh={onSesh} /><Toast text={f.toast} /></View>;
  const friend: Friend | undefined = open ? friends.find((x) => x.id === open) : undefined;
  const ordered = friends.slice().sort((a, b) => (last(b.id)?.at || '').localeCompare(last(a.id)?.at || '') || a.name.localeCompare(b.name));
  const since = new Date(Date.now() - TONIGHT_MS).toISOString();
  const tonight = ordered.filter((fr) => { const m = last(fr.id); return !!m && m.at >= since; });
  const earlier = ordered.filter((fr) => { const m = last(fr.id); return !!m && m.at < since; });
  const quiet = ordered.filter((fr) => !last(fr.id));
  // Red friends are never shown as red: only green and amber friends get a chat head.
  const heads = friends.filter((fr) => fr.colour === 'on').concat(friends.filter((fr) => fr.colour === 'thinking'));
  const seshes = (f.state && f.state.seshes) || [];
  const newChats: NewChat[] = ordered.filter((fr) => unread(fr.id)).map((fr) => { const m = last(fr.id)!; return { id: fr.id, name: fr.name, text: m.text, at: m.at }; });
  const alerts = ((f.state && f.state.requests_in) || []).length + seshInvites(f, hiddenSeshes).length + newChats.length + news.length;
  // Chats and Notifications take your status colour, like the dock (Sarah, 2026-12-14: "fit the theme more").
  const tint = statusTint(me.colour);
  // Your own bubbles and the send button wear your status colour, unless you picked a bubble colour (level reward).
  const myBubble = bubble || { bg: tint, ink: inkOn(tint) };
  const row = (fr: Friend) => {
    const m = last(fr.id), un = unread(fr.id);
    return (
      <Pressable key={fr.id} style={({ pressed }) => [styles.card, un && { borderColor: fade(tint, 0.55), backgroundColor: fade(tint, C.dark ? 0.08 : 0.06) }, pressed && styles.cardDown]}
        onPress={() => openChat(fr.id)} accessibilityRole="button" accessibilityLabel={'Message ' + fr.name + (un ? ', new message' : '')}>
        <View>
          <Face id={fr.id} name={fr.name} photos={f.photos} size={46} font={16} />
          {fr.colour !== 'off' ? <View style={[styles.onDot, { backgroundColor: COLOURS[fr.colour] }]} /> : null}
        </View>
        <View style={styles.grow}>
          <View style={styles.titleRow}>
            <Text style={[styles.body, styles.strong, styles.shrink]} numberOfLines={1}>{nm(fr)}</Text>
            {m ? <Text style={[styles.muted, styles.tiny, un && { color: tint }]}>{fmtTime(m.at)}</Text> : null}
          </View>
          <Text style={[styles.muted, styles.small, un && styles.unreadText]} numberOfLines={1}>{m ? (m.me ? 'You: ' : '') + m.text : 'Say hi'}</Text>
        </View>
        {un ? (
          <View style={styles.light} accessibilityElementsHidden>
            <View style={[styles.lightHalo, { backgroundColor: fade(tint, C.dark ? 0.32 : 0.22) }]} />
            <View style={[styles.lightCore, { backgroundColor: tint }]} />
          </View>
        ) : null}
      </Pressable>
    );
  };

  return (
    <View style={styles.fill}>
      {/* The logo, Friends and profile, the same on every tab (a single chat keeps just its back bar). */}
      {!friend ? <TopBar f={f} onOpenWeb={onOpenWeb} /> : null}
      <View style={styles.top}>
        <Pressable onPress={() => (open ? setOpen(null) : onBack())} accessibilityRole="button" accessibilityLabel="Back" style={styles.backBtn}>
          <Icon name="back" size={22} colour={C.fg} />
        </Pressable>
        {friend ? (
          <>
            {/* Their name opens their profile; their photo, on the right, opens Sesh request, Hide my status and Block (Sarah, 2026-11-29). */}
            <Pressable style={[styles.grow, styles.who]} onPress={() => openFriend(friend.id)} accessibilityRole="button"
              accessibilityLabel={friend.name + ', ' + statusLine(friend.colour) + '. Open profile'} testID="dm-profile">
              <Text style={styles.whoName} numberOfLines={1} accessibilityRole="header">{nm(friend)}</Text>
              <Text style={[styles.whoLine, friend.colour !== 'off' && { color: COLOURS[friend.colour] }]} numberOfLines={1}>{(nicks.given[friend.id] ? friend.name + ' · ' : '') + statusLine(friend.colour)}</Text>
            </Pressable>
            <Pressable onPress={() => openOptions(friend.id)} accessibilityRole="button" accessibilityLabel={'Options for ' + friend.name} testID="dm-options" hitSlop={6}>
              <Face id={friend.id} name={friend.name} photos={f.photos} size={44} font={16} />
              {friend.colour !== 'off' ? <View style={[styles.onDot, { backgroundColor: COLOURS[friend.colour] }]} /> : null}
            </Pressable>
          </>
        ) : <Text style={[styles.h1, styles.grow]} numberOfLines={1} accessibilityRole="header">Messages</Text>}
      </View>
      {!friend ? (
        <View style={styles.switch} accessibilityRole="tablist">
          {(['messages', 'alerts'] as const).map((k) => (
            <Pressable key={k} style={styles.switchBtn} onPress={() => setSide(k)}
              accessibilityRole="tab" accessibilityState={{ selected: side === k }} testID={'chats-' + k}>
              <Text style={[styles.switchText, side === k && styles.switchTextOn]}>{k === 'messages' ? 'Messages' : 'Notifications'}</Text>
              {k === 'alerts' && alerts ? <View style={styles.count}><Text style={styles.countText}>{alerts > 9 ? '9+' : alerts}</Text></View> : null}
              {/* the open side gets a glowing bar in your status colour */}
              <View style={[styles.switchBar, side === k && { backgroundColor: tint }]} />
            </Pressable>
          ))}
        </View>
      ) : null}
      <KeyboardSafe style={styles.fill}>
        {friend ? (
          <>
            <ScrollView ref={scroll} style={styles.fill} contentContainerStyle={[styles.view, styles.bottomUp, styles.threadPad]} keyboardShouldPersistTaps="handled"
              onScrollBeginDrag={() => setReacting(null)} onContentSizeChange={() => scroll.current?.scrollToEnd({ animated: false })}>
              <Text style={[styles.muted, styles.small]}>Locked: only you and {first(friend.name)} can read these. Cruzy never keeps them, they live on your phones.</Text>
              {(hist.chats[friend.id] || []).map((m, i, list) => {
                const prev = list[i - 1], next = list[i + 1];
                const newDay = !prev || dayLine(prev.at) !== dayLine(m.at);
                const runEnd = !next || next.me !== m.me || new Date(next.at).getTime() - new Date(m.at).getTime() > RUN_GAP_MS || dayLine(next.at) !== dayLine(m.at);
                const runStart = newDay || !prev || prev.me !== m.me || new Date(m.at).getTime() - new Date(prev.at).getTime() > RUN_GAP_MS;
                return (
                  <View key={m.id} style={[m.me ? styles.mineWrap : styles.theirsWrap, !runStart && styles.inRun]}>
                    {newDay ? <Text style={styles.dayLine}>{dayLine(m.at)}</Text> : null}
                    {reacting === m.id ? <ReactBar mine={m.myReact} right={m.me} onPick={(e) => react(m, e)} onClose={() => setReacting(null)} /> : null}
                    <Pressable style={[styles.bubble, m.me ? styles.mine : styles.theirs, !runEnd && (m.me ? styles.mineJoin : styles.theirsJoin), m.state === 'sending' && styles.sending, m.state === 'failed' && styles.failed, m.me ? { backgroundColor: myBubble.bg } : null]}
                      onPress={() => (m.state === 'failed' ? retry(m) : tapped(m))}
                      onLongPress={() => !m.state && setReacting(reacting === m.id ? null : m.id)}
                      delayLongPress={250} accessibilityHint={m.state === 'failed' ? 'Not sent. Tap to try again' : 'Double tap for a heart, hold to react'} accessibilityActions={[{ name: 'longpress', label: 'React' }]}
                      onAccessibilityAction={() => setReacting(m.id)} testID={'dm-msg-' + m.id}>
                      <Text style={[styles.body, m.me && styles.mineText, m.me ? { color: myBubble.ink } : null]}>{m.text}</Text>
                    </Pressable>
                    <ReactChips counts={reactCounts(m)} mine={m.myReact} right={m.me} onPick={(e) => react(m, e)} />
                    {m.state === 'failed' ? (
                      <Text style={[styles.meta, styles.failedText]} testID="dm-failed">Not sent. Tap it to try again</Text>
                    ) : runEnd || m.state ? (
                      <Text style={styles.meta}>{m.state === 'sending' ? 'Sending...' : fmtTime(m.at)}</Text>
                    ) : null}
                  </View>
                );
              })}
              {!(hist.chats[friend.id] || []).length ? <Text style={styles.muted}>No messages yet. Say hi.</Text> : null}
              {/* The same typing bubble as the catch-up chat's. */}
              {theyType ? <TypingRow line={first(friend.name) + ' is typing...'} testID="dm-typing" /> : null}
              {text.trim() ? <MyTypingRow testID="dm-my-typing" /> : null}
            </ScrollView>
            <View style={[styles.compose, { paddingBottom: 10 + dock }]}>
              <TextInput
                style={[styles.input, styles.grow]}
                value={text}
                onChangeText={onText}
                placeholder="Message"
                placeholderTextColor={C.muted}
                maxLength={1000}
                multiline
                onFocus={() => setTimeout(() => scroll.current?.scrollToEnd({ animated: true }), 300)}
                accessibilityLabel="Message"
              />
              {/* A round send button with the paper plane, the same as the sesh chat's. */}
              <Pressable style={[styles.send, { backgroundColor: myBubble.bg }, !text.trim() && styles.sendOff]} onPress={send} disabled={!text.trim()}
                accessibilityRole="button" accessibilityLabel="Send" accessibilityState={{ disabled: !text.trim() }} testID="dm-send">
                {/* Drawn inside a fixed box so the plane always shows, even while the text box grows beside it. */}
                <View style={styles.sendIcon} pointerEvents="none"><Icon name="send" size={22} colour={myBubble.ink} weight={2.4} /></View>
              </Pressable>
            </View>
          </>
        ) : side === 'alerts' ? (
          <ScrollView style={styles.fill} contentContainerStyle={styles.view} refreshControl={pull}>
            <Notifications f={f} chats={newChats} hidden={hiddenSeshes} hide={hideSesh} onChat={openChat} onSesh={onSesh} news={news} closeNews={closeNews} />
          </ScrollView>
        ) : (
          <ScrollView style={styles.fill} contentContainerStyle={styles.view} refreshControl={pull}>
            {/* Chat heads: friends who are green (or amber and letting you see), one tap to chat. */}
            {heads.length ? <Group label="Out now" /> : null}
            {heads.length ? (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.heads}>
                {heads.map((fr) => (
                  <Pressable key={fr.id} style={styles.head} onPress={() => openChat(fr.id)} accessibilityRole="button" accessibilityLabel={'Message ' + fr.name + ', ' + LABELS[fr.colour]}>
                    <View style={[styles.headRing, { borderColor: COLOURS[fr.colour], shadowColor: COLOURS[fr.colour], backgroundColor: fade(COLOURS[fr.colour], C.dark ? 0.14 : 0.1) }]}>
                      <Face id={fr.id} name={fr.name} photos={f.photos} size={52} font={18} />
                    </View>
                    <Text style={styles.headName} numberOfLines={1}>{nicks.given[fr.id] || first(fr.name)}</Text>
                  </Pressable>
                ))}
              </ScrollView>
            ) : null}

            {liveSeshes.filter((x) => !crewLinks[x.id]).length || tonight.length ? <Group label="Tonight" /> : null}
            {liveSeshes.filter((x) => !crewLinks[x.id]).map((x) => <SeshChatRow key={x.id} s={x} myId={me.id} tint={tint} open={!!open} />)}
            {tonight.map(row)}
            <CrewRows f={f} cc={crewChats} tint={tint} />
            {earlier.length ? <Group label="Earlier" /> : null}
            {earlier.map(row)}
            {quiet.length ? <Group label="Start a chat" /> : null}
            {quiet.map(row)}
            {!friends.length ? <Text style={styles.muted}>Add friends to message them.</Text> : null}
            <View style={styles.lockLine}>
              <Icon name="lock" size={12} colour={C.muted} />
              <Text style={[styles.muted, styles.tiny]}>Cruzy is encrypted.</Text>
            </View>
          </ScrollView>
        )}
      </KeyboardSafe>
      {/* A see-through Modal so the sheet always sits above the chat bubbles, the message bar and the dock. */}
      <Modal visible={!!(opts && friend && opts.id === friend.id)} transparent animationType="fade" onRequestClose={() => setOpts(null)} statusBarTranslucent>
      {opts && friend && opts.id === friend.id ? (
        <Pressable style={styles.shade} onPress={() => setOpts(null)} accessibilityLabel="Close">
          <Pressable style={[styles.sheet, { paddingBottom: 36 }]} onPress={() => {}} testID="dm-options-sheet">
            {opts.nick !== undefined ? (
              <>
                <Text style={styles.sheetTitle}>Nickname for {first(friend.name)}</Text>
                <Text style={[styles.muted, styles.small]}>Only you two see it. Everyone else still sees {first(friend.name)}.</Text>
                <TextInput style={styles.input} value={opts.nick} onChangeText={(v) => setOpts({ ...opts, nick: v })} placeholder={first(friend.name)} placeholderTextColor={C.muted}
                  maxLength={24} autoFocus accessibilityLabel="Nickname" testID="dm-nick-input" />
                <Button label="Save" onPress={() => {
                  const id = friend.id, v = (opts.nick || '').trim();
                  setOpts(null);
                  setNickname(id, v).then(() => f.say(v ? 'Saved. Only you two see it.' : 'Nickname taken off.'),
                    (e: ApiError) => f.say(e.missing ? 'Nicknames need a database update (0056_nicknames).' : e.message));
                }} testID="dm-nick-save" />
                {nicks.given[friend.id] ? <Button ghost label="Take it off" onPress={() => { const id = friend.id; setOpts(null); setNickname(id, '').then(() => f.say('Nickname taken off.'), (e: ApiError) => f.say(e.message)); }} /> : null}
              </>
            ) : opts.report ? (
              <>
                <Text style={styles.sheetTitle}>Report {first(friend.name)}?</Text>
                <Text style={[styles.muted, styles.small]}>Your phone sends their last 10 messages with the report so we can check. Only the Cruzy team sees it, and we look within 24 hours. If you're in danger, call 000.</Text>
                {REPORT_REASONS.map((r) => <Button key={r} ghost label={r} onPress={() => report(friend.id, r)} />)}
                <Button ghost label="Cancel" onPress={() => setOpts({ ...opts, report: false })} />
              </>
            ) : opts.block ? (
              <>
                <Text style={styles.sheetTitle}>Block {first(friend.name)}?</Text>
                <Text style={[styles.muted, styles.small]}>They won't see you or be able to add you again.</Text>
                <Button label="Block" colour={C.off} ink onPress={() => { const id = friend.id; setOpts(null); f.act('block_user', { p_user: id }, 'Blocked.').then((x) => { if (x) setOpen(null); }); }} testID="dm-block-yes" />
                <Button ghost label="Cancel" onPress={() => setOpts({ ...opts, block: false })} />
              </>
            ) : (
              <>
                <Text style={styles.sheetTitle}>{nm(friend)}</Text>
                {nicks.got[friend.id] ? <Text style={[styles.muted, styles.small]}>{first(friend.name)} calls you <Text style={styles.strong}>{nicks.got[friend.id]}</Text></Text> : null}
                <Button ghost label="View profile" icon="you" onPress={() => { const id = friend.id; setOpts(null); openFriend(id); }} testID="dm-profile" />
                <Button label="Catch-up request" icon="bolt" onPress={() => seshRequest(friend.id, first(friend.name))} testID="dm-sesh" />
                {opts.hidden !== null ? (
                  <Button ghost label={opts.hidden ? 'Show my status to ' + first(friend.name) : 'Hide my status from ' + first(friend.name)} testID="dm-hide" onPress={() => {
                    const id = friend.id, h = opts.hidden, n = first(friend.name);
                    setOpts(null);
                    f.act('set_status_hidden', { p_friend: id, p_hidden: !h }, h ? n + ' can see your status again.' : n + ' now always sees you as red.');
                  }} />
                ) : null}
                <Button ghost label={nicks.given[friend.id] ? 'Change nickname' : 'Give a nickname'} onPress={() => setOpts({ ...opts, nick: nicks.given[friend.id] || '' })} testID="dm-nick" />
                <Button ghost label="Report" onPress={() => setOpts({ ...opts, report: true })} testID="dm-report" />
                <Button ghost label="Block" onPress={() => setOpts({ ...opts, block: true })} testID="dm-block" />
              </>
            )}
          </Pressable>
        </Pressable>
      ) : null}
      </Modal>
      <Toast text={f.toast} />
    </View>
  );
}

const styles = themed(() => StyleSheet.create({
  fill: { flex: 1 },
  top: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, paddingTop: 12, paddingBottom: 6, maxWidth: 440, width: '100%', alignSelf: 'center' },
  backBtn: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  view: { paddingHorizontal: 18, paddingTop: 14, paddingBottom: 124, gap: 10, maxWidth: 440, width: '100%', alignSelf: 'center' },
  grow: { flex: 1, minWidth: 0 },
  h1: { fontFamily: F.display, fontSize: 24, lineHeight: 28, letterSpacing: -0.5, color: C.fg },
  body: { fontFamily: F.body, fontSize: 16, color: C.fg },
  strong: { fontFamily: F.bodyBold },
  muted: { fontFamily: F.body, fontSize: 16, lineHeight: 22, color: C.muted },
  small: { fontSize: 14, lineHeight: 20 },
  item: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: C.surface, borderRadius: 18, borderWidth: 1, borderColor: C.line, padding: 12 },
  dot: { width: 10, height: 10, borderRadius: 5, backgroundColor: C.accent },
  tiny: { fontSize: 12, lineHeight: 16 },
  shrink: { flexShrink: 1 },
  heads: { gap: 14, paddingVertical: 6, paddingRight: 8 },
  head: { alignItems: 'center', gap: 6, width: 66 },
  headRing: { borderWidth: 2.5, borderRadius: 32, padding: 3, shadowOpacity: C.dark ? 0.8 : 0, shadowRadius: 10, shadowOffset: { width: 0, height: 0 } },
  headName: { fontFamily: F.bodyBold, fontSize: 13, color: C.fg, maxWidth: 66 },
  card: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 10, borderRadius: 18, borderWidth: 1, borderColor: C.line, backgroundColor: C.surface, overflow: 'hidden' },
  cardDown: { opacity: 0.75 },
  light: { width: 18, height: 18, alignItems: 'center', justifyContent: 'center' },
  lightHalo: { position: 'absolute', width: 18, height: 18, borderRadius: 9 },
  lightCore: { width: 10, height: 10, borderRadius: 5 },
  liveIcon: { width: 46, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center' },
  onHero: { color: '#fff' },
  onHeroSoft: { opacity: 0.9, fontFamily: F.body },
  liveDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: '#fff' },
  titleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  unreadText: { color: C.fg, fontFamily: F.bodyBold },
  onDot: { position: 'absolute', right: 0, bottom: 0, width: 14, height: 14, borderRadius: 7, borderWidth: 2.5, borderColor: C.bg },
  livePin: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: 'rgba(0, 0, 0, 0.3)', paddingHorizontal: 7, paddingVertical: 2, borderRadius: 8 },
  livePinText: { fontFamily: F.bodyBold, fontSize: 10, letterSpacing: 1, color: '#fff' },
  lockLine: { flexDirection: 'row', alignItems: 'center', gap: 6, justifyContent: 'center', marginTop: 10 },
  bottomUp: { flexGrow: 1, justifyContent: 'flex-end' },
  threadPad: { paddingBottom: 24 },   // newest messages sit at the bottom, by the typing box
  mineWrap: { alignItems: 'flex-end' },
  theirsWrap: { alignItems: 'flex-start' },
  bubble: { maxWidth: '82%', borderRadius: 20, paddingHorizontal: 14, paddingVertical: 9 },
  mineJoin: { borderBottomRightRadius: 6 },
  theirsJoin: { borderBottomLeftRadius: 6 },
  inRun: { marginTop: -9 },   // bubbles in a run sit close together
  sending: { opacity: 0.7 },
  failed: { opacity: 0.55 },
  meta: { fontFamily: F.body, fontSize: 11, lineHeight: 14, color: C.muted, marginTop: 3, marginHorizontal: 6 },
  failedText: { color: C.off, fontFamily: F.bodyBold },
  who: { justifyContent: 'center', minHeight: 48 },
  shade: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0, 0, 0, 0.55)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: C.surface, borderTopLeftRadius: 26, borderTopRightRadius: 26, borderWidth: 1, borderColor: C.line, padding: 20, gap: 10, maxWidth: 440, width: '100%', alignSelf: 'center' },
  sheetTitle: { fontFamily: F.display, fontSize: 20, color: C.fg, marginBottom: 4 },
  whoName: { fontFamily: F.bodyBold, fontSize: 18, lineHeight: 22, color: C.fg },
  whoLine: { fontFamily: F.body, fontSize: 13, lineHeight: 17, color: C.muted },
  dayLine: { alignSelf: 'center', fontFamily: F.bodyBold, fontSize: 11, letterSpacing: 1, textTransform: 'uppercase', color: C.muted, marginVertical: 6 },
  mine: { alignSelf: 'flex-end', backgroundColor: C.accent },
  mineText: { color: C.accentInk },
  theirs: { alignSelf: 'flex-start', backgroundColor: C.surface, borderWidth: 1, borderColor: C.line },
  compose: { flexDirection: 'row', alignItems: 'flex-end', gap: 10, paddingHorizontal: 14, paddingTop: 8, paddingBottom: 10, maxWidth: 440, width: '100%', alignSelf: 'center' },
  input: { minHeight: 48, maxHeight: 120, borderRadius: 16, borderWidth: 1, borderColor: C.line, backgroundColor: C.surface, paddingHorizontal: 14, paddingTop: 12, color: C.fg, fontFamily: F.body, fontSize: 16 },
  send: { width: 46, height: 46, minWidth: 46, flexShrink: 0, borderRadius: 23, backgroundColor: C.accent, borderWidth: 1, borderColor: C.line, alignItems: 'center', justifyContent: 'center' },
  sendOff: { opacity: 0.6 },
  sendIcon: { width: 22, height: 22 },
  switch: { flexDirection: 'row', gap: 22, paddingHorizontal: 22, borderBottomWidth: 1, borderBottomColor: C.line, maxWidth: 440, width: '100%', alignSelf: 'center' },
  switchBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 42 },
  switchBar: { position: 'absolute', left: 0, right: 0, bottom: -1, height: 3, borderRadius: 2, backgroundColor: 'transparent' },
  switchText: { fontFamily: F.bodyBold, fontSize: 15, color: C.muted },
  switchTextOn: { color: C.fg },
  count: { minWidth: 20, height: 20, borderRadius: 10, paddingHorizontal: 5, backgroundColor: C.off, alignItems: 'center', justifyContent: 'center' },
  countText: { fontFamily: F.bodyBold, fontSize: 11, color: '#fff' }
}));
