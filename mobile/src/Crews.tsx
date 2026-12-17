// Crews and besties, and the free time you share with them (migration 0031_crews). Opened from the You page
// (or the link on Home). Sharing is opt-in and only ever with a crew or a bestie, never with all your friends,
// and it holds no places or calendar details: you tick Morning, Arvo or Night by hand. Every tap calls a
// database function (crews_state, set_free, set_share_settings, plan_catch_up and so on), and the database
// decides who may see what. Plain Views only, no shadows and no gradients, so it looks the same on every phone.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import {
  loadCatchUps, loadCrews, loadFreeTime,
  type Bestie, type CatchUp, type Crew, type CrewsState, type FreeTime, type ShareSettings
} from './api';
import Icon from './Icon';
import { useOnShow } from './Shown';
import { Button, Face, Toast, usePullRefresh } from './Parts';
import { newDraft, openPlanner } from './plans';
import { rpc, type ApiError } from './session';
import type { Frendzy } from './useFrendzy';
import { C, COLOURS, F, HANGOUTS, PART_NAMES, fmtDay, fmtSlot, first, slotStart, themed } from './theme';

const PARTS = ['morning', 'arvo', 'night'];
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const HANGOUT_NAME: Record<string, string> = Object.fromEntries(HANGOUTS);

/* ---------- suggestion cards (also shown on Home) ---------- */
// "Friday night works for The Girls. 4 of 5 are free." with Plan it, which makes a planned sesh (migration 0025)
// invited to the crew. Nothing shows when nothing is on or the database is older than the feature.
export function CatchUpCards({ f, onPlanned }: { f: Frendzy; onPlanned?: () => void }) {
  const [list, setList] = useState<CatchUp[]>([]);
  const [busy, setBusy] = useState('');
  const alive = useRef(true);
  const load = useCallback(() => { loadCatchUps().then((l) => { if (alive.current) setList(l); }); }, []);
  useEffect(() => {
    alive.current = true;
    load();
    const timer = setInterval(load, 30000);
    return () => { alive.current = false; clearInterval(timer); };
  }, [load]);
  useOnShow(load);   // and again whenever Home comes back on screen (after setting free time in Crews, say)
  if (!list.length) return null;
  const key = (c: CatchUp) => c.target + c.day + c.part;
  const plan = (c: CatchUp) => {
    if (busy) return;
    setBusy(key(c));
    rpc('plan_catch_up', { p_kind: c.kind, p_target: c.target, p_day: c.day, p_part: c.part, p_at: slotStart(c.day, c.part).toISOString() }).then(() => {
      f.say('Planned for ' + fmtSlot(c.day, c.part).toLowerCase() + '. ' + (c.kind === 'crew' ? 'Your crew can say they are in.' : first(c.label) + ' can say they are in.'));
      f.refresh(); load();
      if (onPlanned) onPlanned();
    }, (e: ApiError) => { if (!e.signedOut) f.say(e.message); }).then(() => setBusy(''));
  };
  const notNow = (c: CatchUp) => {
    setList((l) => l.filter((x) => key(x) !== key(c)));
    rpc('dismiss_catch_up', { p_target: c.target, p_day: c.day, p_part: c.part }).then(() => {}, () => load());
  };
  return (
    <View style={styles.stack}>
      <Text style={styles.h2}>Catch-ups</Text>
      {list.map((c) => {
        const hang = c.hangouts && c.hangouts.length ? HANGOUT_NAME[c.hangouts[0]] || 'Catch up' : 'Catch up';
        return (
          <View key={key(c)} style={[styles.card, styles.cardOn]} testID={'catchup-' + c.day + '-' + c.part}>
            {c.kind === 'crew' ? (
              <>
                <Text style={styles.cardTitle}>{fmtSlot(c.day, c.part)} works for {c.label}.</Text>
                <Text style={[styles.muted, styles.small]}>{c.free} of {c.of} are free{c.names.length ? ': you, ' + c.names.map(first).join(', ') : ''}.</Text>
              </>
            ) : (
              <>
                <Text style={styles.cardTitle}>You and {first(c.label)} are both free {fmtSlot(c.day, c.part).toLowerCase()}.</Text>
                <Text style={[styles.muted, styles.small]}>{hang}?</Text>
              </>
            )}
            <View style={styles.row}>
              <Button small label="Plan it" disabled={!!busy} onPress={() => plan(c)} />
              <Button small ghost label="Not now" onPress={() => notNow(c)} />
            </View>
          </View>
        );
      })}
    </View>
  );
}

/* ---------- the screen ---------- */
type View_ = { t: 'main' } | { t: 'crew'; id: string } | { t: 'bestie'; id: string } | { t: 'free' };

export default function Crews({ f, onBack, onPlanned, onChat }: { f: Frendzy; onBack: () => void; onPlanned: () => void; onChat?: (crew: string) => void }) {
  const [data, setData] = useState<CrewsState | 'off' | null>(null);
  const [free, setFree] = useState<FreeTime | null>(null);
  const [view, setView] = useState<View_>({ t: 'main' });
  const alive = useRef(true);
  const reload = useCallback(() => Promise.all([loadCrews(), loadFreeTime()]).then(([c, ft]) => {
    if (!alive.current) return;
    setData(c); setFree(ft);
  }), []);
  useEffect(() => {
    alive.current = true;
    reload();
    const timer = setInterval(reload, 15000);
    return () => { alive.current = false; clearInterval(timer); };
  }, [reload]);
  const pull = usePullRefresh(reload);   // pull down to read crews and free times again

  // A tap that calls a database function, says the result and reads everything again.
  const run = useCallback((fn: string, args: Record<string, unknown>, okMsg?: string): Promise<any> =>
    rpc(fn, args).then((r) => { if (okMsg) f.say(okMsg); return reload().then(() => r); },
      (e: ApiError) => { if (!e.signedOut) f.say(e.message); return null; }), [f, reload]);

  // Back goes up one level: crew or free time to the list, the list to You.
  const back = () => { if (view.t === 'main') onBack(); else setView({ t: 'main' }); };
  const title = view.t === 'free' ? 'When you are free' : view.t === 'crew' ? 'Crew' : view.t === 'bestie' ? 'Bestie' : 'Your people';
  const crew = data && data !== 'off' && view.t === 'crew' ? data.crews.find((c) => c.id === view.id) : undefined;
  const bestie = data && data !== 'off' && view.t === 'bestie' ? data.besties.find((b) => b.id === view.id) : undefined;

  return (
    <View style={styles.fill}>
      <View style={styles.top}>
        <Pressable onPress={back} accessibilityRole="button" accessibilityLabel="Back" style={styles.backBtn} testID="crews-back">
          <Icon name="back" size={22} colour={C.fg} />
        </Pressable>
        <Text style={[styles.h1, styles.grow]} numberOfLines={1} accessibilityRole="header">{view.t === 'crew' && crew ? crew.name : view.t === 'bestie' && bestie ? bestie.name : title}</Text>
      </View>
      <KeyboardAvoidingView style={styles.fill} behavior="padding">
        <ScrollView style={styles.fill} contentContainerStyle={styles.view} keyboardShouldPersistTaps="handled" refreshControl={pull}>
          {data === null ? <Text style={styles.muted}>Loading...</Text>
            : data === 'off' ? (
              <View style={styles.card}>
                <Text style={styles.cardTitle}>Not switched on yet</Text>
                <Text style={[styles.muted, styles.small]}>Crews and besties need a database update. Ask whoever runs Cruzy to run 0031_crews in Supabase.</Text>
              </View>
            ) : view.t === 'free' ? <FreeGrid free={free} setFree={setFree} say={f.say} />
            : view.t === 'crew' ? (crew ? <CrewView f={f} crew={crew} run={run} onGone={() => setView({ t: 'main' })} onPlan={onPlanned} onChat={onChat} /> : <Text style={styles.muted}>That crew is gone.</Text>)
            : view.t === 'bestie' ? (bestie ? <BestieView bestie={bestie} run={run} onGone={() => setView({ t: 'main' })} onPlan={onPlanned} /> : <Text style={styles.muted}>That bestie is gone.</Text>)
            : <Main f={f} data={data} free={free} run={run} open={setView} onPlanned={onPlanned} />}
        </ScrollView>
      </KeyboardAvoidingView>
      <Toast text={f.toast} />
    </View>
  );
}

type Run = (fn: string, args: Record<string, unknown>, okMsg?: string) => Promise<any>;

function Main({ f, data, free, run, open, onPlanned }: { f: Frendzy; data: CrewsState; free: FreeTime | null; run: Run; open: (v: View_) => void; onPlanned: () => void }) {
  const friends = (f.state && f.state.friends) || [];
  const meId = f.state && f.state.me ? f.state.me.id : '';
  const [adding, setAdding] = useState(false);
  const [making, setMaking] = useState(false);
  const [how, setHow] = useState(false);
  const [name, setName] = useState('');
  const nick = useNicknames();
  const crews = data.crews.filter((c) => c.state === 'member');
  const crewInvites = data.crews.filter((c) => c.state === 'invited');
  const besties = data.besties.filter((b) => b.state === 'accepted');
  const bestieAsks = data.besties.filter((b) => b.state === 'in');
  const bestieSent = data.besties.filter((b) => b.state === 'out');
  const taken = new Set(data.besties.map((b) => b.id));
  const colourOf = (id: string) => { const fr = friends.find((x) => x.id === id); return fr && fr.colour !== 'off' ? COLOURS[fr.colour] : C.line; }; // red never shown
  const freeLine = free ? free.days.filter((d) => d.free.length).slice(0, 3).map((d) => d.free.map((p) => fmtSlot(d.day, p)).join(', ')).join(', ') : '';

  return (
    <>
      <Pressable onPress={() => setHow((h) => !h)} accessibilityRole="button" style={styles.privacy}>
        <Icon name="lock" size={14} colour={C.muted} />
        <Text style={[styles.muted, styles.small, styles.grow]}>Only your crews and besties see your free time. <Text style={styles.link}>{how ? 'Hide' : 'How it works'}</Text></Text>
      </Pressable>
      {how ? <Text style={[styles.muted, styles.small]}>It's off until you switch it on, one crew or bestie at a time. Other friends never see it, and no places or calendar details are shared. Cruzy only suggests a catch-up when everyone in it has switched sharing on.</Text> : null}

      {crewInvites.length || bestieAsks.length ? (
        <View style={styles.stack}>
          {crewInvites.map((c) => (
            <View key={c.id} style={[styles.card, styles.cardOn]}>
              <Text style={styles.body}><Text style={styles.strong}>{first(c.invited_by)}</Text> invited you to <Text style={styles.strong}>{c.name}</Text></Text>
              <View style={styles.row}>
                <Button small label="Join" onPress={() => run('answer_crew_invite', { p_crew: c.id, p_accept: true }, 'You joined ' + c.name + '. Nothing is shared until you switch it on.')} />
                <Button small ghost label="No thanks" onPress={() => run('answer_crew_invite', { p_crew: c.id, p_accept: false })} />
              </View>
            </View>
          ))}
          {bestieAsks.map((b) => (
            <View key={b.id} style={[styles.card, styles.cardOn]}>
              <View style={styles.row}>
                <Face id={b.id} name={b.name} photos={f.photos} size={40} font={14} />
                <Text style={[styles.body, styles.grow]}><Text style={styles.strong}>{first(b.name)}</Text> wants you as a bestie</Text>
              </View>
              <View style={styles.row}>
                <Button small label="Say yes" onPress={() => run('answer_bestie', { p_user: b.id, p_accept: true }, 'You and ' + first(b.name) + ' are besties. Nothing is shared until you switch it on.')} />
                <Button small ghost label="No thanks" onPress={() => run('answer_bestie', { p_user: b.id, p_accept: false })} />
              </View>
            </View>
          ))}
        </View>
      ) : null}

      <View style={styles.card}>
        <View style={[styles.row, styles.between]}>
          <Text style={styles.cap}>Besties · {besties.length} of 5</Text>
          {data.besties.length < 5 && friends.length ? <Pressable onPress={() => setAdding((a) => !a)} accessibilityRole="button"><Text style={styles.link}>{adding ? 'Cancel' : '+ Add'}</Text></Pressable> : null}
        </View>
        {besties.length || bestieSent.length ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.faceRow}>
            {besties.map((b) => (
              <Pressable key={b.id} onPress={() => open({ t: 'bestie', id: b.id })} style={styles.bestie} accessibilityRole="button" accessibilityLabel={b.name} testID={'bestie-' + b.name}>
                <View style={[styles.ring, { borderColor: colourOf(b.id) }]}><Face id={b.id} name={b.name} photos={f.photos} size={54} font={18} /></View>
                <Text style={styles.bestieName} numberOfLines={1}>{first(b.name)}</Text>
                <Text style={[styles.muted, styles.tiny]} numberOfLines={1}>{nick[b.id] ? '"' + nick[b.id] + '"' : b.settings.share === 'off' ? 'not sharing' : 'sharing'}</Text>
              </Pressable>
            ))}
            {bestieSent.map((b) => (
              <Pressable key={b.id} onPress={() => run('remove_bestie', { p_user: b.id }, 'Cancelled.')} style={[styles.bestie, { opacity: 0.6 }]} accessibilityRole="button" accessibilityLabel={'Cancel asking ' + b.name}>
                <View style={[styles.ring, { borderColor: C.line }]}><Face id={b.id} name={b.name} photos={f.photos} size={54} font={18} /></View>
                <Text style={styles.bestieName} numberOfLines={1}>{first(b.name)}</Text>
                <Text style={[styles.muted, styles.tiny]}>asked · tap to cancel</Text>
              </Pressable>
            ))}
          </ScrollView>
        ) : <Text style={[styles.muted, styles.small]}>A bestie is one friend you share free time with, one to one. You both have to say yes.</Text>}
        {adding ? (
          <View style={[styles.row, styles.wrapRow]}>
            {friends.filter((fr) => !taken.has(fr.id)).map((fr) => (
              <Pressable key={fr.id} onPress={() => { setAdding(false); run('request_bestie', { p_user: fr.id }, 'Asked ' + first(fr.name) + ' to be your bestie.'); }} style={styles.pickFace} accessibilityRole="button" accessibilityLabel={'Ask ' + fr.name}>
                <Face id={fr.id} name={fr.name} photos={f.photos} size={40} font={14} />
                <Text style={styles.tiny} numberOfLines={1}>{first(fr.name)}</Text>
              </Pressable>
            ))}
            {!friends.filter((fr) => !taken.has(fr.id)).length ? <Text style={[styles.muted, styles.small]}>All your friends are already besties or waiting.</Text> : null}
          </View>
        ) : null}
      </View>

      <View style={styles.stack}>
        <Text style={styles.cap}>Crews · {crews.length} of 10</Text>
        {crews.map((c) => {
          const people = c.members.filter((m) => m.state === 'member');
          const others = people.filter((m) => m.id !== meId);
          return (
            <Pressable key={c.id} onPress={() => open({ t: 'crew', id: c.id })} style={styles.crewCard} accessibilityRole="button" accessibilityLabel={c.name} testID={'crew-' + c.name}>
              <View style={styles.stackFaces}>
                {others.slice(0, 3).map((m, i) => <View key={m.id} style={[styles.stackFace, i ? { marginLeft: -12 } : null]}><Face id={m.id} name={m.name} photos={f.photos} size={34} font={12} /></View>)}
              </View>
              <View style={styles.grow}>
                <Text style={styles.cardTitle} numberOfLines={1}>{c.name}</Text>
                <Text style={[styles.muted, styles.small]} numberOfLines={1}>{people.length} people · {c.settings.share === 'off' ? 'not sharing' : 'sharing free time'}</Text>
              </View>
              <Pressable onPress={() => { openPlanner(newDraft({ name: c.name + ' catch-up', who: { kind: 'crew', id: c.id, label: c.name, members: others.map((m) => m.id) } })); onPlanned(); }}
                style={styles.planBtn} accessibilityRole="button" accessibilityLabel={'Plan with ' + c.name}>
                <Text style={styles.planText}>Plan</Text>
              </Pressable>
            </Pressable>
          );
        })}
        {making ? (
          <View style={styles.card}>
            <Text style={styles.cap}>Name your crew</Text>
            <TextInput style={styles.input} value={name} onChangeText={setName} placeholder="The Girls, Footy boys..." placeholderTextColor={C.muted}
              maxLength={30} accessibilityLabel="Crew name" onSubmitEditing={() => make()} autoFocus />
            <View style={styles.row}>
              <Button small label="Make crew" disabled={!name.trim() || crews.length >= 10} onPress={() => make()} />
              <Button small ghost label="Cancel" onPress={() => { setMaking(false); setName(''); }} />
            </View>
          </View>
        ) : crews.length < 10 ? (
          <Pressable onPress={() => setMaking(true)} style={styles.newCrew} accessibilityRole="button" testID="new-crew">
            <View style={styles.plus}><Icon name="plus" size={18} colour={C.accentInk} /></View>
            <View style={styles.grow}><Text style={styles.cardTitle}>New crew</Text><Text style={[styles.muted, styles.small]}>Up to 15 friends. Everyone has to accept.</Text></View>
          </Pressable>
        ) : null}
      </View>

      <Pressable onPress={() => open({ t: 'free' })} style={styles.crewCard} accessibilityRole="button" testID="open-free">
        <View style={styles.grow}>
          <Text style={styles.cardTitle}>When you're free</Text>
          <Text style={[styles.muted, styles.small]} numberOfLines={1}>{freeLine || 'Nothing ticked yet'}</Text>
        </View>
        <Text style={styles.link}>Edit</Text>
      </Pressable>

      <CatchUpCards f={f} onPlanned={onPlanned} />
    </>
  );

  function make() {
    const nm = name.trim();
    if (!nm) return;
    run('make_crew', { p_name: nm }, nm + ' is made. Now invite your friends.').then((r) => {
      if (r && r.id) { setName(''); setMaking(false); open({ t: 'crew', id: r.id }); }
    });
  }
}

// What you call each friend (0056_nicknames), if that's switched on. Only you see it.
function useNicknames(): Record<string, string> {
  const [n, setN] = useState<Record<string, string>>({});
  useEffect(() => { rpc('my_nicknames', {}).then((r: any) => { if (r && r.given) setN(r.given); }, () => {}); }, []);
  return n;
}

function shareHint(s: ShareSettings): string {
  return s.share === 'exact' ? 'sharing exact times' : s.share === 'week' ? 'sharing free this week' : 'not sharing';
}

/* ---------- one crew ---------- */
function CrewView({ f, crew, run, onGone, onPlan, onChat }: { f: Frendzy; crew: Crew; run: Run; onGone: () => void; onPlan: () => void; onChat?: (crew: string) => void }) {
  const friends = (f.state && f.state.friends) || [];
  const [confirm, setConfirm] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [rename, setRename] = useState('');
  const inCrew = new Set(crew.members.map((m) => m.id));
  const candidates = friends.filter((fr) => !inCrew.has(fr.id));
  const people = crew.members.filter((m) => m.state === 'member');
  const asked = crew.members.filter((m) => m.state === 'invited');

  const others = people.filter((m) => m.id !== f.state?.me?.id).map((m) => m.id);
  return (
    <>
      {onChat ? <Button ghost icon="chat" label="Crew chat" onPress={() => onChat(crew.id)} testID="crew-open-chat" /> : null}
      <Button label={'Plan something with ' + crew.name} onPress={() => { openPlanner(newDraft({ name: crew.name + ' catch-up', who: { kind: 'crew', id: crew.id, label: crew.name, members: others } })); onPlan(); }} />
      <View style={styles.stack}>
        <View style={[styles.row, styles.between]}>
          <Text style={styles.h2}>People</Text>
          <Text style={[styles.muted, styles.small]}>{crew.members.length} of 15</Text>
        </View>
        {people.map((m) => (
          <View key={m.id} style={[styles.row, styles.wrapRow]}>
            <View style={styles.grow}>
              <Text style={styles.body}>{m.name}{m.id === f.state?.me?.id ? ' (you)' : ''}</Text>
              {m.week === true ? <Text style={[styles.muted, styles.small]}>Free sometime this week</Text> : m.week === false ? <Text style={[styles.muted, styles.small]}>Not free this week</Text> : null}
            </View>
            {crew.mine && m.id !== f.state?.me?.id ? <Button small ghost label="Remove" onPress={() => run('remove_from_crew', { p_crew: crew.id, p_user: m.id }, first(m.name) + ' is out of the crew.')} /> : null}
          </View>
        ))}
        {asked.map((m) => (
          <View key={m.id} style={styles.row}>
            <View style={styles.grow}>
              <Text style={styles.body}>{m.name}</Text>
              <Text style={[styles.muted, styles.small]}>Invited, waiting for them to join</Text>
            </View>
            {crew.mine ? <Button small ghost label="Cancel" onPress={() => run('remove_from_crew', { p_crew: crew.id, p_user: m.id })} /> : null}
          </View>
        ))}
        {crew.mine ? (
          picking ? (
            <View style={styles.card}>
              <Text style={styles.label}>Invite friends</Text>
              <View style={[styles.row, styles.wrapRow]}>
                {candidates.map((fr) => {
                  const on = picked.includes(fr.id);
                  return <Button key={fr.id} small ghost={!on} pressed={on} label={fr.name} onPress={() => setPicked((p) => (on ? p.filter((x) => x !== fr.id) : [...p, fr.id]))} />;
                })}
              </View>
              {!candidates.length ? <Text style={[styles.muted, styles.small]}>Everyone you know is already in.</Text> : null}
              <View style={styles.row}>
                <Button small label={picked.length ? 'Invite ' + picked.length : 'Invite'} disabled={!picked.length}
                  onPress={() => { const who = picked; setPicked([]); setPicking(false); run('invite_to_crew', { p_crew: crew.id, p_users: who }, 'Invited. They are in once they accept.'); }} />
                <Button small ghost label="Cancel" onPress={() => { setPicking(false); setPicked([]); }} />
              </View>
            </View>
          ) : <View style={styles.start}><Button small ghost label="Invite friends" disabled={crew.members.length >= 15} onPress={() => setPicking(true)} /></View>
        ) : null}
      </View>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>What you share with {crew.name}</Text>
        <Settings settings={crew.settings} onChange={(s) => run('set_share_settings', args('crew', crew.id, s))} />
      </View>

      {crew.mine ? (
        <View style={styles.card}>
          <Text style={styles.label}>Rename the crew</Text>
          <View style={styles.row}>
            <TextInput style={[styles.input, styles.grow]} value={rename} onChangeText={setRename} placeholder={crew.name} placeholderTextColor={C.muted} maxLength={30} accessibilityLabel="New crew name" />
            <Button small ghost label="Rename" disabled={!rename.trim()} onPress={() => { const nm = rename.trim(); setRename(''); run('rename_crew', { p_crew: crew.id, p_name: nm }, 'Renamed.'); }} />
          </View>
        </View>
      ) : null}

      <View style={styles.card}>
        {confirm === 'leave' ? (
          <>
            <Text style={styles.body}>Leave {crew.name}? You stop sharing with it straight away, and nobody is told.</Text>
            <View style={styles.row}>
              <Button small label="Leave" colour={C.off} ink onPress={() => run('leave_crew', { p_crew: crew.id }, 'You left ' + crew.name + '.').then(onGone)} />
              <Button small ghost label="Stay" onPress={() => setConfirm(null)} />
            </View>
          </>
        ) : confirm === 'delete' ? (
          <>
            <Text style={styles.error}>Delete {crew.name} for everyone?</Text>
            <View style={styles.row}>
              <Button small label="Delete crew" colour={C.off} ink onPress={() => run('delete_crew', { p_crew: crew.id }, 'Crew deleted.').then(onGone)} />
              <Button small ghost label="Keep it" onPress={() => setConfirm(null)} />
            </View>
          </>
        ) : (
          <View style={[styles.row, styles.wrapRow]}>
            <Button small ghost label="Leave crew" onPress={() => setConfirm('leave')} />
            {crew.mine ? <Button small ghost label="Delete crew" onPress={() => setConfirm('delete')} /> : null}
          </View>
        )}
      </View>
    </>
  );
}

/* ---------- one bestie ---------- */
function BestieView({ bestie, run, onGone, onPlan }: { bestie: Bestie; run: Run; onGone: () => void; onPlan: () => void }) {
  const [confirm, setConfirm] = useState(false);
  return (
    <>
      <Button label={'Plan something with ' + first(bestie.name)} onPress={() => { openPlanner(newDraft({ name: 'Catch-up with ' + first(bestie.name), who: { kind: 'bestie', id: bestie.id, label: bestie.name, members: [bestie.id] } })); onPlan(); }} />
      {bestie.week === true ? <Text style={styles.muted}>{first(bestie.name)} is free sometime this week.</Text>
        : bestie.week === false ? <Text style={styles.muted}>{first(bestie.name)} is not free this week.</Text> : null}
      <View style={styles.card}>
        <Text style={styles.cardTitle}>What you share with {first(bestie.name)}</Text>
        <Settings settings={bestie.settings} bestie onChange={(s) => run('set_share_settings', args('bestie', bestie.id, s))} />
      </View>
      <View style={styles.card}>
        {confirm ? (
          <>
            <Text style={styles.body}>Stop being besties with {first(bestie.name)}? You stop sharing straight away, and nobody is told.</Text>
            <View style={styles.row}>
              <Button small label="Remove bestie" colour={C.off} ink onPress={() => run('remove_bestie', { p_user: bestie.id }, 'Removed.').then(onGone)} />
              <Button small ghost label="Keep" onPress={() => setConfirm(false)} />
            </View>
          </>
        ) : <View style={styles.start}><Button small ghost label="Remove bestie" onPress={() => setConfirm(true)} /></View>}
      </View>
    </>
  );
}

function args(kind: string, target: string, s: ShareSettings): Record<string, unknown> {
  return { p_kind: kind, p_target: target, p_share: s.share, p_hangouts: s.hangouts, p_suggest: s.suggest, p_min: s.min, p_quiet: s.quiet };
}

// The sharing settings, the same for a crew and a bestie. Each tap saves straight away.
function Settings({ settings, onChange: save, bestie }: { settings: ShareSettings; onChange: (s: ShareSettings) => Promise<unknown> | void; bestie?: boolean }) {
  // The taps show straight away and each one sends the whole set of settings, so two quick taps never undo each
  // other. What the database sends back replaces them once nothing is waiting to be saved.
  const [s, setS] = useState(settings);
  const waiting = useRef(0);
  const sent = JSON.stringify(settings);
  useEffect(() => { if (!waiting.current) setS(settings); }, [sent]);   // eslint-disable-line react-hooks/exhaustive-deps
  const onChange = (next: ShareSettings) => {
    setS(next);
    waiting.current += 1;
    Promise.resolve(save(next)).then(() => { waiting.current -= 1; if (!waiting.current) setS(settingsRef.current); }, () => { waiting.current -= 1; });
  };
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const toggle = (list: number[] | string[], v: number | string) => ((list as any[]).includes(v) ? (list as any[]).filter((x) => x !== v) : [...(list as any[]), v]);
  return (
    <View style={styles.stack12}>
      <View style={styles.field}>
        <Text style={styles.label}>Share my free time</Text>
        <View style={[styles.row, styles.wrapRow]}>
          {([['off', 'Off'], ['week', 'Free this week'], ['exact', 'Exact times']] as const).map(([v, label]) => (
            <Button key={v} small ghost={s.share !== v} pressed={s.share === v} label={label} onPress={() => onChange({ ...s, share: v })} />
          ))}
        </View>
        <Text style={[styles.muted, styles.small]}>
          {s.share === 'off' ? 'Nothing is shared.' : s.share === 'week' ? 'They only see whether you are free sometime this week, not when.' : 'They see you are free for the days and times you tick. Suggestions need exact times from both sides.'}
        </Text>
      </View>
      <View style={styles.field}>
        <Text style={styles.label}>What we do together</Text>
        <View style={[styles.row, styles.wrapRow]}>
          {HANGOUTS.map(([v, label]) => {
            const on = s.hangouts.includes(v);
            return <Button key={v} small ghost={!on} pressed={on} label={label} onPress={() => onChange({ ...s, hangouts: toggle(s.hangouts, v) as string[] })} />;
          })}
        </View>
      </View>
      <View style={styles.field}>
        <Text style={styles.label}>Suggest catch-ups</Text>
        <View style={[styles.row, styles.wrapRow]}>
          {([['off', 'Off'], ['weekly', 'Once a week'], ['enough', 'Whenever enough are free']] as const).map(([v, label]) => (
            <Button key={v} small ghost={s.suggest !== v} pressed={s.suggest === v} label={label} onPress={() => onChange({ ...s, suggest: v })} />
          ))}
        </View>
        {s.suggest !== 'off' && s.share !== 'exact' ? <Text style={styles.error}>Suggestions need you to share exact times.</Text> : null}
      </View>
      {bestie ? null : (
        <View style={styles.field}>
          <Text style={styles.label}>How many of us are needed</Text>
          <View style={styles.row}>
            <Button small ghost label="-" disabled={s.min <= 2} onPress={() => onChange({ ...s, min: s.min - 1 })} />
            <Text style={[styles.body, styles.strong]} testID="min-free">At least {s.min} of us</Text>
            <Button small ghost label="+" disabled={s.min >= 15} onPress={() => onChange({ ...s, min: s.min + 1 })} />
          </View>
        </View>
      )}
      <View style={styles.field}>
        <Text style={styles.label}>Quiet days</Text>
        <View style={[styles.row, styles.wrapRow]}>
          {WEEKDAYS.map((d, i) => {
            const on = s.quiet.includes(i);
            return <Button key={d} small ghost={!on} pressed={on} label={d} onPress={() => onChange({ ...s, quiet: toggle(s.quiet, i) as number[] })} />;
          })}
        </View>
        <Text style={[styles.muted, styles.small]}>Cruzy never suggests a catch-up on these days.</Text>
      </View>
    </View>
  );
}

/* ---------- when I'm free ---------- */
// A calendar like Your plans (Sarah, 2026-11-30): tap one or more dates, then Morning, Arvo or Night. Free only, never
// "busy". Taps light up at once and are saved in the background, so the screen never waits on the database.
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const iso = (d: Date) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
const fromIso = (s: string) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
function FreeGrid({ free, setFree, say }: { free: FreeTime | null; setFree: (f: FreeTime) => void; say: (m: string) => void }) {
  const [local, setLocal] = useState<Record<string, boolean>>({});
  const [pattern, setPattern] = useState<string[] | null>(null);
  const [sel, setSel] = useState<string[]>([]);
  const [month, setMonth] = useState<Date | null>(null);
  const [repeat, setRepeat] = useState(false);
  const pending = useRef(0);
  const swipe = useRef<number | null>(null);
  if (!free) return <Text style={styles.muted}>Loading...</Text>;
  const today = fromIso(free.today);
  const shown = month || new Date(today.getFullYear(), today.getMonth(), 1);
  const byDay: Record<string, string[]> = {};
  free.days.forEach((d) => { byDay[d.day] = d.free; });
  const lastDay = free.days.length ? free.days[free.days.length - 1].day : free.today;
  const pat = pattern || free.pattern;
  const isOn = (day: string, part: string) => (day + part in local ? local[day + part] : (byDay[day] || []).includes(part));
  // Save in the background; the newest answer from the database replaces the ticks once nothing is still on its way.
  const save = (fn: string, args: Record<string, unknown>) => {
    pending.current += 1;
    return rpc<any>(fn, args).then((r) => {
      pending.current -= 1;
      if (!pending.current && r && Array.isArray(r.days)) { setFree({ today: r.today, days: r.days, pattern: Array.isArray(r.pattern) ? r.pattern : [] }); setLocal({}); setPattern(null); }
    }, (e: ApiError) => { pending.current -= 1; if (!pending.current) { setLocal({}); setPattern(null); } if (!e.signedOut) say(e.message); });
  };
  const allOn = (part: string) => sel.length > 0 && sel.every((d) => isOn(d, part));
  const setPart = (part: string) => {
    const to = !allOn(part);
    setLocal((l) => { const n = { ...l }; sel.forEach((d) => { n[d + part] = to; }); return n; });
    sel.forEach((d) => save('set_free', { p_day: d, p_part: part, p_free: to }));
  };
  const flipUsual = (dow: number, part: string) => {
    const key = dow + ':' + part, next = pat.includes(key) ? pat.filter((p) => p !== key) : [...pat, key];
    setPattern(next);
    save('set_free_pattern', { p_pattern: next });
  };
  const notThisWeek = () => {
    const n: Record<string, boolean> = {};
    for (let i = 0; i < 7; i++) { const d = iso(new Date(today.getFullYear(), today.getMonth(), today.getDate() + i)); PARTS.forEach((p) => { n[d + p] = false; }); }
    setLocal((l) => ({ ...l, ...n }));
    save('busy_this_week', {});
  };
  const move = (k: number) => {
    const m = new Date(shown.getFullYear(), shown.getMonth() + k, 1);
    if (m < new Date(today.getFullYear(), today.getMonth(), 1) || m > fromIso(lastDay)) return;
    setMonth(m);
  };
  const cells: (Date | null)[] = [];
  for (let i = 0; i < (shown.getDay() + 6) % 7; i++) cells.push(null);
  const n = new Date(shown.getFullYear(), shown.getMonth() + 1, 0).getDate();
  for (let d = 1; d <= n; d++) cells.push(new Date(shown.getFullYear(), shown.getMonth(), d));
  while (cells.length % 7) cells.push(null);
  const tapDay = (d: string) => setSel((x) => (x.includes(d) ? x.filter((y) => y !== d) : [...x, d].sort()));
  const selName = sel.length === 1 ? fmtDay(sel[0]) : sel.length + ' days';
  return (
    <>
      <Text style={styles.muted}>Tap the days you're free, then Morning, Arvo or Night. Only crews and besties you switch it on for see it.</Text>
      <View style={[styles.card, { gap: 6 }]} onTouchStart={(e) => { swipe.current = e.nativeEvent.pageX; }}
        onTouchEnd={(e) => { const st = swipe.current; swipe.current = null; if (st === null) return; const dx = e.nativeEvent.pageX - st; if (Math.abs(dx) > 60) move(dx < 0 ? 1 : -1); }}>
        <View style={[styles.row, styles.between]}>
          <Pressable onPress={() => move(-1)} hitSlop={10} style={styles.navBtn} accessibilityRole="button" accessibilityLabel="Previous month"><Icon name="back" size={16} colour={C.fg} /></Pressable>
          <Text style={styles.cardTitle}>{MONTHS[shown.getMonth()] + ' ' + shown.getFullYear()}</Text>
          <Pressable onPress={() => move(1)} hitSlop={10} style={styles.navBtn} accessibilityRole="button" accessibilityLabel="Next month"><View style={{ transform: [{ scaleX: -1 }] }}><Icon name="back" size={16} colour={C.fg} /></View></Pressable>
        </View>
        <View style={styles.calRow}>{['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((w, i) => <Text key={i} style={styles.calHead}>{w}</Text>)}</View>
        {Array.from({ length: cells.length / 7 }, (_, r) => (
          <View key={r} style={styles.calRow}>
            {cells.slice(r * 7, r * 7 + 7).map((d, i) => {
              if (!d) return <View key={i} style={styles.calCell} />;
              const k = iso(d), open = k >= free.today && k <= lastDay, picked = sel.includes(k), isToday = k === free.today;
              return (
                <Pressable key={i} style={styles.calCell} disabled={!open} onPress={() => tapDay(k)} testID={'free-day-' + k}
                  accessibilityRole="button" accessibilityState={{ selected: picked, disabled: !open }} accessibilityLabel={fmtDay(k) + (PARTS.some((p) => isOn(k, p)) ? ', free' : '')}>
                  <View style={[styles.calDay, isToday && styles.calToday, picked && styles.calPicked]}>
                    <Text style={[styles.calNum, !open && { opacity: 0.35 }, picked && { color: C.accentInk }]}>{d.getDate()}</Text>
                  </View>
                  <View style={styles.calBars}>{PARTS.map((p) => <View key={p} style={[styles.calBar, open && isOn(k, p) && styles.calBarOn]} />)}</View>
                </Pressable>
              );
            })}
          </View>
        ))}
        <Text style={[styles.muted, styles.small]}>The three bars under a date are morning, arvo and night.</Text>
      </View>
      {sel.length ? (
        <View style={[styles.card, { gap: 10 }]}>
          <View style={[styles.row, styles.between]}>
            <Text style={styles.cardTitle}>Free on {selName}</Text>
            <Pressable onPress={() => setSel([])} hitSlop={8} accessibilityRole="button"><Text style={styles.link}>Done</Text></Pressable>
          </View>
          <View style={styles.row}>
            {PARTS.map((p) => {
              const lit = allOn(p);
              return (
                <Pressable key={p} style={[styles.slot, lit && styles.chipOn]} onPress={() => setPart(p)} accessibilityRole="button" accessibilityState={{ selected: lit }} testID={'free-part-' + p}>
                  <Text style={[styles.chipText, lit && styles.chipTextOn]}>{PART_NAMES[p]}</Text>
                </Pressable>
              );
            })}
          </View>
          {sel.length === 1 ? <Text style={[styles.muted, styles.small]}>Tip: tap more dates to set them all at once.</Text> : null}
        </View>
      ) : <Text style={[styles.muted, styles.small]}>Tap a date (or several) to mark when you're free.</Text>}
      <View style={styles.card}>
        <Pressable onPress={() => setRepeat((x) => !x)} style={[styles.row, styles.between]} accessibilityRole="button" accessibilityState={{ expanded: repeat }}>
          <View style={styles.grow}>
            <Text style={styles.cardTitle}>🔁 Free every week</Text>
            <Text style={[styles.muted, styles.small]}>{pat.length ? pat.length + ' times a week, filled in for you' : 'Usually free at the same times? Set it once'}</Text>
          </View>
          <View style={{ transform: [{ rotate: repeat ? '90deg' : '-90deg' }] }}><Icon name="back" size={16} colour={C.muted} /></View>
        </Pressable>
        {repeat ? PARTS.map((part) => (
          <View key={part} style={styles.usualRow}>
            <Text style={[styles.body, styles.partName]}>{PART_NAMES[part]}</Text>
            <View style={[styles.row, styles.wrapRow, styles.grow]}>
              {[1, 2, 3, 4, 5, 6, 0].map((i) => {
                const lit = pat.includes(i + ':' + part);
                return (
                  <Pressable key={i} style={[styles.chip, lit && styles.chipOn]} onPress={() => flipUsual(i, part)} accessibilityRole="button"
                    accessibilityLabel={'Free every ' + WEEKDAYS[i] + ' ' + part} accessibilityState={{ selected: lit }}>
                    <Text style={[styles.chipText, lit && styles.chipTextOn]}>{WEEKDAYS[i].slice(0, 2)}</Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        )) : null}
      </View>
      <View style={styles.start}><Button small ghost label="Not free this week" onPress={notThisWeek} /></View>
    </>
  );
}

const styles = themed(() => StyleSheet.create({
  fill: { flex: 1 },
  privacy: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  link: { fontFamily: F.bodyBold, fontSize: 13, color: C.fg, textDecorationLine: 'underline' },
  cap: { fontFamily: F.bodyBold, fontSize: 12, letterSpacing: 1, color: C.muted, textTransform: 'uppercase' },
  tiny: { fontFamily: F.body, fontSize: 11, color: C.muted },
  faceRow: { gap: 14, paddingRight: 8 },
  bestie: { width: 66, alignItems: 'center', gap: 3 },
  ring: { borderWidth: 2.5, borderRadius: 32, padding: 2 },
  bestieName: { fontFamily: F.bodyBold, fontSize: 12, color: C.fg },
  pickFace: { width: 60, alignItems: 'center', gap: 4 },
  crewCard: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: 20, borderWidth: 1, borderColor: C.line, backgroundColor: C.surface },
  stackFaces: { flexDirection: 'row', minWidth: 34 },
  stackFace: { borderWidth: 2, borderColor: C.bg, borderRadius: 19 },
  planBtn: { minHeight: 34, paddingHorizontal: 14, borderRadius: 17, backgroundColor: C.accent, alignItems: 'center', justifyContent: 'center' },
  planText: { fontFamily: F.bodyBold, fontSize: 13, color: C.accentInk },
  newCrew: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: 20, borderWidth: 1, borderStyle: 'dashed', borderColor: C.line },
  plus: { width: 34, height: 34, borderRadius: 17, backgroundColor: C.accent, alignItems: 'center', justifyContent: 'center' },
  top: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, paddingTop: 12, paddingBottom: 6, maxWidth: 440, width: '100%', alignSelf: 'center' },
  backBtn: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  view: { paddingHorizontal: 18, paddingTop: 12, paddingBottom: 124, gap: 20, maxWidth: 440, width: '100%', alignSelf: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  wrapRow: { flexWrap: 'wrap', rowGap: 8, columnGap: 8 },
  between: { justifyContent: 'space-between' },
  start: { flexDirection: 'row' },
  grow: { flex: 1, minWidth: 0 },
  stack: { gap: 10 },
  stack12: { gap: 16 },
  h1: { fontFamily: F.display, fontSize: 24, lineHeight: 28, letterSpacing: -0.5, color: C.fg },
  h2: { fontFamily: F.displayBold, fontSize: 19, letterSpacing: -0.2, color: C.fg },
  cardTitle: { fontFamily: F.displayBold, fontSize: 17, color: C.fg },
  body: { fontFamily: F.body, fontSize: 16, color: C.fg },
  strong: { fontFamily: F.bodyBold },
  muted: { fontFamily: F.body, fontSize: 16, lineHeight: 22, color: C.muted },
  small: { fontSize: 14, lineHeight: 20 },
  error: { fontFamily: F.bodyMid, fontSize: 14, color: C.off },
  label: { fontFamily: F.bodyMid, fontSize: 16, color: C.fg },
  field: { gap: 8 },
  card: { backgroundColor: C.surface, borderRadius: 20, padding: 14, gap: 10, borderWidth: 1, borderColor: C.line },
  cardOn: { borderColor: C.on },
  input: { height: 52, borderRadius: 14, borderWidth: 1, borderColor: C.line, backgroundColor: C.surface, paddingHorizontal: 16, color: C.fg, fontFamily: F.body, fontSize: 16 },
  listRow: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 56, paddingHorizontal: 16, paddingVertical: 8, borderRadius: 18, backgroundColor: C.surface },
  chevron: { width: 9, height: 9, borderRightWidth: 2, borderBottomWidth: 2, borderColor: C.muted, transform: [{ rotate: '-45deg' }] },
  usualRow: { gap: 6 },
  partName: { fontFamily: F.bodyMid },
  dayRow: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 52 },
  dayName: { width: 84, fontSize: 14 },
  slot: { flex: 1, minHeight: 44, borderRadius: 14, borderWidth: 1, borderColor: C.line, backgroundColor: C.surface, alignItems: 'center', justifyContent: 'center' },
  chip: { minWidth: 40, minHeight: 40, borderRadius: 12, borderWidth: 1, borderColor: C.line, backgroundColor: C.surface, alignItems: 'center', justifyContent: 'center' },
  chipOn: { backgroundColor: C.on, borderColor: C.on },
  chipText: { fontFamily: F.bodyBold, fontSize: 13, color: C.fg },
  chipTextOn: { color: C.ink },
  navBtn: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: C.surface2 },
  calRow: { flexDirection: 'row' },
  calHead: { flex: 1, textAlign: 'center', fontFamily: F.bodyBold, fontSize: 12, color: C.muted, paddingVertical: 4 },
  calCell: { flex: 1, alignItems: 'center', paddingVertical: 3, minHeight: 50 },
  calDay: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center' },
  calToday: { borderWidth: 1.5, borderColor: C.fg },
  calPicked: { backgroundColor: C.accent, borderWidth: 0 },
  calNum: { fontFamily: F.bodyBold, fontSize: 15, color: C.fg },
  calBars: { flexDirection: 'row', gap: 2, marginTop: 3 },
  calBar: { width: 7, height: 4, borderRadius: 2, backgroundColor: C.line },
  calBarOn: { backgroundColor: C.on }
}));
