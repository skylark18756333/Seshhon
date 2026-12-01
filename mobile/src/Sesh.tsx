// The native Sesh tab: tonight's sesh, joining and starting one (open or private), planning one for later, the
// pres address, voting on where to go and locking it in, the Sesh Map (pub crawl), the chat, and ending or
// leaving. It shows the same things in the same words as sesh() and the pieces it uses in docs/app.js
// (pickerHtml, planHtml, plannedHtml, presHtml, votePicks, crawlHtml, chatHtml), and taps call the same
// database functions as the ACT list there.
// The two small street maps of the web Sesh tab (the route to the locked-in venue, and the crawl's map) are
// not drawn here: "See venue" opens the web venue page, which has the map, and the crawl is drawn as a
// live map of its stops in order (CrawlMap.tsx), where more stops can be added. A Cruzy crawl is picked when you start
// or plan a sesh (CrawlBuilder), and its stops are the same Sesh Map stops.
import { useDockSpace } from './Tabs';
import Announcement from './Announcement';
import { GreenRow, HomeBottom, HomeTop } from './Home';
import { Balloons, BirthdayCards, OccasionRow, type PlanFor } from './Birthday';
import { occasionOf, occasionTitle } from './occasions';
import { useHomeTapAgain, useOnShow, useShownRef } from './Shown';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AppState, Keyboard, Linking, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View,
  type NativeScrollEvent, type NativeSyntheticEvent
} from 'react-native';
import { addCrawlStops, getMessages, reportMessage, seshCrawl, sendMessage, type CrawlStop, type Friend, type Member, type Message, type Sesh as SeshT } from './api';
import { CHAT_POLL_MS, PLAN_AHEAD_DAYS, RADIUS_KM } from './config';
import { joinTyping, SHOW_FOR_MS, type TypingLink } from './typing';
import TypingLights from './TypingLights';
import CalendarView from './CalendarView';
import { openFriend } from './FriendProfile';
import { useBack } from './back';
import { CrawlBuilder } from './Crawl';
import CrawlMap from './CrawlMap';
import Planner, { PlansList, VenueFinder } from './Planner';
import { PeopleRow, Widgets } from './HomeWidgets';
import { newDraft, usePlannerOpen, type Draft, type EditOf } from './plans';
import Icon from './Icon';
import { syncReminders } from './reminders';
import MeetMiddle from './MeetMiddle';
import { Tip } from './Tip';
import SpotPicker from './SpotPicker';
import { ReactBar, ReactChips } from './Reactions';
import GettingThere from './GettingThere';
import HomeSafe from './HomeSafe';
import KeyboardSafe from './KeyboardSafe';
import { ChatTile, CoverBehind, EndPill, RoomTiles, SeshSettings, SeshStrip, TimeLeft, VotesMap, hangoutOf, seshColours, useSeshDetails, type Details, type SeshLook } from './SeshDetails';
import { LinearGradient } from 'expo-linear-gradient';
import { Avatar, Button, FloatHead, Face, Toast, TopBar, usePullRefresh } from './Parts';
import { rpc, type ApiError } from './session';
import type { Frendzy } from './useFrendzy';
import { C, COLOURS, F, LABELS, STOPS, fade, first, fmtLeft, fmtTime, fmtWhen, themed } from './theme';
import { awayText, distanceAway, fmtKm, hoursLine, km, leaderOf, useVenues, votePicks, type Venues } from './venues';

const CRAWL_MAX = 12;
const DAY = 86400000;

type Picked = Record<string, true>;
type Picker = { mode: 'start' | 'invite'; picked: Picked };
// occasion: a key from occasions.ts (0057), name: the sesh name it suggests ("Jess's birthday").
export type Plan = { at: number; pick: boolean; picked: Picked; crawl?: boolean; occasion?: string | null; name?: string | null };
type Crawl = { sesh: string | null; stops: CrawlStop[]; key: string; off: boolean };
// The part of the sesh open under its card.
type Panel = 'chat' | 'where' | 'crawl' | 'more';
type LobbyTile = { key: string; emoji: string; title: string; note: string; colours: [string, string]; onPress: () => void };

// Planned seshes (migration 0025) start later. Until then they only show under "Planned", never as tonight's.
function isPlanned(s: SeshT | null | undefined): boolean {
  return !!(s && s.planned && s.starts_at && new Date(s.starts_at).getTime() > Date.now());
}
function lower(when: string): string { return when.replace(/^(Today|Tomorrow)/, (w) => w.toLowerCase()); }

export default function Sesh({ f, onOpenWeb, onVenue }: { f: Frendzy; onOpenWeb: (tab: string) => void; onVenue: (id: string) => void }) {
  const me = f.state && f.state.me;
  const seshes = (f.state && f.state.seshes) || [];
  useEffect(() => { syncReminders(seshes); }, [seshes]);   // plan reminders on this phone (reminders.ts)
  const friends = (f.state && f.state.friends) || [];
  const v = useVenues();

  const [seshId, setSeshId] = useState<string | null>(null);
  const [picker, setPicker] = useState<Picker | null>(null);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [calendar, setCalendar] = useState(false);   // the in-app calendar of planned seshes
  const [presEdit, setPresEdit] = useState<string | null>(null);
  const [presAddress, setPresAddress] = useState('');
  const [presMin, setPresMin] = useState<number | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [crawl, setCrawl] = useState<Crawl>({ sesh: null, stops: [], key: '', off: false });
  // Building a Cruzy crawl: target is the planned sesh it's for, or null to start one now with the stops.
  const [make, setMake] = useState<{ target: string | null } | null>(null);
  const [panel, setPanel] = useState<Panel | null>(null);
  // A live sesh shows as a card on Home; tapping it opens the sesh itself (chat, vote, crawl, more).
  const [inside, setInside] = useState(false);
  const [lastMsg, setLastMsg] = useState<{ sesh: string; ms: Message[] } | null>(null);
  // Who's typing in the sesh chat right now (first names), for the line on the sesh card.
  const [typers, setTypers] = useState<{ sesh: string; names: string[] } | null>(null);
  const [making, setMaking] = useState(false);
  // Go now: picking where to go before the sesh starts.
  const [going, setGoing] = useState(false);
  // The planner (Planner.tsx): a draft being edited, "Your plans", and whether a stop is being dragged (no scrolling then).
  const [draft, setDraft] = useState<Draft | null>(null);
  const [plans, setPlans] = useState(false);
  const [planDrag, setPlanDrag] = useState(false);
  usePlannerOpen((o) => { if ('draft' in o) { setDraft(o.draft); setPlans(false); } else if ('calendar' in o) { setDraft(null); setPlans(false); setCalendar(true); } else { setDraft(null); setPlans(false); setCalendar(true); } setSeshId(null); setInside(false); });
  const scroll = useRef<ScrollView>(null);
  const shownRef = useShownRef();

  // The sesh this tab shows: one opened from the Planned list, or else the one you're in tonight.
  const live = seshes.filter((s) => s.am_member && !isPlanned(s))[0] || null;
  const mine = (seshId && seshes.filter((s) => s.am_member && s.id === seshId)[0]) || live;
  const mineId = mine ? mine.id : null;
  const sd = useSeshDetails(mineId);   // its name, emoji, colour, cover photo and invite-only (0044)
  // A new or ended sesh starts back on Home, except one you just started with "Start a sesh now": that opens
  // on its settings, then inviting friends, then picking the spot (Sarah, 2026-11-04).
  // Setting up a sesh you just started, in Sarah's order: 1 its settings, 2 invite friends, 3 pick a place.
  const openVote = useRef(false);
  const [setup, setSetup] = useState<null | 'settings' | 'invite'>(null);
  useEffect(() => {
    if (openVote.current && mineId) { openVote.current = false; setInside(true); setPanel('more'); setSetup('settings'); return; }
    setInside(false); setSetup(null);
  }, [mineId]);
  useHomeTapAgain(() => { setInside(false); setPanel(null); setSeshId(null); scroll.current?.scrollTo({ y: 0, animated: false }); });
  const top = () => scroll.current?.scrollTo({ y: 0, animated: false });

  /* ---------- the Sesh Map's stops, read with every refresh as the web app does ---------- */
  useEffect(() => {
    if (!mineId || crawl.off) {
      if (crawl.key) setCrawl((c) => ({ ...c, sesh: null, stops: [], key: '' }));
      return;
    }
    let gone = false;
    const load = () => seshCrawl(mineId).then((list) => {
      if (gone) return;
      const key = mineId + JSON.stringify(list);
      setCrawl((c) => (c.key === key ? c : { sesh: mineId, stops: list, key, off: false }));
    }, (e: ApiError) => { if (!gone && e.missing) setCrawl({ sesh: null, stops: [], key: '', off: true }); });
    load();
    // Read again after every refresh of the database (every five seconds), as the web app does, while Home is on show.
    const stop = f.everyRead(() => { if (shownRef.current) load(); });
    return () => { gone = true; stop(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mineId, crawl.off, f.everyRead]);
  const stops = mine && crawl.sesh === mine.id ? crawl.stops : [];
  const crawlRun = (fn: string, venue: string, extra: Record<string, unknown>, okMsg?: string) => {
    if (!mine) return;
    const id = mine.id;
    f.act(fn, { p_sesh: id, p_venue: venue, ...extra }, okMsg).then((list) => {
      if (Array.isArray(list)) setCrawl({ sesh: id, stops: list, key: id + JSON.stringify(list), off: false });
    });
  };

  useBack(!!make, () => { setMake(null); top(); });
  useBack(!!draft, () => { setDraft(null); top(); });
  useBack(!draft && plans, () => { setPlans(false); top(); });

  if (!me) return null;
  if (draft) {
    return (
      <Frame f={f} onOpenWeb={onOpenWeb} scroll={scroll} noScroll={planDrag}>
        <Planner key={draft.id} f={f} v={v} draft={draft} onDragging={setPlanDrag}
          onClose={() => { setDraft(null); setPlanDrag(false); top(); }}
          onSent={(id) => { setDraft(null); setPlans(false); setCalendar(false); setPlanDrag(false); setSeshId(id); setPanel(null); setInside(false); top(); }} />
      </Frame>
    );
  }
  if (plans) {
    return (
      <Frame f={f} onOpenWeb={onOpenWeb} scroll={scroll}>
        <PlansList f={f} v={v} seshes={seshes} onBack={() => { setPlans(false); top(); }}
          onNew={() => { setDraft(newDraft()); top(); }} onEdit={(d) => { setDraft(d); top(); }}
          onOpen={(id) => { setPlans(false); setSeshId(id); setPanel(null); top(); }} />
      </Frame>
    );
  }
  if (make) {
    const target = make.target;
    return (
      <Frame f={f} onOpenWeb={onOpenWeb} scroll={scroll}>
        <CrawlBuilder
          v={v}
          eyebrow={target ? 'Cruzy crawl, planned' : 'Cruzy crawl'}
          goLabel={target ? 'Save the trail' : 'Start the crawl'}
          busy={making}
          onCancel={() => { setMake(null); top(); }}
          onGo={(ids) => {
            if (making) return;
            setMaking(true);
            // Start the sesh (or use the planned one), then add the stops in order.
            const got: Promise<string | null> = target ? Promise.resolve(target)
              : f.act('start_sesh', {}).then((r: any) => (r && r.id ? r.id : null));
            got.then((id) => {
              if (!id) return;
              return addCrawlStops(id, ids).then((list) => {
                setCrawl({ sesh: id, stops: list, key: id + JSON.stringify(list), off: false });
                f.say(target ? 'Trail saved. Your crew can see the stops in the sesh.' : "Crawl's on. Friends who are around can join and follow the trail.");
              }, (e: ApiError) => { f.say(e.message); }).then(() => f.refresh()).then(() => { setSeshId(id); setMake(null); top(); });
            }).finally(() => setMaking(false));
          }}
        />
      </Frame>
    );
  }
  if (going && !mine) {
    const green = me.colour === 'on';
    return (
      <Frame f={f} onOpenWeb={onOpenWeb} scroll={scroll}>
        <SpotPicker
          v={v}
          meName={me.name}
          green={green}
          busy={making}
          onCancel={() => { setGoing(false); top(); }}
          onGo={(venue) => {
            if (making) return;
            setMaking(true);
            // Green first if needed (you asked to go out), then start the sesh, vote for the spot and lock it in.
            const ready: Promise<unknown> = green ? Promise.resolve(true) : f.act('set_status', { new_colour: 'on' });
            ready.then(() => f.act('start_sesh', {}))
              .then((r: any) => {
                if (!r || !r.id) return;
                const id = r.id as string;
                return f.act('cast_vote', { p_sesh: id, p_venue: venue })
                  .then(() => f.act('lock_sesh', { p_sesh: id }, "Sesh started at " + (v.byId[venue] ? v.byId[venue].name : 'your spot') + '. Friends who are around can join.'))
                  .then(() => { setSeshId(id); setPanel(null); setGoing(false); top(); });
              })
              .finally(() => setMaking(false));
          }}
        />
      </Frame>
    );
  }
  if (picker) {
    return (
      <Frame f={f} onOpenWeb={onOpenWeb} scroll={scroll}>
        <PickerView
          picker={picker}
          friends={friends}
          mine={mine}
          photos={f.photos}
          onPick={(id) => setPicker((p) => (p ? { ...p, picked: toggle(p.picked, id) } : p))}
          onCancel={() => { setPicker(null); if (setup === 'invite') { setSetup(null); setPanel('where'); } top(); }}
          onGo={() => {
            const ids = Object.keys(picker.picked);
            if (!ids.length) return;
            const done = (r: unknown) => { if (r) { setPicker(null); if (setup === 'invite') { setSetup(null); setPanel('where'); } top(); } };
            if (picker.mode === 'invite' && mine) f.act('invite_to_sesh', { p_sesh: mine.id, p_friends: ids }, 'Invited. They can see the sesh now.').then(done);
            else f.act('start_private_sesh', { p_friends: ids }, 'Private sesh started. Only the friends you picked can see it.').then(done);
          }}
        />
      </Frame>
    );
  }
  if (plan) {
    return (
      <Frame f={f} onOpenWeb={onOpenWeb} scroll={scroll}>
        <PlanView
          plan={plan}
          friends={friends}
          photos={f.photos}
          crawlOption
          onChange={setPlan}
          onCancel={() => { setPlan(null); top(); }}
          onMoreDates={() => { setPlan(null); setCalendar(true); top(); }}
          onGo={() => {
            const ids = Object.keys(plan.picked);
            if (plan.pick && !ids.length) return;
            f.act('plan_sesh', { p_at: new Date(plan.at).toISOString(), p_friends: plan.pick ? ids : null },
              plan.pick ? 'Planned. Only the friends you picked can see it.' : "Planned. Your friends can see it and say they're in.").then((r) => {
              if (!r) return;
              const occ = occasionOf(plan.occasion);
              if (occ) rpc('set_sesh_occasion', { p_sesh: r.id, p_occasion: occ.key, p_name: plan.name || occasionTitle(occ), p_emoji: occ.emoji }).catch(() => {});
              setPlan(null); setSeshId(r.id); setPanel(null);
              if (plan.crawl && !crawl.off) setMake({ target: r.id });
              top();
            });
          }}
        />
      </Frame>
    );
  }

  // Starts at the next half hour, at least an hour from now; on a later day picked from the calendar, 7 pm that day.
  const startPlan = (day?: Date) => {
    const t = new Date(Date.now() + 3600000);
    t.setMinutes(t.getMinutes() < 30 ? 30 : 60, 0, 0);
    if (day) {
      const evening = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 19, 0, 0, 0);
      if (evening.getTime() > t.getTime()) t.setTime(evening.getTime());
    }
    setDraft(newDraft({ at: t.getTime() }));
    top();
  };
  // From a birthday card on Home: the date, the occasion and the name are filled in.
  const planFor = (p: PlanFor) => { setDraft(newDraft({ at: p.at, occasion: p.occasion, name: p.name || '' })); top(); };
  const bdays = <BirthdayCards myId={me.id} myName={me.name} friends={friends} onPlan={planFor} />;
  const openCalendar = () => { setCalendar(true); top(); };
  const planned = (
    <PlannedList
      seshes={seshes}
      skipId={mine ? mine.id : null}
      canPlan   // planning works on any colour (migration 0033); starting a sesh now needs green
      v={v}
      onOpen={(id) => { setSeshId(id); setPanel(null); top(); }}
      onJoin={(id) => f.act('join_sesh', { p_sesh: id }, "You're in. It goes live at the planned time.")}
      onPlan={() => startPlan()}
      onCalendar={openCalendar}
    />
  );

  if (calendar) {
    return (
      <Frame f={f} onOpenWeb={onOpenWeb} scroll={scroll}>
        <CalendarView
          seshes={seshes.filter((s) => isPlanned(s))}
          v={v}
          onBack={() => { setCalendar(false); top(); }}
          onOpen={(id) => { setCalendar(false); setSeshId(id); setPanel(null); top(); }}
          onJoin={(id) => f.act('join_sesh', { p_sesh: id }, "You're in. It goes live at the planned time.")}
          onPlanDay={(d) => { setCalendar(false); startPlan(d); }}
          onFree={() => onOpenWeb('crews')}
          friends={(f.state && f.state.friends) || []}
        />
      </Frame>
    );
  }

  /* ---------- not in a sesh: the party lobby. Join a friend's sesh, or start or plan your own from the tiles ---------- */
  if (!mine) {
    const others = me.colour === 'off' ? [] : seshes.filter((s) => !s.am_member && !isPlanned(s));
    const green = me.colour === 'on';
    // Starting now needs green. Tapping a "now" tile while amber or red turns you green first, as "Go green and
    // start it now" does for a planned sesh: you asked to go out, so nobody is switched without tapping.
    const goGreen = (then: () => void) => {
      if (green) { then(); return; }
      f.act('set_status', { new_colour: 'on' }, "You're green.").then((r) => { then(); });
    };
    const tiles: LobbyTile[] = [
      { key: 'now', emoji: '⚡', title: 'Start or plan a sesh', note: 'Now or any day. Pick who, where and the vibe, then start it or book it in', colours: ['#FF7A45', '#E0407A'],
        onPress: () => { const t = new Date(Date.now() + 15 * 60000); t.setMinutes(Math.ceil(t.getMinutes() / 15) * 15, 0, 0); setDraft(newDraft({ at: t.getTime() })); top(); } },
      ...(crawl.off ? [] : [{ key: 'crawl', emoji: '📍', title: 'Cruzy crawl', note: 'A few spots a short walk apart', colours: ['#21C6A4', '#2A7FD4'] as [string, string],
        onPress: () => { const t = new Date(Date.now() + 20 * 60000); t.setMinutes(Math.ceil(t.getMinutes() / 15) * 15, 0, 0); setDraft(newDraft({ at: t.getTime(), name: "Tonight's crawl" })); top(); } }]),
      { key: 'plans', emoji: '🗓', title: 'Your plans', note: 'Your social calendar', colours: ['#E0407A', '#8A3FC0'], onPress: () => { setCalendar(true); top(); } },
      { key: 'events', emoji: '🎶', title: "What's on", note: 'Gigs and events near you', colours: ['#F5A623', '#D4572A'], onPress: () => onOpenWeb('events') },
      { key: 'crews', emoji: '🤝', title: 'Crew catch-up', note: 'See when your crews are free', colours: ['#7AA52F', '#2E8F6A'], onPress: () => onOpenWeb('crews') }
    ];
    return (
      <Frame f={f} onOpenWeb={onOpenWeb} scroll={scroll} home>
        {others.length ? (
          <View style={styles.stack}>
            <Text style={styles.h2}>Join a sesh</Text>
            {others.map((s) => (
              <View key={s.id} style={[styles.card, styles.joinCard]}>
                <View style={styles.row}>
                  <View style={styles.faceStack}>
                    {s.members.slice(0, 3).map((m, i) => (
                      <View key={m.id} style={[styles.stackFace, { borderColor: C.bg }, i ? { marginLeft: -12 } : null]}><Face id={m.id} name={m.name} photos={f.photos} size={34} font={12} /></View>
                    ))}
                  </View>
                  <View style={styles.grow}>
                    <Text style={styles.title} numberOfLines={1}>{first(s.creator_name)}'s sesh</Text>
                    {s.private ? <IconLine icon="lock" colour={C.accent} text="Private, you're invited" /> : null}
                    <Text style={[styles.muted, styles.small]} numberOfLines={1}>
                      {s.members.length} in{s.locked_venue && v.byId[s.locked_venue] ? ', at ' + v.byId[s.locked_venue].name : ', picking a spot'}
                    </Text>
                  </View>
                  <Tip id="join-sesh" onPress={() => f.act('join_sesh', { p_sesh: s.id }, "You're in.")}>{(press) => <Button small label="Join" onPress={press} />}</Tip>
                </View>
              </View>
            ))}
          </View>
        ) : null}
        {bdays}
        <PeopleRow f={f} />
        <Lobby
          f={f}
          tiles={tiles}
          note={me.colour === 'off' ? "You're red, so tonight's seshes are hidden. You can still plan one for later." : null}
          onSeat={() => goGreen(() => { setPicker({ mode: 'start', picked: {} }); top(); })}
        />
        <GreenRow f={f} />
        <Widgets f={f} seshes={seshes} onOpenWeb={onOpenWeb} />
        {planned}
      </Frame>
    );
  }

  /* ---------- in a sesh: one card holds it, and the part you pick opens under it ---------- */
  const later = isPlanned(mine);
  const startMs = later && mine.starts_at ? new Date(mine.starts_at).getTime() : 0;
  const creator = first(mine.creator_name);
  const asked = (mine.invited || []).length;
  const isCrawl = stops.length > 1;
  const picking = !mine.locked_venue && !(mine.planned && mine.starts_at && new Date(mine.starts_at).getTime() > Date.now());
  const recent = lastMsg && lastMsg.sesh === mine.id ? lastMsg.ms : [];
  const latest = recent.length ? recent[recent.length - 1] : null;
  // A live sesh: Home shows its card; tapping it opens the sesh's room (the card, a big Chat tile showing the newest
  // messages, and Vote / Crawl / Settings tiles); a tile opens that part full screen under a slim bar.
  const home = !later && !inside;
  // A planned sesh opens straight into the same room as a live one (Sarah, 2026-12-01): chat first, the plan, vote and
  // settings as tiles, and a banner with when it starts, Start now and Edit.
  const room = (later || inside) && !panel;
  const full = (later || inside) && !!panel;
  const showPanel = full;
  const cur: Panel = panel && (panel !== 'crawl' || !crawl.off) ? panel : 'chat';
  const typingNow = typers && typers.sesh === mine.id ? typers.names : [];
  const go = (p: Panel) => { setPanel(p); setInside(true); top(); };
  const enter = () => { setPanel(null); setInside(true); top(); };
  const endIt = () => {
    setSeshId(null); setPanel(null); setInside(false);
    if (mine.mine) f.act('end_sesh', { p_sesh: mine.id }, 'Sesh ended.'); else f.act('leave_sesh', { p_sesh: mine.id });
  };
  const venueNow = mine.locked_venue && v.byId[mine.locked_venue] ? v.byId[mine.locked_venue] : null;
  const d = sd.details;
  const hang = hangoutOf(d);
  const seshTitle = (d && d.emoji ? d.emoji + ' ' : hang ? hang[1] + ' ' : '') + ((d && d.name) || (venueNow ? venueNow.name : isCrawl ? "Tonight's crawl" : hang ? hang[2] + ' sesh' : "Tonight's sesh"));
  const parts: [Panel, string][] = [['chat', 'Chat'], ...(later && !crawl.off ? [['crawl', 'The plan'] as [Panel, string]] : []), ['where', venueNow ? 'Where' : 'Vote'], ...(crawl.off || later ? [] : [['crawl', 'Crawl'] as [Panel, string]]), ['more', 'Settings']];
  const startNow = () => {
    // Starting a sesh now needs green, so tapping this switches you to green first.
    const start = () => f.act('start_planned_sesh', { p_sesh: mine.id }, "Sesh started. It's live now.");
    (me.colour === 'on' ? start() : f.act('set_status', { new_colour: 'on' }, "You're green.").then(start))
      .then((r) => { if (r) { setPanel(null); setInside(true); top(); } });
  };
  // Opens the planner on this sesh to change it: time (before it starts), name, the place or stops (order and times), who's asked.
  const editPlan = () => {
    const st = stops.map((c) => ({ venue: c.venue_id, at: c.at ? new Date(c.at).getTime() : null }));
    const inv = mine.invited || [];
    const at = mine.starts_at ? new Date(mine.starts_at).getTime() : Date.now();
    const ed: EditOf = { sesh: mine.id, at, name: (d && d.name) || '', venue: mine.locked_venue || null, stops: st, invited: inv, private: !!((d && d.private) || mine.private), emoji: d ? d.emoji : null, colour: d ? d.colour : null, occasion: d ? d.occasion || null : null, hangout: d ? d.hangout || null : null, about: d ? d.about || null : null };
    const shown = !st.length && mine.locked_venue ? [{ venue: mine.locked_venue, at: null }] : st;
    setDraft(newDraft({ id: 'e' + mine.id, name: ed.name, at, who: inv.length ? { kind: 'pick', ids: inv } : { kind: 'all' }, stops: shown, place: shown.length ? 'set' : 'vote', occasion: ed.occasion, emoji: ed.emoji, colour: ed.colour, hangout: ed.hangout, about: ed.about || '', edit: ed }));
    setPanel(null); setInside(false); top();
  };
  const tally = leaderOf(mine);
  const leadVen = tally.best && v.byId[tally.best] ? v.byId[tally.best] : null;

  return (
    <Frame f={f} onOpenWeb={onOpenWeb} scroll={scroll} home compact fixed={full && cur === 'chat'}>
      {room ? (
        <Pressable style={styles.linkRow} onPress={() => { setSeshId(null); setPanel(null); setInside(false); top(); }} accessibilityRole="button" accessibilityLabel="Back to Home" testID="sesh-back">
          <Icon name="back" size={16} colour={C.muted} /><Text style={styles.linkText}>Back to Home</Text>
        </Pressable>
      ) : null}

      {!later && me.colour !== 'on' ? (   // a planned sesh has gone live: ask, never switch anyone automatically
        <View style={[styles.card, styles.lead]}>
          <Text style={styles.h2}>Your sesh is on</Text>
          <Text style={[styles.muted, styles.small]}>Go green so your friends can see you're out.</Text>
          <Button label="Go green" colour={C.on} ink onPress={() => f.setColour('on')} />
        </View>
      ) : null}

      {room && later ? (
        <View style={[styles.card, styles.banner]} testID="planned-banner">
          <View style={[styles.row, styles.between]}>
            <View style={styles.grow}>
              <Text style={styles.bannerTag}>🗓 PLANNED</Text>
              <Text style={styles.h2}>Starts {fmtWhen(startMs)}</Text>
            </View>
          </View>
          {d && d.about ? <Text style={styles.about} testID="sesh-about">{d.about}</Text> : null}
          {mine.mine ? (
            <View style={styles.row}>
              <View style={styles.grow}><Button small colour={C.on} ink label={me.colour === 'on' ? 'Start now' : 'Go green, start now'} onPress={startNow} testID="planned-start" /></View>
              <View style={styles.grow}><Button small ghost icon="edit" label="Edit" onPress={editPlan} testID="edit-plan" /></View>
            </View>
          ) : <Text style={[styles.muted, styles.small]}>{creator} planned it. Chat about it below.</Text>}
        </View>
      ) : null}

      {full ? (
        <SeshStrip title={seshTitle} startsAt={mine.starts_at} look={sd} parts={parts} on={cur} onPart={(p) => { setPanel(p); top(); }}
          onBack={() => { setPanel(null); top(); }} />
      ) : <SeshCard
        s={mine}
        later={later}
        startMs={startMs}
        creator={creator}
        isCrawl={isCrawl}
        stops={stops}
        v={v}
        myId={me.id}
        photos={f.photos}
        latest={latest}
        typing={typingNow}
        panel={null}
        crawlOn={!crawl.off}
        onPanel={go}
        onOpen={home ? enter : undefined}
        onStarted={f.refresh}
        room={room}
        look={sd}
        onEnd={endIt}
        onEdit={() => go('more')}
      />}

      {room ? (
        <>
          <ChatTile recent={recent.slice(-2)} myId={me.id} photos={f.photos} colours={seshColours(sd.details)} onOpen={() => go('chat')} />
          <RoomTiles tiles={[
            ...(later && !crawl.off ? [{ key: 'plan', emoji: '🗺', title: 'The plan', colours: ['#21C6A4', '#2A7FD4'] as [string, string],
              note: stops.length > 1 ? stops.length + ' stops' : venueNow ? venueNow.name : 'Who, where, when', onPress: () => go('crawl') }] : []),
            { key: 'where', emoji: venueNow ? '📍' : '🗳️', title: venueNow ? 'Where' : 'Vote', colours: ['#F5A623', '#D4572A'],
              note: venueNow ? venueNow.name : leadVen ? leadVen.name + ' leads' : 'Pick a spot', onPress: () => go('where') },
            ...(crawl.off || later ? [] : [{ key: 'crawl', emoji: '🚶', title: 'Crawl', colours: ['#21C6A4', '#2A7FD4'] as [string, string],
              note: stops.length ? stops.length + ' stop' + (stops.length === 1 ? '' : 's') : 'Add stops', onPress: () => go('crawl') }]),
            { key: 'more', emoji: '⚙️', title: 'Settings', colours: ['#5B8CFF', '#9B5BFF'], note: mine.mine ? 'Name, colour, photo' : 'Pres, leave', onPress: () => go('more') }
          ]} />
          <HomeSafe seshId={mine.id} members={mine.members} myId={me.id} say={f.say} />
        </>
      ) : null}

      {!home ? null : (
        // The lobby's options stay on hand in a sesh: find somewhere, build a crawl, plan the next one.
        <TileRow tiles={[
          { key: 'find', emoji: '🔎', title: 'Find venues', note: 'Map of spots near you', colours: ['#FF7A45', '#E0407A'], onPress: () => onOpenWeb('map') },
          ...(crawl.off ? [] : [{ key: 'crawl', emoji: '📍', title: 'Cruzy crawl', note: isCrawl ? 'See your trail' : 'Add stops a short walk apart', colours: ['#21C6A4', '#2A7FD4'] as [string, string],
            onPress: () => go('crawl') }]),
          { key: 'plan', emoji: '🗓', title: 'Plan for later', note: 'Pick a day on your calendar', colours: ['#5B8CFF', '#9B5BFF'], onPress: openCalendar },
          { key: 'events', emoji: '🎶', title: "What's on", note: 'Gigs and events near you', colours: ['#F5A623', '#D4572A'], onPress: () => onOpenWeb('events') },
          { key: 'crews', emoji: '🤝', title: 'Crew catch-up', note: 'See when your crews are free', colours: ['#7AA52F', '#2E8F6A'], onPress: () => onOpenWeb('crews') }
        ]} />
      )}

      {showPanel && cur === 'where' ? (
        <>
          {picking ? (
            <MeetMiddle
              s={mine}
              v={v}
              myVote={(mine.votes.filter((x) => x.user_id === me.id)[0] || { venue_id: null }).venue_id}
              onVote={(venue) => f.act('cast_vote', { p_sesh: mine.id, p_venue: venue }, 'Your vote is in.')}
            />
          ) : null}
          {mine.locked_venue ? (
            <LockedCard id={mine.locked_venue} v={v} onVenue={onVenue} />
          ) : (
            <VotesMap s={mine} v={v} meName={first(me.name)} onPick={onVenue} />
          )}
          {mine.locked_venue ? null : (
            <VoteSection
              s={mine}
              myId={me.id}
              v={v}
              photos={f.photos}
              onVote={(venue) => {
                const current = (mine.votes.filter((x) => x.user_id === me.id)[0] || { venue_id: null }).venue_id;
                f.act('cast_vote', { p_sesh: mine.id, p_venue: current === venue ? null : venue });
              }}
              onMap={() => onOpenWeb('map')}
              onLock={() => f.act('lock_sesh', { p_sesh: mine.id }, 'Locked in.').then(() => { setPanel('where'); top(); })}
            />
          )}
        </>
      ) : null}

      {showPanel && cur === 'crawl' && !crawl.off ? (
        <CrawlSection f={f} s={mine} stops={stops} v={v} later={later} details={d} onVote={() => setPanel('where')} onCalendar={() => { setSeshId(null); setPanel(null); setCalendar(true); top(); }} onEdit={editPlan} onVenue={onVenue} onRun={crawlRun} />
      ) : null}

      {/* The chat stays mounted while another part is open, so the card can show the newest line. */}
      <View style={showPanel && cur === 'chat' ? (full ? styles.fill : null) : styles.hidden}>
        <Chat f={f} fill={full} seshId={mine.id} myId={me.id} confirm={confirm} setConfirm={setConfirm} onLatest={(ms) => setLastMsg({ sesh: mine.id, ms })}
          onFocusInput={() => setTimeout(() => scroll.current?.scrollToEnd({ animated: true }), 250)}
          names={nameMap(mine.members)} onTyping={(names) => setTypers({ sesh: mine.id, names })} />
      </View>

      {showPanel && cur === 'more' ? (
        later ? (
          <>
          {mine.private ? (
            <View style={styles.card}>
              <View style={[styles.row, styles.between]}>
                <View style={styles.grow}>
                  <IconLine icon="lock" colour={C.fg} text="Private sesh" bold />
                  <Text style={[styles.muted, styles.small]}>
                    {mine.mine ? 'Only you and the ' + asked + ' friend' + (asked === 1 ? '' : 's') + ' you picked can see it.' : 'Only the friends ' + creator + ' picked can see it.'}
                  </Text>
                </View>
                {mine.mine ? <Button small ghost label="Invite" onPress={() => { setPicker({ mode: 'invite', picked: {} }); top(); }} /> : null}
              </View>
            </View>
          ) : null}
          <PresCard
            s={mine}
            editing={presEdit === mine.id}
            address={presAddress}
            minute={presMin}
            onAddress={setPresAddress}
            onMinute={setPresMin}
            onEdit={() => {
              const p = mine.pres, at = p && p.at ? new Date(p.at) : null;
              setPresAddress((p && p.address) || '');
              setPresMin(at ? at.getHours() * 60 + at.getMinutes() : null);
              setPresEdit(mine.id);
            }}
            onCancel={() => setPresEdit(null)}
            onRemove={() => f.act('set_sesh_pres', { p_sesh: mine.id, p_address: '', p_at: null }, 'Pres address removed.').then((r) => { if (r) setPresEdit(null); })}
            onSave={() => {
              if (!presAddress.trim()) { f.say('Type the address first.'); return; }
              let at: string | null = null;
              if (presMin !== null && mine.starts_at) {   // that time on the day of the sesh, or the evening before for a sesh after midnight
                const start = new Date(mine.starts_at), d = new Date(start);
                d.setHours(Math.floor(presMin / 60), presMin % 60, 0, 0);
                if (d > start) d.setDate(d.getDate() - 1);
                at = d.toISOString();
              }
              f.act('set_sesh_pres', { p_sesh: mine.id, p_address: presAddress.trim(), p_at: at }, 'Pres address saved. Only the people in the sesh can see it.')
                .then((r) => { if (r) setPresEdit(null); });
            }}
          />
            {mine.mine ? (
              <>
                <Button label="Cancel the sesh" ghost onPress={() => { setSeshId(null); setPanel(null); f.act('end_sesh', { p_sesh: mine.id }, 'Planned sesh cancelled.'); }} />
              </>
            ) : (
              <Button label="Can't make it" ghost onPress={() => { setSeshId(null); setPanel(null); f.act('leave_sesh', { p_sesh: mine.id }); }} />
            )}
          </>
        ) : (
          <>
          <SeshSettings s={mine} look={sd} say={f.say} onEnd={endIt} onEditPlan={editPlan}>
          {mine.private ? (
            <View style={styles.card}>
              <View style={[styles.row, styles.between]}>
                <View style={styles.grow}>
                  <IconLine icon="lock" colour={C.fg} text="Private sesh" bold />
                  <Text style={[styles.muted, styles.small]}>
                    {mine.mine ? 'Only you and the ' + asked + ' friend' + (asked === 1 ? '' : 's') + ' you picked can see it.' : 'Only the friends ' + creator + ' picked can see it.'}
                  </Text>
                </View>
                {mine.mine ? <Button small ghost label="Invite" onPress={() => { setPicker({ mode: 'invite', picked: {} }); top(); }} /> : null}
              </View>
            </View>
          ) : null}
          <PresCard
            s={mine}
            editing={presEdit === mine.id}
            address={presAddress}
            minute={presMin}
            onAddress={setPresAddress}
            onMinute={setPresMin}
            onEdit={() => {
              const p = mine.pres, at = p && p.at ? new Date(p.at) : null;
              setPresAddress((p && p.address) || '');
              setPresMin(at ? at.getHours() * 60 + at.getMinutes() : null);
              setPresEdit(mine.id);
            }}
            onCancel={() => setPresEdit(null)}
            onRemove={() => f.act('set_sesh_pres', { p_sesh: mine.id, p_address: '', p_at: null }, 'Pres address removed.').then((r) => { if (r) setPresEdit(null); })}
            onSave={() => {
              if (!presAddress.trim()) { f.say('Type the address first.'); return; }
              let at: string | null = null;
              if (presMin !== null && mine.starts_at) {   // that time on the day of the sesh, or the evening before for a sesh after midnight
                const start = new Date(mine.starts_at), d = new Date(start);
                d.setHours(Math.floor(presMin / 60), presMin % 60, 0, 0);
                if (d > start) d.setDate(d.getDate() - 1);
                at = d.toISOString();
              }
              f.act('set_sesh_pres', { p_sesh: mine.id, p_address: presAddress.trim(), p_at: at }, 'Pres address saved. Only the people in the sesh can see it.')
                .then((r) => { if (r) setPresEdit(null); });
            }}
          />
          </SeshSettings>
          {setup === 'settings' && false ? (
            <Button label="Next: invite friends" colour={C.on} ink testID="setup-next" onPress={() => {
              const closed = !!((sd.details && sd.details.private) || mine.private);
              if (closed) { setSetup('invite'); setPicker({ mode: 'invite', picked: {} }); top(); return; }
              // An open sesh: every green and amber friend can already see it and join, so there's no one to pick.
              setSetup(null); setPanel('where'); top();
              f.say('Your green and amber friends can see it and join. Now pick a place.');
            }} />
          ) : null}
          </>
        )
      ) : null}

      {home ? bdays : null}
      {home ? <GreenRow f={f} /> : null}
      {home ? planned : null}
    </Frame>
  );
}

function toggle(picked: Picked, id: string): Picked {
  const next = { ...picked };
  if (next[id]) delete next[id]; else next[id] = true;
  return next;
}

/* ---------- the top of the Sesh tab, and who's in ----------
   Kept as their own pieces so the header can later carry more about the sesh, and each member row can later
   carry more about that person, without touching the rest of the screen. */
/* ---------- the page around every Sesh view: header, glow, scrolling body, toast ---------- */
function Frame({ f, onOpenWeb, scroll, home, compact, fixed, noScroll, children }: { f: Frendzy; onOpenWeb: (tab: string) => void; scroll: React.RefObject<ScrollView | null>; home?: boolean; compact?: boolean; fixed?: boolean; noScroll?: boolean; children: React.ReactNode }) {
  const dock = useDockSpace();
  const [headH, setHeadH] = useState(0);
  const pull = usePullRefresh(f.refresh);   // pull down to read everything again
  return (
    // Android draws under the keyboard (edge to edge), so KeyboardSafe pads exactly the part the keyboard covers.
    // fixed: the full-screen chat. Nothing scrolls but the messages, which sit at the bottom just above the typing box.
    // The logo bar stays put and the page slides under it (seamless, like the Map); the full-screen chat keeps it plain.
    <KeyboardSafe style={styles.fill}>
      {fixed ? <TopBar f={f} onOpenWeb={onOpenWeb} /> : null}
      {fixed ? (
        <View style={[styles.view, styles.fixedView, { paddingBottom: 10 + dock }]}>{children}</View>
      ) : (
        <View style={styles.fill}>
        <ScrollView ref={scroll} style={styles.fill} contentContainerStyle={[styles.view, { paddingTop: 20 + headH }]} keyboardShouldPersistTaps="handled" scrollEnabled={!noScroll} refreshControl={noScroll ? undefined : pull}>
          {home ? <Announcement /> : null}
          {home ? <HomeTop f={f} onOpenWeb={onOpenWeb} compact={compact} /> : null}
          {children}
          {home ? <HomeBottom f={f} onOpenWeb={onOpenWeb} /> : null}
        </ScrollView>
        <FloatHead colour={f.state && f.state.me ? f.state.me.colour : null} onHeight={setHeadH}><TopBar f={f} onOpenWeb={onOpenWeb} /></FloatHead>
        {home ? <Balloons /> : null}
        </View>
      )}
      <Toast text={f.toast} />
    </KeyboardSafe>
  );
}

function IconLine({ icon, colour, text, bold, eyebrow }: { icon: string; colour: string; text: string; bold?: boolean; eyebrow?: boolean }) {
  return (
    <View style={styles.iconLine}>
      <Icon name={icon} size={bold ? 14 : 12} colour={colour} />
      <Text style={eyebrow ? styles.eyebrow : bold ? styles.strongText : [styles.small, { color: colour, fontFamily: F.body }]}>{text}</Text>
    </View>
  );
}

// "starts in 02:13" — counted down every second; when it reaches nothing, everything is read again.
function Countdown({ until, onDone }: { until: number; onDone: () => void }) {
  const [left, setLeft] = useState(until - Date.now());
  useEffect(() => {
    const t = setInterval(() => {
      const l = until - Date.now();
      setLeft(l);
      if (l <= 0) { clearInterval(t); onDone(); }
    }, 1000);
    return () => clearInterval(t);
  }, [until, onDone]);
  return <Text>{fmtLeft(left)}</Text>;
}

/* ---------- picking friends for a private sesh (pickerHtml, pickRows) ---------- */
function PickRows({ list, picked, photos, onPick }: { list: Friend[]; picked: Picked; photos: Record<string, string>; onPick: (id: string) => void }) {
  return (
    <View style={[styles.stack, { gap: 8 }]}>
      {list.map((fr) => {
        const on = !!picked[fr.id];
        return (
          <Pressable
            key={fr.id}
            style={[styles.card, styles.pickRow, on && styles.picked]}
            onPress={() => onPick(fr.id)}
            accessibilityRole="button"
            accessibilityState={{ selected: on }}
            accessibilityLabel={fr.name}
          >
            <Avatar id={fr.id} name={fr.name} photos={photos} ring={COLOURS[fr.colour] || C.off} />
            <View style={styles.grow}>
              <Text style={styles.strongText}>{fr.name}</Text>
              <Text style={[styles.muted, styles.small]}>{LABELS[fr.colour] || 'Red'}</Text>
            </View>
            <View style={[styles.pickBox, on && styles.pickBoxOn]}>{on ? <Icon name="tick" size={18} colour={C.accentInk} /> : null}</View>
          </Pressable>
        );
      })}
    </View>
  );
}

function PickerView({ picker, friends, mine, photos, onPick, onCancel, onGo }: {
  picker: Picker; friends: Friend[]; mine: SeshT | null; photos: Record<string, string>;
  onPick: (id: string) => void; onCancel: () => void; onGo: () => void;
}) {
  const skip: Record<string, boolean> = {};
  if (picker.mode === 'invite' && mine) {
    (mine.invited || []).forEach((id) => { skip[id] = true; });
    mine.members.forEach((m) => { skip[m.id] = true; });
  }
  const list = friends.filter((fr) => !skip[fr.id]);
  const n = Object.keys(picker.picked).length;
  const invite = picker.mode === 'invite';
  return (
    <>
      <View style={styles.head}>
        <View style={styles.iconLine}><Icon name="lock" size={14} colour={C.muted} /><Text style={styles.eyebrow}>Private sesh</Text></View>
        <Text style={styles.h1}>{invite ? 'Invite more friends' : "Who's invited?"}</Text>
        <Text style={styles.muted}>Only the friends you pick can see this sesh and join it. Your other friends won't know it's on.</Text>
      </View>
      {!list.length ? (
        <Text style={styles.muted}>{invite ? 'All your friends are already invited.' : 'Add some friends first, then you can pick who comes.'}</Text>
      ) : (
        <>
          <PickRows list={list} picked={picker.picked} photos={photos} onPick={onPick} />
          <Text style={[styles.muted, styles.small]}>Friends on red see it once they go green or amber.</Text>
        </>
      )}
      <Button
        label={invite ? (n ? 'Invite ' + n : 'Pick friends to invite') : (n ? 'Start private sesh with ' + n : 'Pick at least one friend')}
        disabled={!n}
        onPress={onGo}
      />
      <Button label="Cancel" ghost onPress={onCancel} />
    </>
  );
}

/* ---------- planning a sesh for later (planHtml): in the party-lobby look ---------- */
// The day is a row of cards you swipe along (the next two weeks), the time is a vibe chip (Arvo, Evening, Night,
// Late) fine-tuned by 15 minutes, and who and what are gradient tiles like the lobby's. A ticket at the bottom sums it up.
const PLAN_GRAD: [string, string] = ['#5B8CFF', '#9B5BFF'];
const VIBES: { key: string; emoji: string; label: string; h: number; m: number }[] = [
  { key: 'arvo', emoji: '☀️', label: 'Arvo', h: 15, m: 0 },
  { key: 'evening', emoji: '🌆', label: 'Evening', h: 18, m: 0 },
  { key: 'night', emoji: '🌙', label: 'Night', h: 20, m: 0 },
  { key: 'late', emoji: '✨', label: 'Late', h: 22, m: 0 }
];
const SHORT_DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function PlanView({ plan, friends, photos, crawlOption, onChange, onCancel, onGo, onMoreDates }: {
  plan: Plan; friends: Friend[]; photos: Record<string, string>; crawlOption?: boolean;
  onChange: (p: Plan) => void; onCancel: () => void; onGo: () => void; onMoreDates?: () => void;
}) {
  const n = Object.keys(plan.picked).length;
  const occ = occasionOf(plan.occasion);
  const grad = occ ? occ.colours : PLAN_GRAD;   // an occasion gives the plan its own colours
  const min = Date.now() + 10 * 60000, max = Date.now() + PLAN_AHEAD_DAYS * DAY;
  // Keep it on a quarter hour, between ten minutes from now and a year ahead.
  const setAt = (at: number) => {
    const d = new Date(Math.min(max, Math.max(min, at))); d.setMinutes(Math.round(d.getMinutes() / 15) * 15, 0, 0);
    let t = d.getTime();
    if (t < min) t += 15 * 60000;
    if (t > max) t -= 15 * 60000;
    onChange({ ...plan, at: t });
  };
  const cur = new Date(plan.at);
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const days = Array.from({ length: 15 }, (_, i) => { const d = new Date(today); d.setDate(d.getDate() + i); return d; });
  const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  // A day picked further ahead on the calendar gets its own card at the start of the row, so it's in view.
  const curDay = new Date(cur); curDay.setHours(0, 0, 0, 0);
  const farDay = !days.some((d) => sameDay(d, curDay));
  if (farDay) days.unshift(curDay);
  const pickDay = (d: Date) => { const t = new Date(d); t.setHours(cur.getHours(), cur.getMinutes(), 0, 0); setAt(t.getTime()); };
  const pickVibe = (h: number, m: number) => { const t = new Date(cur); t.setHours(h, m, 0, 0); setAt(t.getTime()); };
  const hour = cur.getHours();
  const vibe = hour >= 21 || hour < 5 ? 'late' : hour >= 19 ? 'night' : hour >= 17 ? 'evening' : 'arvo';
  const vibeOf = VIBES.filter((x) => x.key === vibe)[0];
  const goLabel = plan.pick ? (n ? (plan.crawl ? 'Next: pick the stops' : 'Plan it with ' + n) : 'Pick at least one friend') : (plan.crawl ? 'Next: pick the stops' : 'Plan it');
  return (
    <>
      <View style={styles.planHead}>
        <Pressable onPress={onCancel} accessibilityRole="button" accessibilityLabel="Back" style={styles.planBack}>
          <Icon name="back" size={18} colour={C.fg} />
        </Pressable>
        <View style={styles.grow}>
          <Text style={[styles.eyebrow, { color: grad[0] }]}>{occ ? occ.emoji + ' ' + (plan.name || occasionTitle(occ)) : '🗓 Plan for later'}</Text>
          <Text style={styles.h1}>When's it on?</Text>
        </View>
      </View>
      <Text style={[styles.muted, styles.small]}>Friends can say they're in, vote on where to go and chat before it starts. It goes live at this time.</Text>

      <View style={styles.planSection}>
        <Text style={styles.planLabel}>What's the occasion? (optional)</Text>
        <OccasionRow value={plan.occasion || null} at={plan.at} onChange={(k) => {
          const o = occasionOf(k);   // a new occasion brings its own name; "Jess's birthday" from a Home card stays until you change it
          onChange({ ...plan, occasion: k, name: o ? (o.key === plan.occasion ? plan.name : occasionTitle(o)) : null });
        }} />
      </View>

      <View style={styles.planSection}>
        <Text style={styles.planLabel}>Pick a day</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.dayRow}>
          {days.map((d, i) => {
            const on = sameDay(d, cur);
            const far = farDay && i === 0;
            const k = farDay ? i - 1 : i;   // 0 is today, 1 tomorrow
            const name = far ? MONTH_SHORT[d.getMonth()] : k === 0 ? 'Today' : k === 1 ? 'Tmrw' : SHORT_DAYS[d.getDay()];
            const weekend = d.getDay() === 5 || d.getDay() === 6;
            const body = (
              <>
                <Text style={[styles.dayName, on && styles.onInk]}>{name}</Text>
                <Text style={[styles.dayNum, on && styles.onInk]}>{d.getDate()}</Text>
                {weekend ? <View style={[styles.dayDot, on && { backgroundColor: '#fff' }]} /> : <View style={styles.dayDotSpace} />}
              </>
            );
            return (
              <Pressable key={i} onPress={() => pickDay(d)} accessibilityRole="button" accessibilityState={{ selected: on }}
                accessibilityLabel={far ? LONG_DAY[d.getDay()] + ' ' + d.getDate() + ' ' + MONTH_SHORT[d.getMonth()] : k === 0 ? 'Today' : k === 1 ? 'Tomorrow' : LONG_DAY[d.getDay()] + ' ' + d.getDate()}>
                {on ? <LinearGradient colors={grad} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={[styles.day, styles.dayOn]}>{body}</LinearGradient>
                  : <View style={styles.day}>{body}</View>}
              </Pressable>
            );
          })}
          {onMoreDates ? (
            <Pressable onPress={onMoreDates} accessibilityRole="button" accessibilityLabel="More dates, up to a year ahead" testID="plan-more-dates">
              <View style={styles.day}>
                <Text style={styles.dayName}>More</Text>
                <Icon name="clock" size={20} colour={C.fg} />
                <View style={styles.dayDotSpace} />
              </View>
            </Pressable>
          ) : null}
        </ScrollView>
      </View>

      <View style={styles.planSection}>
        <Text style={styles.planLabel}>What time?</Text>
        <View style={styles.vibeRow}>
          {VIBES.map((x) => {
            const on = x.key === vibe;
            return (
              <Pressable key={x.key} onPress={() => pickVibe(x.h, x.m)} style={[styles.vibe, on && { borderColor: grad[1], backgroundColor: fade(grad[1], 0.16) }]}
                accessibilityRole="button" accessibilityState={{ selected: on }} accessibilityLabel={x.label + ', ' + fmtTime(new Date(2000, 0, 1, x.h, x.m).getTime())}>
                <Text style={styles.vibeEmoji}>{x.emoji}</Text>
                <Text style={[styles.vibeText, on && { color: C.fg }]}>{x.label}</Text>
              </Pressable>
            );
          })}
        </View>
        <View style={styles.timeBar}>
          <Round icon="back" label="15 minutes earlier" onPress={() => setAt(plan.at - 15 * 60000)} />
          <View style={{ alignItems: 'center' }}>
            <Text style={styles.timeBig}>{fmtTime(plan.at)}</Text>
            <Text style={[styles.muted, styles.tiny]}>{vibeOf.emoji} {vibeOf.label}</Text>
          </View>
          <Round icon="back" flip label="15 minutes later" onPress={() => setAt(plan.at + 15 * 60000)} />
        </View>
      </View>

      <View style={styles.planSection}>
        <Text style={styles.planLabel}>Who's it for?</Text>
        <View style={styles.choiceRow}>
          <Choice on={!plan.pick} emoji="👯" title="All my friends" note="Green and amber see it" colours={['#21C6A4', '#2A7FD4']} onPress={() => onChange({ ...plan, pick: false })} />
          <Choice on={plan.pick} emoji="🔒" title="Pick friends" note="Only who you pick" colours={['#C04BD8', '#5E3BD1']} onPress={() => onChange({ ...plan, pick: true })} />
        </View>
        {plan.pick ? (
          friends.length ? (
            <>
              <Text style={[styles.muted, styles.small]}>Only the friends you pick can see it and join. Friends on red see it once they go green or amber.</Text>
              <PickRows list={friends} picked={plan.picked} photos={photos} onPick={(id) => onChange({ ...plan, picked: toggle(plan.picked, id) })} />
            </>
          ) : <Text style={[styles.muted, styles.small]}>Add some friends first, then you can pick who comes.</Text>
        ) : null}
      </View>

      {crawlOption ? (
        <View style={styles.planSection}>
          <Text style={styles.planLabel}>What kind of sesh?</Text>
          <View style={styles.choiceRow}>
            <Choice on={!plan.crawl} emoji="🎉" title="A sesh" note="Friends vote on where" colours={['#FF7A45', '#E0407A']} onPress={() => onChange({ ...plan, crawl: false })} />
            <Choice on={!!plan.crawl} emoji="📍" title="Cruzy crawl" note="Stops a short walk apart" colours={['#F5A623', '#D4572A']} onPress={() => onChange({ ...plan, crawl: true })} />
          </View>
        </View>
      ) : null}

      <LinearGradient colors={grad} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.ticket}>
        <Text style={styles.ticketEyebrow}>{occ ? occ.emoji + '  ' + (plan.name || occasionTitle(occ)).toUpperCase() : 'YOUR PLAN'}</Text>
        <Text style={styles.ticketTitle} accessibilityLabel={'Planned for ' + fmtWhen(plan.at)}>{fmtWhen(plan.at)}</Text>
        <Text style={styles.ticketNote}>
          {(plan.pick ? (n ? n + ' friend' + (n === 1 ? '' : 's') + ' picked' : 'Pick who comes') : 'All your friends') + ' · ' + (plan.crawl ? 'Cruzy crawl' : 'Sesh')}
        </Text>
        <Pressable onPress={onGo} disabled={plan.pick && !n} accessibilityRole="button" accessibilityLabel={goLabel} accessibilityState={{ disabled: plan.pick && !n }}
          style={({ pressed }) => [styles.ticketBtn, plan.pick && !n && { opacity: 0.55 }, pressed && { transform: [{ scale: 0.98 }] }]}>
          <Text style={styles.ticketBtnText}>{goLabel}</Text>
        </Pressable>
      </LinearGradient>
      <Button label="Cancel" ghost onPress={onCancel} />
    </>
  );
}
const LONG_DAY = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

// One gradient tile of two (Who's it for, What kind): lit when chosen, outlined otherwise.
function Choice({ on, emoji, title, note, colours, onPress }: { on: boolean; emoji: string; title: string; note: string; colours: [string, string]; onPress: () => void }) {
  const body = (
    <>
      <Text style={styles.choiceEmoji}>{emoji}</Text>
      <Text style={[styles.choiceTitle, !on && { color: C.fg }]} numberOfLines={1}>{title}</Text>
      <Text style={[styles.choiceNote, !on && { color: C.muted }]} numberOfLines={1}>{note}</Text>
    </>
  );
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.grow, pressed && { transform: [{ scale: 0.97 }] }]}
      accessibilityRole="button" accessibilityState={{ selected: on }} accessibilityLabel={title}>
      {on ? <LinearGradient colors={colours} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.choice}>{body}</LinearGradient>
        : <View style={[styles.choice, styles.choiceOff]}>{body}</View>}
    </Pressable>
  );
}

// The web app's round .back buttons (the crawl's tools, the steppers).
function Round({ icon, label, onPress, disabled, pressed, flip, size }: { icon: string; label: string; onPress: () => void; disabled?: boolean; pressed?: boolean; flip?: boolean; size?: number }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled, ...(pressed === undefined ? {} : { selected: pressed }) }}
      disabled={disabled}
      onPress={onPress}
      style={[styles.round, pressed && styles.roundOn, disabled && { opacity: 0.35 }]}
    >
      <View style={flip ? { transform: [{ scaleX: -1 }] } : null}>
        <Icon name={icon} size={size || 18} colour={pressed ? C.ink : C.fg} />
      </View>
    </Pressable>
  );
}

/* ---------- Coming up: planned seshes as a row of small cards you swipe sideways (plannedHtml) ---------- */
function PlannedList({ seshes, skipId, canPlan, v, onOpen, onJoin, onPlan, onCalendar }: {
  seshes: SeshT[]; skipId: string | null; canPlan: boolean; v: Venues;
  onOpen: (id: string) => void; onJoin: (id: string) => void; onPlan: () => void; onCalendar: () => void;
}) {
  const list = seshes.filter((s) => isPlanned(s) && s.id !== skipId)
    .sort((a, b) => new Date(a.starts_at || 0).getTime() - new Date(b.starts_at || 0).getTime());
  if (!list.length && !canPlan) return null;
  return (
    <View style={styles.stack}>
      <View style={[styles.row, styles.between]}>
        <Text style={styles.h2}>Coming up</Text>
        <Pressable onPress={onCalendar} style={styles.calLink} accessibilityRole="button" accessibilityLabel="Open your calendar" testID="open-calendar">
          <Icon name="clock" size={14} colour={C.fg} />
          <Text style={styles.calLinkText}>{list.length ? list.length + ' planned · ' : ''}Calendar</Text>
        </Pressable>
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
        {list.map((s) => {
          const at = s.locked_venue && v.byId[s.locked_venue] ? v.byId[s.locked_venue].name : null;
          return (
            <Pressable key={s.id} style={styles.chip} onPress={() => (s.am_member ? onOpen(s.id) : onJoin(s.id))}
              accessibilityRole="button" accessibilityLabel={(s.am_member ? 'Open ' : "I'm in: ") + (s.mine ? 'your sesh' : first(s.creator_name) + "'s sesh") + ', ' + fmtWhen(s.starts_at)}>
              <Text style={[styles.eyebrow, { color: C.thinking }]} numberOfLines={1}>{fmtWhen(s.starts_at)}</Text>
              <Text style={styles.chipTitle} numberOfLines={1}>{s.mine ? 'Your sesh' : first(s.creator_name) + "'s sesh"}</Text>
              <Text style={[styles.muted, styles.tiny]} numberOfLines={1}>{s.private ? 'Private, ' : ''}{s.members.length} in{at ? ', ' + at : ''}</Text>
              <Text style={[styles.chipAct, s.am_member ? { color: C.on } : null]}>{s.am_member ? "You're in" : "Tap to say I'm in"}</Text>
            </Pressable>
          );
        })}
        {canPlan ? (
          <Pressable style={[styles.chip, styles.chipAdd]} onPress={onPlan} accessibilityRole="button" accessibilityLabel="Plan a sesh for later">
            <Icon name="plus" size={20} colour={C.muted} />
            <Text style={[styles.muted, styles.small]}>Plan one</Text>
          </Pressable>
        ) : null}
      </ScrollView>
    </View>
  );
}

/* ---------- the sesh card: who's in, where, the crawl trail, the newest chat line, and the parts to open ---------- */
function SeshCard({ s, later, startMs, creator, isCrawl, stops, v, myId, photos, latest, typing, panel, crawlOn, onPanel, onOpen, onStarted, room, look, onEnd, onEdit }: {
  s: SeshT; later: boolean; startMs: number; creator: string; isCrawl: boolean; stops: CrawlStop[]; v: Venues; myId: string;
  photos: Record<string, string>; latest: Message | null; typing: string[]; panel: Panel | null; crawlOn: boolean; onPanel: (p: Panel) => void;
  onOpen?: () => void;   // on Home: tapping the card opens the sesh
  onStarted: () => void;
  room?: boolean;        // in the sesh's room the Chat tile and tiles are below, so the card leaves out its preview and tabs
  look: SeshLook;        // its own name, emoji, colour and cover photo (0044)
  onEnd: () => void; onEdit: () => void;
}) {
  const d = look.details, name = d ? d.name : null, hang = hangoutOf(d), emoji = d && d.emoji ? d.emoji : hang ? hang[1] : null;
  const kind = isCrawl ? 'crawl' : 'sesh';
  const venue = s.locked_venue && v.byId[s.locked_venue] ? v.byId[s.locked_venue] : stops[0] && v.byId[stops[0].venue_id] ? v.byId[stops[0].venue_id] : null;
  const voting = !s.locked_venue && !stops.length;
  const title = (emoji ? emoji + ' ' : '') + (name || (venue ? venue.name : later ? fmtWhen(s.starts_at) : isCrawl ? "Tonight's crawl" : hang ? hang[2] + ' sesh' : "Tonight's sesh"));
  const sub = venue && name ? venue.name + (stops.length > 1 ? ' + ' + (stops.length - 1) + ' more' : '') + (later ? ', ' + fmtWhen(s.starts_at) : '') : venue ? (later ? fmtWhen(s.starts_at) : [venue.kind, hoursLine(venue)].filter(Boolean).join(', '))
    : s.votes.length ? s.votes.length + ' vote' + (s.votes.length === 1 ? '' : 's') + ' on where to go' : 'Still picking a spot';
  const who = (s.mine ? 'You' : creator) + ' started it';
  // A planned sesh opens on its plan (place or stops, time, who, occasion); Vote only shows while friends are picking.
  const parts: [Panel, string][] = later
    ? [...(crawlOn ? [['crawl', 'The plan'] as [Panel, string]] : []), ['chat', 'Chat'], ...(voting ? [['where', 'Vote'] as [Panel, string]] : []), ['more', 'More']]
    : [['chat', 'Chat'], ['where', venue ? 'Where' : 'Vote'], ...(crawlOn ? [['crawl', 'Crawl'] as [Panel, string]] : []), ['more', 'More']];
  const shown = stops.slice(0, 4);
  return (
    <LinearGradient colors={seshColours(d)} start={{ x: 0, y: 0 }} end={{ x: 0.6, y: 1 }} style={styles.seshCard} testID="sesh-card">
      <CoverBehind url={look.cover} />
      <View style={[styles.row, styles.between]}>
        <View style={styles.livePill}>
          <View style={[styles.liveDot, later ? { backgroundColor: C.thinking, shadowColor: C.thinking } : null]} />
          <Text style={styles.liveText}>{(later ? 'PLANNED ' : 'LIVE ') + kind.toUpperCase() + ((d ? d.private : s.private) ? ' · 🔒 INVITE ONLY' : '')}</Text>
        </View>
        {later && startMs - Date.now() < DAY ? <Text style={styles.cardSmall}>Starts in <Countdown until={startMs} onDone={onStarted} /></Text>
          : room ? <EndPill mine={!!s.mine} onEnd={onEnd} />
          : !later ? <TimeLeft startsAt={s.starts_at} /> : null}
      </View>
      <Pressable onPress={onOpen} disabled={!onOpen} accessibilityRole={onOpen ? 'button' : undefined}
        accessibilityLabel={onOpen ? 'Open ' + title : undefined} testID={onOpen ? 'sesh-open' : undefined}>
        <Text style={styles.cardTitle} numberOfLines={2}>{title}</Text>
        <Text style={styles.cardSmall} numberOfLines={1}>{sub}</Text>
        {onOpen ? <Text style={[styles.cardSmall, styles.openHint]}>Tap to open the {kind} and chat</Text> : null}
      </Pressable>
      {room ? (
        <View style={styles.roomRow}>
          <View style={styles.grow}><TimeLeft startsAt={s.starts_at} bar /></View>
          {s.mine && look.ready ? (
            <Pressable style={styles.editChip} onPress={onEdit} accessibilityRole="button" accessibilityLabel="Edit the sesh" testID="sesh-edit">
              <Text style={styles.editChipText}>✏️ Edit</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
      <View style={[styles.row, styles.between]}>
        <View style={styles.faceStack}>
          {s.members.slice(0, 6).map((m, i) => (
            <Pressable key={m.id} onPress={() => { if (m.id !== myId) openFriend(m.id); }} style={[styles.stackFace, { borderColor: 'rgba(255, 255, 255, 0.9)' }, i ? { marginLeft: -10 } : null]}
              accessibilityRole="button" accessibilityLabel={m.id === myId ? 'You' : first(m.name)}>
              <Face id={m.id} name={m.name} photos={photos} size={30} font={11} />
            </Pressable>
          ))}
        </View>
        <Text style={[styles.cardSmall, styles.cardRight]} numberOfLines={1}>{s.members.length} in · {who}</Text>
      </View>
      {shown.length ? (
        <Pressable style={styles.trail} onPress={() => onPanel('crawl')} accessibilityRole="button" accessibilityLabel={'The crawl, ' + stops.length + ' stops'}>
          {shown.map((c, i) => (
            <React.Fragment key={c.venue_id}>
              {i ? <View style={styles.leg} /> : null}
              <View style={styles.trailStop}>
                <View style={[styles.trailDot, c.done && styles.trailDone]}>
                  {c.done ? <Icon name="tick" size={11} weight={3} colour="#04210F" /> : <Text style={styles.trailNum}>{c.position}</Text>}
                </View>
                <Text style={styles.trailName} numberOfLines={1}>{v.byId[c.venue_id] ? v.byId[c.venue_id].name : 'A venue'}</Text>
              </View>
            </React.Fragment>
          ))}
          {stops.length > shown.length ? <Text style={styles.trailMore}>+{stops.length - shown.length}</Text> : null}
        </Pressable>
      ) : null}
      {room ? null : <Pressable style={styles.peek} onPress={() => onPanel('chat')} accessibilityRole="button" accessibilityLabel="Open the sesh chat">
        {typing.length ? (
          <View style={styles.row}>
            <TypingLights size={0.85} />
            <Text style={styles.peekText} numberOfLines={1}><Text style={styles.peekWho}>{typingLine(typing)}</Text></Text>
          </View>
        ) : latest ? (
          <View style={styles.row}>
            <Face id={latest.sender} name={latest.name} photos={photos} size={22} font={9} />
            <Text style={styles.peekText} numberOfLines={1}><Text style={styles.peekWho}>{latest.sender === myId ? 'You' : first(latest.name)}</Text> {latest.body}</Text>
          </View>
        ) : <Text style={styles.peekMuted} numberOfLines={1}>No messages yet. Say where you're heading.</Text>}
        <View style={[styles.row, styles.between]}>
          <Text style={styles.peekMuted}>Reply to the {kind}...</Text>
          <Icon name="send" size={15} colour="#111114" />
        </View>
      </Pressable>}
      {room ? null : <View style={styles.seg}>
        {parts.map(([k, label]) => (
          <Pressable key={k} style={[styles.segBtn, panel === k && styles.segOn]} onPress={() => onPanel(k)}
            accessibilityRole="tab" accessibilityLabel={label} accessibilityState={{ selected: panel === k }} testID={'sesh-' + k}>
            <Text style={[styles.segText, panel === k && styles.segTextOn]} numberOfLines={1}>{label}</Text>
          </Pressable>
        ))}
      </View>}
    </LinearGradient>
  );
}

/* ---------- the party lobby: your seat, empty seats to fill, and big tiles to start or plan something ---------- */
function Lobby({ f, tiles, note, onSeat }: { f: Frendzy; tiles: LobbyTile[]; note: string | null; onSeat: () => void }) {
  const me = f.state && f.state.me;
  if (!me) return null;
  const greens = (f.state ? f.state.friends : []).filter((x) => x.colour === 'on');
  const main = tiles.find((t) => t.key === 'now');
  const rest = tiles.filter((t) => t.key !== 'now');
  return (
    <View style={[styles.party, { borderColor: fade(COLOURS[me.colour], 0.6), shadowColor: COLOURS[me.colour] }]}>
      <View style={{ gap: 4 }}>
        <Text style={[styles.eyebrow, { color: COLOURS[me.colour] }]}>Start a sesh</Text>
        <Text style={styles.partyTitle}>{greens.length ? greens.length + ' friend' + (greens.length === 1 ? ' is' : 's are') + ' keen. What\'s the move?' : "What's the move?"}</Text>
        <Text style={[styles.muted, styles.tiny]}>Hosting earns XP for each friend who joins.</Text>
      </View>
      <View style={styles.seats}>
        <View style={styles.seat}>
          <View style={[styles.seatRing, { borderColor: COLOURS[me.colour] }]}><Face id={me.id} name={me.name} photos={f.photos} size={40} font={14} /></View>
          <Text style={styles.seatName}>You</Text>
        </View>
        {[0, 1, 2, 3].map((i) => (
          <Tip key={i} id="lobby-seat" onPress={onSeat}>{(press) => (
          <Pressable style={styles.seat} onPress={press} accessibilityRole="button" accessibilityLabel="Pick friends for a private sesh">
            <View style={styles.seatEmpty}><Icon name="plus" size={18} colour={C.muted} /></View>
            <Text style={[styles.seatName, { color: C.muted }]}>Invite</Text>
          </Pressable>
          )}</Tip>
        ))}
      </View>
      {note ? <Text style={[styles.muted, styles.small]}>{note}</Text> : null}
      {/* One big, obvious way to start (Sarah, 2026-11-04: starting a sesh was unclear). The other ways sit under it. */}
      {main ? (
        <Tip id={'lobby-' + main.key} onPress={main.onPress}>{(press) => (
        <Pressable style={({ pressed }) => [pressed && { transform: [{ scale: 0.98 }] }]} onPress={press}
          accessibilityRole="button" accessibilityLabel={'Start a sesh now. ' + main.note} testID={'lobby-' + main.key}>
          <LinearGradient colors={main.colours} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.startBig}>
            <Text style={styles.startEmoji}>{main.emoji}</Text>
            <View style={styles.grow}>
              <Text style={styles.startTitle}>Start a sesh now</Text>
              <Text style={styles.tileNote} numberOfLines={2}>{main.note}</Text>
            </View>
            <Text style={styles.startArrow}>›</Text>
          </LinearGradient>
        </Pressable>
        )}</Tip>
      ) : null}
      <Text style={[styles.muted, styles.small, styles.strongText]}>Or pick another way</Text>
      <View style={styles.tiles}>
        {rest.map((t) => (
          <Tip key={t.key} id={'lobby-' + t.key} onPress={t.onPress} style={styles.tileWrap}>{(press) => (
          <Pressable style={({ pressed }) => [pressed && { transform: [{ scale: 0.97 }] }]} onPress={press}
            accessibilityRole="button" accessibilityLabel={t.title + '. ' + t.note} testID={'lobby-' + t.key}>
            <LinearGradient colors={t.colours} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.tile}>
              <Text style={styles.tileEmoji}>{t.emoji}</Text>
              <View>
                <Text style={styles.tileTitle} numberOfLines={1}>{t.title}</Text>
                <Text style={styles.tileNote} numberOfLines={2}>{t.note}</Text>
              </View>
            </LinearGradient>
          </Pressable>
          )}</Tip>
        ))}
      </View>
    </View>
  );
}

// The same tiles, smaller and in one row you swipe along, under the sesh card.
function TileRow({ tiles }: { tiles: LobbyTile[] }) {
  return (
    <View style={{ gap: 8 }}>
      <Text style={styles.h2}>Keep it going</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.tileRow}>
        {tiles.map((t) => (
          <Pressable key={t.key} style={({ pressed }) => [styles.tileSmallWrap, pressed && { transform: [{ scale: 0.97 }] }]} onPress={t.onPress}
            accessibilityRole="button" accessibilityLabel={t.title + '. ' + t.note} testID={'more-' + t.key}>
            <LinearGradient colors={t.colours} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.tileSmall}>
              <Text style={styles.tileEmojiSmall}>{t.emoji}</Text>
              <View>
                <Text style={styles.tileTitle} numberOfLines={1}>{t.title}</Text>
                <Text style={styles.tileNote} numberOfLines={2}>{t.note}</Text>
              </View>
            </LinearGradient>
          </Pressable>
        ))}
      </ScrollView>
    </View>
  );
}

/* ---------- the private pres address (presHtml) ---------- */
function PresCard({ s, editing, address, minute, onAddress, onMinute, onEdit, onCancel, onRemove, onSave }: {
  s: SeshT; editing: boolean; address: string; minute: number | null;
  onAddress: (t: string) => void; onMinute: (m: number | null) => void;
  onEdit: () => void; onCancel: () => void; onRemove: () => void; onSave: () => void;
}) {
  const p = s.pres;
  if (s.mine && editing) {
    const clock = minute === null ? '' : fmtTime(new Date(2000, 0, 1, Math.floor(minute / 60), minute % 60).getTime());
    const step = (by: number) => onMinute((((minute === null ? 19 * 60 : minute) + by) % 1440 + 1440) % 1440);
    return (
      <View style={styles.card}>
        <Text style={styles.h2}>Pres</Text>
        <View style={styles.field}>
          <Text style={styles.label}>Address</Text>
          <TextInput
            style={styles.input}
            value={address}
            onChangeText={onAddress}
            maxLength={200}
            autoComplete="off"
            placeholder="e.g. 12 Smith St, Northbridge"
            placeholderTextColor={C.muted}
            accessibilityLabel="Address"
          />
        </View>
        <View style={styles.field}>
          <Text style={styles.label}>Pres from (optional)</Text>
          <View style={[styles.row, styles.between]}>
            <Text style={styles.body}>{clock || 'No time set'}</Text>
            <View style={[styles.row, { gap: 8 }]}>
              <Round icon="back" label="15 minutes earlier" onPress={() => step(-15)} />
              <Round icon="back" flip label="15 minutes later" onPress={() => step(15)} />
              {minute !== null ? <Round icon="close" label="No time" size={16} onPress={() => onMinute(null)} /> : null}
            </View>
          </View>
        </View>
        <Text style={[styles.muted, styles.small]}>Only the people who have said they're in see it, from 4 hours before the sesh starts. It's never shown on the map, and it's deleted with the sesh.</Text>
        <View style={[styles.row, { gap: 8, flexWrap: 'wrap' }]}>
          <Button small label="Save" onPress={onSave} />
          <Button small ghost label="Cancel" onPress={onCancel} />
          {p ? <Button small ghost label="Remove" onPress={onRemove} /> : null}
        </View>
      </View>
    );
  }
  if (!p) return s.mine ? <Button ghost icon="home" label="Add a private pres address" onPress={onEdit} /> : null;
  const when = p.at ? 'From ' + fmtTime(p.at) : '';
  if (p.address) {
    const address = p.address;
    return (
      <View style={styles.card}>
        <View style={[styles.row, styles.between]}>
          <View style={styles.grow}>
            <IconLine icon="lock" colour={C.muted} text="Pres" eyebrow />
            <Text style={styles.title}>{address}</Text>
            {when ? <Text style={[styles.muted, styles.small]}>{when}</Text> : null}
          </View>
          {s.mine ? <Button small ghost label="Edit" onPress={onEdit} /> : null}
        </View>
        <GettingThere name={address} sesh={s} />
        <Text style={[styles.muted, styles.small]}>
          {s.mine && new Date(p.shows_at).getTime() > Date.now()
            ? 'The people who are in see it from ' + lower(fmtWhen(p.shows_at)) + '.'
            : 'Private: only the people in this sesh can see it.'}
        </Text>
      </View>
    );
  }
  return (
    <View style={styles.card}>
      <IconLine icon="lock" colour={C.muted} text="Pres" eyebrow />
      <Text style={[styles.muted, styles.small]}>{(when ? when + '. ' : '') + first(s.creator_name) + ' added a private pres address. You\'ll see it from ' + lower(fmtWhen(p.shows_at)) + '.'}</Text>
    </View>
  );
}

/* ---------- where to: the locked-in venue, or the vote ---------- */
function LockedCard({ id, v, onVenue }: { id: string; v: Venues; onVenue: (id: string) => void }) {
  const lv = v.byId[id];
  return (
    <View style={[styles.card, styles.lead]}>
      <Text style={[styles.eyebrow, { color: C.on }]}>Locked in</Text>
      <Text style={styles.h2}>{lv ? lv.name : 'A venue'}</Text>
      {lv ? (
        <>
          <Text style={[styles.muted, styles.small]}>{[lv.kind, hoursLine(lv), awayText(v, lv.id)].filter(Boolean).join(', ')}</Text>
          <Button label="See venue" onPress={() => onVenue(lv.id)} />
        </>
      ) : null}
    </View>
  );
}

function VoteSection({ s, myId, v, photos, onVote, onMap, onLock }: {
  s: SeshT; myId: string; v: Venues; photos: Record<string, string>; onVote: (venue: string) => void; onMap: () => void; onLock: () => void;
}) {
  const tally = leaderOf(s), total = s.votes.length;
  const myVote = (s.votes.filter((x) => x.user_id === myId)[0] || { venue_id: null }).venue_id;
  // The organiser's shortlist and friends' suggestions (0059) are what you vote on; without any, the spots nearby.
  const [short, setShort] = useState<string[]>([]);
  useEffect(() => { let gone = false; rpc('sesh_suggestions', { p_sesh: s.id }).then((l: any) => { if (!gone && Array.isArray(l)) setShort(l.map((x: any) => x.venue_id)); }, () => {}); return () => { gone = true; }; }, [s.id]);
  const listed = short.map((id) => v.byId[id]).filter(Boolean);
  const picks = listed.length ? listed.concat(v.list.filter((x) => tally.by[x.id] && short.indexOf(x.id) < 0)) : votePicks(v, tally);
  const best = tally.best && v.byId[tally.best];
  // The card on top, kept by venue so it stays put when votes move the list around.
  const [cur, setCur] = useState<string | null>(null);
  const found = picks.findIndex((x) => x.id === cur);
  const index = found >= 0 ? found : 0;
  const ven = picks[index];
  const n = ven && tally.by[ven.id] ? tally.by[ven.id].n : 0, isMine = !!ven && myVote === ven.id, isLead = !!ven && tally.best === ven.id;
  const voters = ven ? s.votes.filter((x) => x.venue_id === ven.id).map((x) => s.members.filter((m) => m.id === x.user_id)[0]).filter(Boolean) as Member[] : [];
  return (
    <>
      <View style={[styles.row, styles.between]}>
        <Text style={styles.h2}>Where to?</Text>
        <Text style={[styles.muted, styles.small]}>{total} vote{total === 1 ? '' : 's'} in</Text>
      </View>
      {!picks.length ? <Text style={[styles.muted, styles.small]}>No venues within {RADIUS_KM} km yet. Find one on the map and vote for it there.</Text> : null}
      {ven ? (
        <>
          {/* One place at a time, like a stack of cards: tick to vote for it, cross to see the next one. */}
          <View style={styles.spotStack}>
            <View style={[styles.spotBack, styles.spotBack2]} />
            <View style={[styles.spotBack, styles.spotBack1]} />
            <LinearGradient colors={[C.heroFrom, C.heroTo]} start={{ x: 0, y: 0 }} end={{ x: 0.4, y: 1 }} style={[styles.spot, isLead && styles.spotLead]} testID={'spot-' + ven.id}>
              <View style={[styles.row, styles.between]}>
                <Text style={styles.spotCount}>{index + 1} of {picks.length}</Text>
                <View style={styles.row}>
                  {voters.map((m, i) => (
                    <View key={m.id} style={[styles.spotFace, i ? { marginLeft: -12 } : null]}>
                      <Face id={m.id} name={m.name} photos={photos} size={34} font={12} />
                    </View>
                  ))}
                </View>
              </View>
              <View style={styles.spotArt}><Icon name="venues" size={72} colour="rgba(255, 255, 255, 0.35)" /></View>
              <View>
                {isMine ? <Text style={styles.spotMine}>Your vote</Text> : null}
                <Text style={styles.spotName}>{ven.name}</Text>
                <Text style={styles.spotInfo}>{[ven.kind, hoursLine(ven), distanceAway(v, ven.id)].filter(Boolean).join(', ')}</Text>
                <Text style={styles.spotInfo}>{n} vote{n === 1 ? '' : 's'}{isLead ? ', in the lead' : ''}</Text>
              </View>
            </LinearGradient>
          </View>
          <View style={[styles.row, styles.spotButtons]}>
            <Pressable style={[styles.spotBtn, styles.spotNo]} onPress={() => setCur(picks[(index + 1) % picks.length].id)}
              accessibilityRole="button" accessibilityLabel="Next place" testID={'skip-' + ven.id}>
              <Icon name="cross" size={26} weight={3} colour={C.off} />
            </Pressable>
            <Pressable style={[styles.spotBtn, styles.spotYes, isMine && styles.spotYesOn]} onPress={() => onVote(ven.id)}
              accessibilityRole="button" accessibilityLabel={isMine ? 'Your vote' : 'Vote for ' + ven.name} accessibilityState={{ selected: isMine }} testID={'vote-' + ven.id}>
              <Icon name="tick" size={28} weight={3} colour="#04210F" />
            </Pressable>
          </View>
          <Text style={[styles.muted, styles.small, styles.center]}>
            {best ? 'Leading: ' : 'No votes yet. Tick the place you want to go.'}
            {best ? <Text style={styles.strongText}>{best.name}</Text> : null}
            {best ? ', ' + (tally.by[best.id] ? tally.by[best.id].n : 0) + ' of ' + s.members.length + ' picked it' : ''}
          </Text>
        </>
      ) : null}
      <Button ghost label="Find more on the map" onPress={onMap} />
      {s.mine ? (
        best ? <Button label={'Lock in ' + best.name} onPress={onLock} /> : <Button label="Lock in once someone votes" disabled onPress={() => {}} />
      ) : (
        <Text style={[styles.muted, styles.small]}>{first(s.creator_name)} started this sesh and locks in the venue.</Text>
      )}
    </>
  );
}

/* ---------- the Sesh Map: a pub crawl (crawlHtml) ---------- */
type Suggestion = { venue_id: string; by: string; mine: boolean };
function CrawlSection({ f, s, stops, v, later, details, onVote, onCalendar, onEdit, onVenue, onRun }: {
  f: Frendzy; s: SeshT; stops: CrawlStop[]; v: Venues; later: boolean; details: Details | null; onVote: () => void; onCalendar: () => void; onEdit: () => void; onVenue: (id: string) => void;
  onRun: (fn: string, venue: string, extra: Record<string, unknown>, okMsg?: string) => void;
}) {
  // Friends in the plan suggest places (0059); the person who made it adds one with a tap or says no thanks.
  const [sugs, setSugs] = useState<Suggestion[] | null>(null);   // null: not loaded, or a database without 0059
  const [suggesting, setSuggesting] = useState(false);
  const stopKey = stops.map((c) => c.venue_id).join(',');
  useEffect(() => {
    let gone = false;
    rpc('sesh_suggestions', { p_sesh: s.id }).then((l: any) => { if (!gone && Array.isArray(l)) setSugs(l); }, () => {});
    return () => { gone = true; };
  }, [s.id, stopKey, f.everyRead]);
  const sugRun = (fn: string, venue: string, ok: string) => rpc(fn, { p_sesh: s.id, p_venue: venue }).then((l: any) => { if (Array.isArray(l)) setSugs(l); f.say(ok); }, (e: ApiError) => f.say((e && e.message) || 'That did not work. Try again.'));
  const who = (id: string) => { const m = (s.members || []).find((x) => x.id === id); return m ? first(m.name) : 'A friend'; };
  const suggest = (venue: string) => { sugRun('suggest_place', venue, 'Suggested. ' + first(s.creator_name) + ' can add it to the plan.'); setSuggesting(false); };
  // The calm planner look (Sarah, 2026-11-30): a plain timeline of the stops. The order, times and stops are changed in the
  // planner (Edit the plan: hold and drag, rough times, map and search all in one place), so there are no up/down buttons here.
  // Anyone in it can still add a stop straight from the map above, without leaving the sesh.
  const boss = !!s.mine;
  const started = stops.some((c) => c.done), next = (stops.filter((c) => !c.done)[0] || { venue_id: null }).venue_id;
  let prev: { at: [number, number]; n: number } | null = null, total = 0;
  const steps: string[] = stops.map((c) => {
    const at = v.pins && v.pins[c.venue_id];
    let step = '';
    if (at && prev) { const d = km(prev.at, at); total += d; step = fmtKm(d) + ' walk'; }
    if (at) prev = { at, n: c.position };
    return step;
  });
  const occ = details ? occasionOf(details.occasion) : null;
  const friends = (f.state && f.state.friends) || [];
  const invitedOnly = (s.invited || []).filter((id) => !s.members.some((m) => m.id === id));
  const lockedVen = s.locked_venue && v.byId[s.locked_venue] ? v.byId[s.locked_venue] : null;
  return (
    <View style={[styles.stack, { gap: 12 }]}>
      {later ? (
        <View style={[styles.card, { gap: 10 }]} testID="plan-summary">
          <View style={styles.row}>
            <Icon name="clock" size={16} colour={C.muted} /><Text style={[styles.title, styles.grow]}>{fmtWhen(s.starts_at)}</Text>
            <Button small ghost icon="calendar" label="Your plans" testID="plan-to-calendar" onPress={onCalendar} />
          </View>
          {occ ? <View style={styles.row}><Text style={{ fontSize: 16 }}>{occ.emoji}</Text><Text style={styles.title}>{occ.label}</Text></View> : null}
          <View style={styles.row}>
            <Icon name="sesh" size={16} colour={C.muted} />
            <View style={styles.faceStack}>
              {s.members.concat(invitedOnly.map((id) => ({ id, name: (friends.find((x) => x.id === id) || { name: '' }).name }))).slice(0, 7).map((m, i) => (
                <View key={m.id} style={[styles.stackFace, { borderColor: C.bg }, i ? { marginLeft: -8 } : null]}><Face id={m.id} name={m.name} photos={f.photos} size={26} font={10} /></View>
              ))}
            </View>
            <Text style={[styles.muted, styles.small]}>{s.members.length} in{invitedOnly.length ? ' · ' + invitedOnly.length + ' invited' : s.private ? '' : ' · open to all your friends'}</Text>
          </View>
          {!stops.length ? (
            <View style={styles.row}>
              <Icon name="map" size={16} colour={C.muted} />
              <Text style={[styles.title, styles.grow]} numberOfLines={1}>{lockedVen ? lockedVen.name : 'Friends are voting on the place'}</Text>
              {!lockedVen ? <Button small ghost label="Vote" onPress={onVote} /> : null}
            </View>
          ) : null}
        </View>
      ) : null}
      <View style={[styles.row, styles.between]}>
        <Text style={styles.h2}>{stops.length > 1 ? 'The crawl' : stops.length ? 'The place' : 'Places'}</Text>
        <Text style={[styles.muted, styles.small]}>{stops.length ? stops.length + ' stop' + (stops.length === 1 ? '' : 's') : 'No stops yet'}</Text>
      </View>
      {details && details.about ? <Text style={styles.about}>{details.about}</Text> : null}
      {boss ? <Button ghost icon="edit" label="Edit the plan" testID="crawl-edit" onPress={onEdit} /> : null}
      <CrawlMap tint={f.state && f.state.me ? C[f.state.me.colour] : C.accent} stops={stops} v={v} meName="" canAdd={stops.length < CRAWL_MAX} onVenue={onVenue} onAdd={(id) => (boss || !sugs ? onRun('crawl_add', id, {}, 'Added to the plan.') : suggest(id))} />
      {sugs && sugs.length ? (
        <View style={[styles.card, { gap: 8 }]} testID="suggestions">
          <Text style={styles.eyebrow}>{boss ? 'Your friends suggest' : 'Suggested places'}</Text>
          {sugs.map((x) => {
            const ven = v.byId[x.venue_id], name = ven ? ven.name : 'A venue';
            return (
              <View key={x.venue_id} style={styles.row}>
                <Pressable style={styles.grow} onPress={() => onVenue(x.venue_id)} accessibilityRole="button" accessibilityLabel={name}>
                  <Text style={styles.title} numberOfLines={1}>{name}</Text>
                  <Text style={[styles.muted, styles.small]} numberOfLines={1}>{(ven && ven.kind ? ven.kind + ' · ' : '') + (x.mine ? 'Your suggestion' : 'From ' + who(x.by))}</Text>
                </Pressable>
                {boss ? <Button small label="Add" onPress={() => onRun('crawl_add', x.venue_id, {}, 'Added to the plan.')} /> : null}
                {boss || x.mine ? <Button small ghost label={boss && !x.mine ? 'No thanks' : 'Take back'} onPress={() => sugRun('drop_suggestion', x.venue_id, boss && !x.mine ? 'Suggestion dismissed.' : 'Suggestion taken back.')} /> : null}
              </View>
            );
          })}
        </View>
      ) : null}
      {!boss && sugs ? (suggesting ? (
        <View style={[styles.card, { gap: 10 }]}>
          <View style={[styles.row, styles.between]}><Text style={styles.h2}>Suggest a place</Text><Button small ghost label="Close" onPress={() => setSuggesting(false)} /></View>
          <VenueFinder v={v} glow={C.accent} exclude={stops.map((c) => c.venue_id).concat(sugs.map((x) => x.venue_id))} after={stops.length ? stops[stops.length - 1].venue_id : null} onPick={suggest} addLabel="Suggest" />
        </View>
      ) : <Button ghost icon="plus" label="Suggest a place" testID="suggest-place" onPress={() => setSuggesting(true)} />) : null}
      <View>
        {stops.map((c, i) => {
          const ven = v.byId[c.venue_id], name = ven ? ven.name : 'A venue', isNext = started && c.venue_id === next;
          const meta = [ven && ven.kind, steps[i]].filter(Boolean).join(' · ');
          const last = i === stops.length - 1;
          return (
            <View key={c.venue_id} style={styles.tlRow}>
              <View style={styles.tlRail}>
                <StopNum n={c.position} done={c.done} />
                {!last ? <View style={styles.tlLine} /> : null}
              </View>
              <View style={[styles.tlCard, isNext && { borderColor: C.on }]}>
                <View style={styles.row}>
                  <Pressable style={styles.grow} onPress={() => onVenue(c.venue_id)} accessibilityRole="button" accessibilityLabel={name}>
                    {isNext ? <Text style={[styles.eyebrow, { color: C.on }]}>Next stop</Text> : null}
                    <Text style={[styles.title, c.done && styles.doneTitle]} numberOfLines={1}>{name}</Text>
                    {meta ? <Text style={[styles.muted, styles.small]} numberOfLines={1}>{meta}</Text> : null}
                  </Pressable>
                  {c.at ? <Text style={styles.tlTime}>{fmtTime(c.at)}</Text> : null}
                  {boss ? <Round icon="tick" label={(c.done ? 'Not done yet: ' : 'Done with ') + name} pressed={!!c.done} onPress={() => onRun('crawl_done', c.venue_id, { p_done: !c.done })} /> : null}
                  {!boss && c.mine ? <Round icon="close" size={16} label={'Remove ' + name} onPress={() => onRun('crawl_remove', c.venue_id, {}, 'Stop removed.')} /> : null}
                </View>
                {isNext ? <GettingThere name={name} at={v.pins ? v.pins[c.venue_id] : null} sesh={s} /> : null}
              </View>
            </View>
          );
        })}
      </View>
      {total ? <Text style={[styles.muted, styles.small]}>About {fmtKm(total)} from the first stop to the last, as the crow flies.</Text> : null}
      {!boss ? <Text style={[styles.muted, styles.small]}>{first(s.creator_name)} made this plan, so they set the order and tick off stops.</Text> : null}
    </View>
  );
}

function StopNum({ n, done }: { n: number; done: boolean }) {
  return (
    <View style={[styles.stopNum, done && styles.stopNumDone]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {done ? <Icon name="tick" size={16} colour={C.muted} /> : <Text style={styles.stopNumText}>{n}</Text>}
    </View>
  );
}

/* ---------- the chat (chatHtml, chatItems, paintChat, refreshChat) ---------- */
// One-tap replies under the chat, for when you're walking and don't want to type.
const QUICK_REPLIES = ['On my way', '10 min', 'Running late', "I'm here", 'Where are you?'];

// "Mia is typing", "Mia and Josh are typing", "3 people are typing".
function typingLine(names: string[]): string {
  if (names.length === 1) return names[0] + ' is typing...';
  if (names.length === 2) return names[0] + ' and ' + names[1] + ' are typing...';
  return names.length + ' people are typing...';
}
function nameMap(members: Member[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of members) out[m.id] = first(m.name);
  return out;
}

// One chat message. Memoised, so typing in the box (which redraws the chat) doesn't redraw up to 200 bubbles.
type RowOn = {
  react: (m: Message, e: string) => void; hold: (id: string) => void; openBar: (id: string) => void; closeBar: () => void;
  ask: (c: string | null) => void; report: (m: Message) => void; block: (m: Message) => void;
};
const ChatRow = React.memo(function ChatRow({ m, mine: mineMsg, photos, reacting, confirm, on }: {
  m: Message; mine: boolean; photos: Frendzy['photos']; reacting: boolean; confirm: 'report' | 'block' | null; on: RowOn;
}) {
  return (
    <View style={[styles.msgRow, mineMsg && styles.msgRowMe]}>
      {mineMsg ? null : <View style={{ marginBottom: 18 }}><Avatar id={m.sender} name={m.name} photos={photos} size={36} /></View>}
      <View style={styles.msgWrap}>
        {mineMsg ? null : <Text style={styles.who}>{first(m.name)}</Text>}
        {reacting ? <ReactBar mine={m.my_reaction} right={mineMsg} onPick={(e) => on.react(m, e)} onClose={on.closeBar} /> : null}
        <Pressable style={[styles.msg, mineMsg ? styles.msgMe : styles.msgThem]} onLongPress={() => on.hold(m.id)}
          delayLongPress={300} accessibilityHint="Hold to react" accessibilityActions={[{ name: 'longpress', label: 'React' }]}
          onAccessibilityAction={() => on.openBar(m.id)} testID={'msg-' + m.id}>
          <Text style={[styles.msgText, mineMsg && { color: C.accentInk }]}>{m.body}</Text>
          <Text style={[styles.when, mineMsg ? { textAlign: 'right', color: C.mineWhen } : null]}>{fmtTime(m.at)}</Text>
          {mineMsg ? null : confirm === 'report' ? (
            <View style={styles.acts}>
              <Text style={[styles.small, styles.body]}>Report this message?</Text>
              <LinkBtn label="Report" onPress={() => on.report(m)} />
              <LinkBtn label="Cancel" onPress={() => on.ask(null)} />
            </View>
          ) : confirm === 'block' ? (
            <View style={styles.acts}>
              <Text style={[styles.small, styles.body]}>Block {first(m.name)}?</Text>
              <LinkBtn label="Block" onPress={() => on.block(m)} />
              <LinkBtn label="Cancel" onPress={() => on.ask(null)} />
            </View>
          ) : (
            <View style={styles.acts}>
              <LinkBtn label="Report" onPress={() => on.ask('report:' + m.id)} />
              <LinkBtn label="Block" onPress={() => on.ask('block:' + m.sender)} />
            </View>
          )}
        </Pressable>
        <ReactChips counts={m.reactions || {}} mine={m.my_reaction} right={mineMsg} onPick={(e) => on.react(m, e)} />
      </View>
    </View>
  );
});

function Chat({ f, seshId, myId, confirm, setConfirm, onLatest, names, onTyping, onFocusInput, fill }: {
  fill?: boolean;   // full-screen chat: the list takes the space, newest messages at the bottom above the typing box
  f: Frendzy; seshId: string; myId: string; confirm: string | null; setConfirm: (c: string | null) => void; onLatest?: (ms: Message[]) => void;
  names: Record<string, string>; onTyping?: (names: string[]) => void;
  onFocusInput?: () => void;   // the page scrolls down so the typing box sits just above the keyboard
}) {
  const latestCb = useRef(onLatest);
  latestCb.current = onLatest;
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState('');
  const sending = false;   // sending never blocks the box now: each message shows at once and goes on its own
  const list = useRef<ScrollView>(null);
  const key = useRef('');
  const current = useRef(seshId);
  const stick = useRef(false);
  const nearEnd = useRef(true);
  current.current = seshId;

  // Typing: tell the others while you type, and show the lights while they do. Each typer is shown until a few
  // seconds after their last note, or until they send (their message turns up) or clear the box.
  const link = useRef<TypingLink | null>(null);
  const [typers, setTypers] = useState<Record<string, number>>({});
  const typingCb = useRef(onTyping);
  typingCb.current = onTyping;
  useEffect(() => {
    setTypers({});
    const l = joinTyping(seshId, myId, {
      onTyping: (id) => setTypers((t) => ({ ...t, [id]: Date.now() + SHOW_FOR_MS })),
      onStopped: (id) => setTypers((t) => { if (!(id in t)) return t; const n = { ...t }; delete n[id]; return n; }),
      // Someone just sent or reacted: read the chat now instead of waiting for the next check.
      onMessage: (id) => { setTypers((t) => { if (!(id in t)) return t; const n = { ...t }; delete n[id]; return n; }); refreshNow.current(); }
    });
    link.current = l;
    const tidy = setInterval(() => setTypers((t) => {
      const now = Date.now();
      const keep = Object.keys(t).filter((id) => t[id] > now);
      return keep.length === Object.keys(t).length ? t : Object.fromEntries(keep.map((id) => [id, t[id]]));
    }), 1000);
    return () => { clearInterval(tidy); l.stopped(); l.close(); if (link.current === l) link.current = null; };
  }, [seshId, myId]);
  const typingNames = Object.keys(typers).map((id) => names[id] || 'Someone');
  const typingKey = typingNames.join('|');
  useEffect(() => { if (typingCb.current) typingCb.current(typingNames); }, [typingKey]);   // eslint-disable-line react-hooks/exhaustive-deps
  const onDraft = (text: string) => {
    setDraft(text);
    if (!link.current) return;
    if (text.trim()) link.current.typing(); else link.current.stopped();
  };

  // Messages of mine still on their way: shown straight away under the rest, gone once the server has them.
  const pending = useRef<Message[]>([]);
  const refreshNow = useRef<() => void>(() => {});
  // Reads the chat; repaints only when the messages changed (or when asked to), as refreshChat does.
  const refresh = useCallback((force: boolean) => {
    const asked = seshId;
    return getMessages(asked).then((fetched) => {
      if (current.current !== asked) return;
      const got = pending.current.length ? fetched.concat(pending.current) : fetched;
      const k = JSON.stringify(got.map((m) => [m.id, m.reactions || null, m.my_reaction || null]));
      if (!force && k === key.current) return;
      const firstLoad = key.current === '';
      key.current = k;
      if (firstLoad || force) stick.current = true;
      setMessages(got);
      if (latestCb.current) latestCb.current(got.slice(-3));
    }, () => {});
  }, [seshId]);

  // The chat is asked again every couple of seconds while it's open, and waits while a tap is still running
  // or while Home is hidden behind another tab (it is read straight away when you come back).
  refreshNow.current = () => { refresh(false); };
  const shown = useShownRef();
  useOnShow(() => { refresh(false); });
  useEffect(() => {
    key.current = ''; setMessages([]); nearEnd.current = true; pending.current = [];
    refresh(false);
    const t = setInterval(() => {
      if (AppState.currentState === 'active' && shown.current && !f.acting()) refresh(false);
    }, CHAT_POLL_MS);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seshId, refresh]);

  // True while the message box is in use: tapped, with the keyboard up. Closing the keyboard hides the quick replies.
  const [typing, setTyping] = useState(false);
  useEffect(() => {
    const sub = Keyboard.addListener('keyboardDidHide', () => setTyping(false));
    return () => sub.remove();
  }, []);
  // Your message shows the moment you tap send, then everyone else's phone is pinged to read the chat at once.
  const send = (quick?: string) => {
    const text = (quick || draft).trim();
    if (!text) return;
    if (link.current) link.current.stopped();
    if (!quick) setDraft('');
    const local: Message = { id: 'local-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7), sender: myId, name: names[myId] || 'You', body: text, at: new Date().toISOString() };
    pending.current = pending.current.concat(local);
    stick.current = true;
    setMessages((ms) => ms.concat(local));
    const asked = seshId;
    const drop = () => { pending.current = pending.current.filter((x) => x.id !== local.id); };
    sendMessage(asked, text).then(() => {
      drop();
      if (link.current) link.current.sent();
      return refresh(true);
    }, (e: ApiError) => {
      drop();
      if (current.current === asked) {
        setMessages((ms) => ms.filter((x) => x.id !== local.id));
        if (!quick) setDraft((d) => d || text);   // put it back in the box to try again
      }
      f.say(e.network ? "No signal. Your message didn't go, it's back in the box." : e.message);
    });
  };
  // A reaction shows straight away (the same one again takes it off), and goes back if it couldn't be saved.
  const bump = (m: Message, e: string): Message => {
    const counts = { ...(m.reactions || {}) };
    const old = m.my_reaction || null;
    const next = old === e ? null : e;
    if (old) { counts[old] = (counts[old] || 1) - 1; if (counts[old] <= 0) delete counts[old]; }
    if (next) counts[next] = (counts[next] || 0) + 1;
    return { ...m, reactions: counts, my_reaction: next };
  };
  // Emoji reactions: hold a message to pick one (reacting is the message id whose bar is open).
  const [reacting, setReacting] = useState<string | null>(null);
  const react = (m: Message, e: string) => {
    setReacting(null);
    if (m.id.startsWith('local-')) return;   // not saved yet
    setMessages((ms) => ms.map((x) => (x.id === m.id ? bump(x, e) : x)));
    rpc('react_message', { p_message: m.id, p_emoji: e }).then(() => { if (link.current) link.current.sent(); return refresh(true); },
      (x: ApiError) => (refresh(true), f.say(/react_message/.test(x.message || '') ? 'Reactions are on the way.' : /check constraint/.test(x.message || '') ? "That emoji can't be used yet." : x.message)));
  };
  // The rows only redraw when their own message changes, not on every key press in the typing box. They call
  // through this one stable object, which always points at the newest handlers.
  const rowFns = { react, setReacting, setConfirm, refresh, f };
  const rowLatest = useRef(rowFns);
  rowLatest.current = rowFns;
  const rowOn = useRef<RowOn>({
    react: (m, e) => rowLatest.current.react(m, e),
    hold: (id) => rowLatest.current.setReacting((r) => (r === id ? null : id)),
    openBar: (id) => rowLatest.current.setReacting(id),
    closeBar: () => rowLatest.current.setReacting(null),
    ask: (c) => rowLatest.current.setConfirm(c),
    report: (m) => {
      rowLatest.current.setConfirm(null);
      reportMessage(m.id).then(() => rowLatest.current.f.say('Reported. Thanks for telling us.'), (e: ApiError) => rowLatest.current.f.say(e.message));
    },
    block: (m) => {
      rowLatest.current.setConfirm(null);
      rowLatest.current.f.act('block_user', { p_user: m.sender }, 'Blocked.').then(() => rowLatest.current.refresh(true));
    }
  }).current;
  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentSize, contentOffset, layoutMeasurement } = e.nativeEvent;
    nearEnd.current = contentSize.height - contentOffset.y - layoutMeasurement.height < 60;
  };

  return (
    <View style={[styles.stack, fill && styles.fill]}>
      <Text style={[styles.muted, styles.small]} numberOfLines={fill ? 2 : undefined}>Messages disappear when the sesh ends. Friends can still screenshot, so only send what you're happy for them to keep.</Text>
      <ScrollView
        ref={list}
        style={fill ? styles.chatFill : styles.chat}
        contentContainerStyle={fill ? [styles.chatInner, styles.chatInnerFill] : styles.chatInner}
        nestedScrollEnabled
        onScroll={onScroll}
        onScrollBeginDrag={() => setReacting(null)}
        scrollEventThrottle={100}
        onContentSizeChange={() => {
          if (stick.current || nearEnd.current) list.current?.scrollToEnd({ animated: false });
          stick.current = false;
        }}
        accessibilityLiveRegion="polite"
        testID="chat-list"
      >
        {!messages.length ? <Text style={[styles.muted, styles.small]}>No messages yet. Say where you're heading.</Text> : null}
        {messages.map((m) => (
          <ChatRow key={m.id} m={m} mine={m.sender === myId} photos={f.photos} reacting={reacting === m.id}
            confirm={confirm === 'report:' + m.id ? 'report' : confirm === 'block:' + m.sender ? 'block' : null} on={rowOn} />
        ))}
        {typingNames.length ? (
          <View style={[styles.msgRow, styles.typingRow]} accessibilityLabel={typingLine(typingNames)}>
            <TypingLights />
            <Text style={[styles.muted, styles.tiny]} numberOfLines={1}>{typingLine(typingNames)}</Text>
          </View>
        ) : null}
        {/* Your own Cruzy dots while you type (Sarah, 2026-11-04): what your friends are seeing too. */}
        {draft.trim() ? (
          <View style={[styles.msgRow, styles.msgRowMe, styles.typingRow]} accessibilityLabel="You're typing" testID="my-typing">
            <TypingLights mine />
          </View>
        ) : null}
      </ScrollView>
      {/* Quick replies show only while you're typing (the box is tapped and the keyboard is up), so the chat stays clean. */}
      {typing ? <ScrollView horizontal style={styles.noGrow} showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.quickRow}>
        {QUICK_REPLIES.map((q) => (
          <Pressable key={q} style={({ pressed }) => [styles.quick, (pressed || sending) && styles.quickDown]} onPress={() => send(q)} disabled={sending}
            accessibilityRole="button" accessibilityLabel={'Send: ' + q} testID={'quick-' + q}>
            <Text style={styles.quickText}>{q}</Text>
          </Pressable>
        ))}
      </ScrollView> : null}
      <View style={styles.chatForm}>
        <TextInput
          style={styles.chatInput}
          value={draft}
          onChangeText={onDraft}
          maxLength={500}
          autoComplete="off"
          placeholder="Type a message..."
          placeholderTextColor={C.muted}
          accessibilityLabel="Message your mates"
          onBlur={() => setTyping(false)}
          onFocus={() => { setTyping(true); onFocusInput?.(); setTimeout(() => list.current?.scrollToEnd({ animated: true }), 300); }}
          returnKeyType="send"
          onSubmitEditing={() => send()}
          submitBehavior="submit"
        />
        <Pressable
          style={[styles.send, sending && styles.sendOff]}
          onPress={() => send()}
          disabled={sending}
          accessibilityRole="button"
          accessibilityLabel="Send"
          accessibilityState={{ disabled: sending }}
        >
          <Icon name="send" size={22} colour={sending ? C.muted : C.accentInk} />
        </Pressable>
      </View>
    </View>
  );
}

function LinkBtn({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} style={styles.linkBtn}>
      <Text style={styles.linkBtnText}>{label}</Text>
    </Pressable>
  );
}

const styles = themed(() => StyleSheet.create({
  // Your people
  person: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10, borderWidth: 1, borderColor: C.line },
  personRing: { borderWidth: 3, borderRadius: 30, padding: 2 },
  // Pick the spot: the stack of venue cards
  spotStack: { height: 360, marginHorizontal: 8, marginTop: 4 },
  spotBack: { position: 'absolute', top: 14, bottom: -8, left: 18, right: 18, borderRadius: 28, backgroundColor: C.surface2, borderWidth: 1, borderColor: C.line },
  spotBack1: { transform: [{ rotate: '-3deg' }] },
  spotBack2: { transform: [{ rotate: '4deg' }], left: 28, right: 28 },
  spot: { flex: 1, borderRadius: 28, padding: 18, justifyContent: 'space-between', overflow: 'hidden' },
  spotLead: { borderWidth: 2, borderColor: C.on },
  spotCount: { fontFamily: F.bodyBold, fontSize: 12, color: '#fff', backgroundColor: 'rgba(0, 0, 0, 0.35)', paddingVertical: 5, paddingHorizontal: 10, borderRadius: 999, overflow: 'hidden' },
  spotFace: { borderRadius: 19, borderWidth: 2, borderColor: C.on },
  spotArt: { position: 'absolute', top: 80, left: 0, right: 0, alignItems: 'center' },
  spotMine: { alignSelf: 'flex-start', fontFamily: F.bodyBold, fontSize: 12, color: '#04210F', backgroundColor: C.on, paddingVertical: 4, paddingHorizontal: 10, borderRadius: 999, overflow: 'hidden', marginBottom: 6 },
  spotName: { fontFamily: F.display, fontSize: 28, lineHeight: 32, letterSpacing: -0.6, color: '#fff' },
  spotInfo: { fontFamily: F.body, fontSize: 14, lineHeight: 20, color: 'rgba(255, 255, 255, 0.88)' },
  spotButtons: { justifyContent: 'center', gap: 24, marginTop: 8 },
  spotBtn: { width: 62, height: 62, borderRadius: 31, alignItems: 'center', justifyContent: 'center' },
  spotNo: { backgroundColor: C.surface, borderWidth: 1, borderColor: C.line },
  spotYes: { backgroundColor: C.on, shadowColor: C.on, shadowOpacity: 0.6, shadowRadius: 14, shadowOffset: { width: 0, height: 0 } },
  spotYesOn: { borderWidth: 3, borderColor: C.fg },
  center: { textAlign: 'center' },
  hidden: { display: 'none' },
  tiny: { fontSize: 12, lineHeight: 16 },

  // The sesh card
  seshCard: { borderRadius: 26, padding: 16, gap: 12, overflow: 'hidden' },
  livePill: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: 'rgba(0, 0, 0, 0.25)', paddingVertical: 5, paddingHorizontal: 10, borderRadius: 999 },
  liveDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: C.on, shadowColor: C.on, shadowOpacity: 1, shadowRadius: 6, shadowOffset: { width: 0, height: 0 } },
  liveText: { fontFamily: F.bodyBold, fontSize: 11, letterSpacing: 1.3, color: '#fff' },
  cardTitle: { fontFamily: F.display, fontSize: 28, lineHeight: 32, letterSpacing: -0.7, color: '#fff' },
  cardSmall: { fontFamily: F.bodyMid, fontSize: 13, lineHeight: 18, color: 'rgba(255, 255, 255, 0.9)' },
  openHint: { marginTop: 4, fontFamily: F.bodyBold, textDecorationLine: 'underline' },
  roomRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 10 },
  editChip: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 14, backgroundColor: 'rgba(255, 255, 255, 0.25)' },
  editChipText: { fontFamily: F.bodyBold, fontSize: 12, color: '#fff' },
  cardRight: { flexShrink: 1, textAlign: 'right' },
  faceStack: { flexDirection: 'row', alignItems: 'center' },
  stackFace: { borderRadius: 20, borderWidth: 2 },
  trail: { flexDirection: 'row', alignItems: 'flex-start', backgroundColor: 'rgba(0, 0, 0, 0.2)', borderRadius: 16, paddingVertical: 10, paddingHorizontal: 10 },
  trailStop: { width: 64, alignItems: 'center', gap: 4 },
  trailDot: { width: 24, height: 24, borderRadius: 12, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center' },
  trailDone: { backgroundColor: C.on },
  trailNum: { fontFamily: F.bodyBold, fontSize: 12, color: '#B02A68' },
  trailName: { fontFamily: F.bodyMid, fontSize: 11, color: '#fff', textAlign: 'center', maxWidth: 64 },
  trailMore: { fontFamily: F.bodyBold, fontSize: 12, color: '#fff', marginTop: 4, marginLeft: 4 },
  leg: { flex: 1, height: 2, marginTop: 11, backgroundColor: 'rgba(255, 255, 255, 0.5)' },
  peek: { backgroundColor: 'rgba(255, 255, 255, 0.95)', borderRadius: 16, paddingVertical: 10, paddingHorizontal: 12, gap: 8 },
  peekText: { flex: 1, minWidth: 0, fontFamily: F.body, fontSize: 14, color: '#111114' },
  peekWho: { fontFamily: F.bodyBold },
  peekMuted: { fontFamily: F.body, fontSize: 14, color: '#6B6B73' },
  seg: { flexDirection: 'row', gap: 6 },
  segBtn: { flex: 1, minHeight: 40, borderRadius: 14, backgroundColor: 'rgba(255, 255, 255, 0.18)', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4 },
  segOn: { backgroundColor: '#fff' },
  segText: { fontFamily: F.bodyBold, fontSize: 13, color: '#fff' },
  segTextOn: { color: '#111114' },

  // Coming up
  chips: { gap: 10, paddingRight: 8 },
  chip: { width: 150, borderRadius: 18, padding: 12, gap: 3, backgroundColor: C.surface, borderWidth: 1, borderColor: C.line },
  chipTitle: { fontFamily: F.bodyBold, fontSize: 15, color: C.fg },
  chipAct: { fontFamily: F.bodyBold, fontSize: 12, color: C.muted, marginTop: 4 },
  chipAdd: { width: 110, borderStyle: 'dashed', alignItems: 'center', justifyContent: 'center', gap: 6 },

  // The party lobby
  joinCard: { borderWidth: 1.5, borderColor: fade(C.on, 0.5) },
  party: { backgroundColor: C.surface, borderRadius: 26, padding: 16, gap: 14, borderWidth: 1.5, shadowOpacity: C.dark ? 0.35 : 0.12, shadowRadius: 20, shadowOffset: { width: 0, height: 0 } },
  partyTitle: { fontFamily: F.display, fontSize: 22, lineHeight: 27, letterSpacing: -0.4, color: C.fg },
  seats: { flexDirection: 'row', justifyContent: 'space-between' },
  seat: { alignItems: 'center', gap: 4, width: 56 },
  seatRing: { borderWidth: 2.5, borderRadius: 26, padding: 2 },
  seatEmpty: { width: 48, height: 48, borderRadius: 24, borderWidth: 1.5, borderStyle: 'dashed', borderColor: C.muted, alignItems: 'center', justifyContent: 'center' },
  seatName: { fontFamily: F.bodyBold, fontSize: 12, color: C.fg },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  tileWrap: { width: '48%', flexGrow: 1 },
  tile: { borderRadius: 20, padding: 14, minHeight: 116, justifyContent: 'space-between' },
  tileEmoji: { fontSize: 26 },
  planHead: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  planBack: { width: 40, height: 40, borderRadius: 20, borderWidth: 1, borderColor: C.line, backgroundColor: C.surface, alignItems: 'center', justifyContent: 'center' },
  planSection: { gap: 10 },
  planLabel: { fontFamily: F.bodyBold, fontSize: 12, letterSpacing: 1.4, textTransform: 'uppercase', color: C.muted },
  dayRow: { gap: 8, paddingRight: 4 },
  day: { width: 62, height: 84, borderRadius: 18, borderWidth: 1, borderColor: C.line, backgroundColor: C.surface, alignItems: 'center', justifyContent: 'center', gap: 2 },
  dayOn: { borderWidth: 0 },
  dayName: { fontFamily: F.bodyBold, fontSize: 12, color: C.muted },
  dayNum: { fontFamily: F.display, fontSize: 24, color: C.fg },
  dayDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: '#9B5BFF' },
  dayDotSpace: { height: 6 },
  onInk: { color: '#fff' },
  vibeRow: { flexDirection: 'row', gap: 8 },
  vibe: { flex: 1, alignItems: 'center', gap: 2, paddingVertical: 10, borderRadius: 16, borderWidth: 1.5, borderColor: C.line, backgroundColor: C.surface },
  vibeEmoji: { fontSize: 20 },
  vibeText: { fontFamily: F.bodyBold, fontSize: 13, color: C.muted },
  timeBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 8, paddingHorizontal: 10, borderRadius: 22, borderWidth: 1, borderColor: C.line, backgroundColor: C.surface },
  timeBig: { fontFamily: F.display, fontSize: 30, letterSpacing: -0.5, color: C.fg },
  choiceRow: { flexDirection: 'row', gap: 10 },
  choice: { borderRadius: 20, padding: 14, minHeight: 104, justifyContent: 'space-between' },
  choiceOff: { borderWidth: 1.5, borderColor: C.line, backgroundColor: C.surface },
  choiceEmoji: { fontSize: 24 },
  choiceTitle: { fontFamily: F.displayBold, fontSize: 16, color: '#fff' },
  choiceNote: { fontFamily: F.body, fontSize: 12, color: 'rgba(255, 255, 255, 0.9)' },
  ticket: { borderRadius: 24, padding: 18, gap: 4 },
  ticketEyebrow: { fontFamily: F.bodyBold, fontSize: 11, letterSpacing: 1.6, color: 'rgba(255, 255, 255, 0.85)' },
  ticketTitle: { fontFamily: F.display, fontSize: 24, lineHeight: 28, color: '#fff' },
  ticketNote: { fontFamily: F.body, fontSize: 14, color: 'rgba(255, 255, 255, 0.92)', marginBottom: 10 },
  ticketBtn: { height: 52, borderRadius: 26, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center' },
  ticketBtnText: { fontFamily: F.bodyBold, fontSize: 17, color: '#2B1F66' },
  tileRow: { gap: 10, paddingRight: 4 },
  tileSmallWrap: { width: 148 },
  tileSmall: { borderRadius: 18, padding: 12, height: 104, justifyContent: 'space-between' },
  tileEmojiSmall: { fontSize: 22 },
  tileTitle: { fontFamily: F.displayBold, fontSize: 16, color: '#fff' },
  tileNote: { fontFamily: F.body, fontSize: 12, lineHeight: 16, color: 'rgba(255, 255, 255, 0.9)' },

  fill: { flex: 1 },
  startBig: { flexDirection: 'row', alignItems: 'center', gap: 14, borderRadius: 22, paddingHorizontal: 18, paddingVertical: 18, minHeight: 84 },
  startEmoji: { fontSize: 34 },
  startTitle: { fontFamily: F.display, fontSize: 22, color: '#fff' },
  startArrow: { fontFamily: F.bodyBold, fontSize: 34, color: '#fff', marginTop: -4 },
  fixedView: { flex: 1, paddingTop: 12, paddingBottom: 10, gap: 12 },
  chatFill: { flex: 1 },
  noGrow: { flexGrow: 0, flexShrink: 0 },
  chatInnerFill: { flexGrow: 1, justifyContent: 'flex-end' },
  view: { paddingHorizontal: 18, paddingTop: 20, paddingBottom: 124, gap: 20, maxWidth: 440, width: '100%', alignSelf: 'center' },
  head: { gap: 6 },
  stack: { gap: 10 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  between: { justifyContent: 'space-between' },
  grow: { flex: 1, minWidth: 0 },
  iconLine: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  eyebrow: { fontFamily: F.bodyBold, fontSize: 12, letterSpacing: 1.4, textTransform: 'uppercase', color: C.muted },
  h1: { fontFamily: F.display, fontSize: 32, lineHeight: 35, letterSpacing: -0.5, color: C.fg },
  h2: { fontFamily: F.displayBold, fontSize: 19, letterSpacing: -0.2, color: C.fg },
  title: { fontFamily: F.bodyBold, fontSize: 17, color: C.fg },
  body: { fontFamily: F.body, fontSize: 16, color: C.fg },
  strongText: { fontFamily: F.bodyBold, fontSize: 16, color: C.fg },
  muted: { fontFamily: F.body, fontSize: 16, lineHeight: 22, color: C.muted },
  small: { fontSize: 14, lineHeight: 20 },
  card: { backgroundColor: C.surface, borderRadius: 18, paddingVertical: 14, paddingHorizontal: 16, gap: 10, borderWidth: 2, borderColor: 'transparent' },
  lead: { borderColor: C.accent },
  avatars: { flexDirection: 'row', flexWrap: 'wrap', gap: 4 },
  plannedBox: { paddingTop: 18, borderTopWidth: 1, borderTopColor: C.line },
  about: { fontFamily: F.body, fontSize: 15, lineHeight: 21, color: C.fg },
  banner: { gap: 10, borderColor: C.thinking, borderWidth: 1.5 },
  bannerTag: { fontFamily: F.bodyBold, fontSize: 12, letterSpacing: 1.2, color: C.thinking, marginBottom: 2 },
  linkRow: { flexDirection: 'row', alignItems: 'center', gap: 4, alignSelf: 'flex-start', minHeight: 32 },
  linkText: { fontFamily: F.body, fontSize: 14, color: C.muted, textDecorationLine: 'underline' },
  field: { gap: 8 },
  label: { fontFamily: F.bodyMid, fontSize: 16, color: C.fg },
  input: { height: 52, borderRadius: 14, borderWidth: 1, borderColor: C.line, backgroundColor: C.surface, paddingHorizontal: 16, color: C.fg, fontFamily: F.body, fontSize: 16 },

  pickRow: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  picked: { borderColor: C.accent },
  pickBox: { width: 28, height: 28, borderRadius: 8, borderWidth: 2, borderColor: C.line, alignItems: 'center', justifyContent: 'center' },
  pickBoxOn: { backgroundColor: C.accent, borderColor: C.accent },

  round: { width: 44, height: 44, borderRadius: 22, borderWidth: 1, borderColor: C.line, backgroundColor: C.surface, alignItems: 'center', justifyContent: 'center' },
  roundOn: { backgroundColor: C.on, borderColor: C.on },

  bar: { flex: 1, height: 8, borderRadius: 4, backgroundColor: C.line, overflow: 'hidden' },
  barFill: { height: '100%', borderRadius: 4, backgroundColor: C.muted },

  tlRow: { flexDirection: 'row', gap: 10 },
  tlRail: { alignItems: 'center', width: 36 },
  tlLine: { flex: 1, width: 2, marginVertical: 2, backgroundColor: C.line },
  tlCard: { flex: 1, gap: 8, marginBottom: 10, padding: 12, borderRadius: 18, borderWidth: 1, borderColor: C.line, backgroundColor: C.surface },
  tlTime: { fontFamily: F.bodyBold, fontSize: 13, color: C.fg, paddingHorizontal: 8 },
  stopNum: { width: 34, height: 34, borderRadius: 17, backgroundColor: C.accent, borderWidth: 3, borderColor: '#0B0B0D', alignItems: 'center', justifyContent: 'center', shadowColor: '#fff', shadowOpacity: 0.5, shadowRadius: 7, shadowOffset: { width: 0, height: 0 } },
  stopNumDone: { backgroundColor: C.surface2, borderColor: C.line, shadowOpacity: 0 },
  stopNumText: { fontFamily: F.display, fontSize: 16, color: C.accentInk },
  doneTitle: { color: C.muted, textDecorationLine: 'line-through' },

  chat: { maxHeight: 440, minHeight: 80 },
  calLink: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, minHeight: 36, borderRadius: 18, backgroundColor: C.surface2, borderWidth: 1, borderColor: C.line },
  calLinkText: { fontFamily: F.bodyBold, fontSize: 13, color: C.fg },
  typingRow: { alignItems: 'center', gap: 8, paddingLeft: 4, paddingTop: 2 },
  quickRow: { gap: 8, paddingVertical: 2, paddingRight: 8 },
  quick: { paddingHorizontal: 14, minHeight: 40, justifyContent: 'center', borderRadius: 20, backgroundColor: C.surface2, borderWidth: 1, borderColor: C.line },
  quickDown: { opacity: 0.6 },
  quickText: { fontFamily: F.bodyMid, fontSize: 14, color: C.fg },
  chatInner: { gap: 14, paddingVertical: 4 },
  msgRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 10, maxWidth: '88%' },
  msgRowMe: { alignSelf: 'flex-end' },
  msgWrap: { gap: 4, minWidth: 0, flexShrink: 1 },
  who: { fontFamily: F.body, fontSize: 14, color: C.muted, paddingLeft: 2 },
  msg: { alignSelf: 'flex-start', paddingTop: 10, paddingHorizontal: 14, paddingBottom: 7, borderRadius: 18 },
  msgThem: { backgroundColor: C.surface2, borderBottomLeftRadius: 6 },
  msgMe: { backgroundColor: C.accent, borderBottomRightRadius: 6 },
  msgText: { fontFamily: F.body, fontSize: 16, color: C.fg },
  when: { marginTop: 3, fontFamily: F.body, fontSize: 12, color: C.whenText },
  acts: { flexDirection: 'row', alignItems: 'center', gap: 14, flexWrap: 'wrap' },
  linkBtn: { minHeight: 32, paddingVertical: 4, justifyContent: 'center' },
  linkBtnText: { fontFamily: F.body, fontSize: 12, color: C.muted, textDecorationLine: 'underline' },
  chatForm: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  chatInput: { flex: 1, minWidth: 0, height: 50, borderRadius: 25, borderWidth: 1, borderColor: C.line, backgroundColor: C.surface, paddingHorizontal: 18, color: C.fg, fontFamily: F.body, fontSize: 16 },
  send: { width: 50, height: 50, borderRadius: 25, backgroundColor: C.accent, alignItems: 'center', justifyContent: 'center' },
  sendOff: { backgroundColor: C.surface2 }
}));
