// The native You page, opened from your face at the top right. It shows the same things in the same words as
// you(), accountCards(), appCard(), sec(), safetyCard(), saveForm() and emailCard() in
// docs/app.js, and its taps call the same database functions as the ACT list and the form handlers there.
// Settings are drop-down sections, as on the web: tap a title to open or close it. Each remembers whether it
// is open while you move between tabs, and one with something waiting for you (a question, a form step) is
// always open.
// Left out on purpose: "Put Cruzy on your home screen" (this is the app on the home screen already) and the
// staff deal-code card (deals are switched off in docs/config.js).
import * as Updates from 'expo-updates';
import { showWhatsNew } from './WhatsNew';
import { knockInfo } from './extras';
import QRCode from 'react-native-qrcode-svg';
import Constants from 'expo-constants';
import { LinearGradient } from 'expo-linear-gradient';
import * as ImagePicker from 'expo-image-picker';
import React, { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Linking, Platform, Pressable, ScrollView, Share, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import {
  addFriendByUsername, loadAccount, loadEmailsOn, loadPushSettings, loadSafety, setPushSetting,
  type Account, type PushSettings, type Safety
} from './api';
import { openFriend } from './FriendProfile';
import { shrinkPhoto } from './photos';
import Icon from './Icon';
import { Avatar, Button, FloatHead, Face, Toast, TopBar } from './Parts';
import {
  clearTour, currentSession, emailCode, forgetPhone, rememberPhone, rememberUsername, rpc, setSession, type ApiError
} from './session';
import { enablePush, pushPermission, type PushPermission } from './push';
import Tour from './Tour';
import { resetTips, startGuide } from './tips';
import type { Frendzy } from './useFrendzy';
import { C, COLOURS, F, LABELS, LOOKS, currentLook, fade, first, setLook, themed } from './theme';
import { BirthdaySettings } from './Birthday';

const WEB_URL: string = (Constants.expoConfig?.extra?.webUrl as string) || 'https://cruzy.au/';
const INVITE_BASE = 'https://cruzy.au/';
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[A-Za-z]{2,}$/;

// Which sections are open, kept while the app runs (ui.sets in docs/app.js).
const openSets: Record<string, boolean> = {};

type EmailStep = { email: string; hint: string; renew: boolean };

export default function You({ f, onOpenWeb, onSignedOut }: { f: Frendzy; onOpenWeb: (tab: string) => void; onSignedOut: (note: string) => void }) {
  const [headH, setHeadH] = useState(0);
  const me = f.state && f.state.me;
  const friends = (f.state && f.state.friends) || [];
  const requestsOut = (f.state && f.state.requests_out) || [];
  const blocked = (f.state && f.state.blocked) || [];

  // What the page reads besides api_state (loadAccount, loadSafety, loadRole, loadTwoStep in docs/app.js).
  const [account, setAccount] = useState<Account | null | 'off' | undefined>(undefined);
  const [safety, setSafety] = useState<Safety | 'off' | undefined>(undefined);
  const [emailsOn, setEmailsOn] = useState(false);
  const [amber, setAmber] = useState<string[] | 'off' | undefined>(undefined);   // friends who can see me on amber; 'off': no migration 0036 yet
  // Your about line on your profile (migration 0040). 'off' until that update is run.
  const [about, setAbout] = useState<string | 'off' | null>(null);
  const meId = me ? me.id : null;
  useEffect(() => {
    if (!meId) return;
    rpc('friend_profile', { p_friend: meId }).then((p: any) => setAbout((p && p.about) || ''), () => setAbout('off'));
  }, [meId]);
  const saveAbout = () => {
    if (typeof about !== 'string') return;
    f.act('set_about', { p_about: about }, 'Saved. Friends see it on your profile.');
  };
  useEffect(() => {
    rpc('my_amber_allows').then((v: any) => setAmber(Array.isArray(v) ? v : []), () => setAmber('off'));
  }, []);
  useEffect(() => {
    let gone = false;
    Promise.all([loadAccount(), loadSafety(), loadEmailsOn()]).then(([a, sf, on]) => {
      if (gone) return;
      setAccount(a); setSafety(sf); setEmailsOn(on);
    });
    return () => { gone = true; };
  }, []);

  // Notifications (migration 0035): the switch per type, and whether this phone has allowed them.
  const [push, setPush] = useState<PushSettings | 'off' | undefined>(undefined);
  const [permission, setPermission] = useState<PushPermission>('undetermined');
  useEffect(() => {
    let gone = false;
    Promise.all([loadPushSettings(), pushPermission()]).then(([p, perm]) => { if (!gone) { setPush(p); setPermission(perm); } });
    return () => { gone = true; };
  }, []);
  const turnOnPush = async () => {
    const r = await enablePush();
    setPermission(await pushPermission());
    if (r === 'on') { f.say('Notifications are on.'); loadPushSettings().then(setPush); }
    else if (r === 'denied') f.say("Notifications are blocked. Turn them on for Cruzy in your phone's settings.");
    else f.say("Notifications aren't available on this phone yet.");
  };
  const switchPush = (kind: string, on: boolean) => {
    setPush((cur) => (cur && cur !== 'off' ? { ...cur, kinds: cur.kinds.map((k) => (k.kind === kind ? { ...k, on } : k)) } : cur));
    setPushSetting(kind, on).then(setPush, (e: ApiError) => { if (!e.signedOut) f.say(e.message); loadPushSettings().then(setPush); });
  };

  const [, setTick] = useState(0);
  const toggle = (key: string) => { openSets[key] = !openSets[key]; setTick((n) => n + 1); };
  const [confirm, setConfirm] = useState<string | null>(null);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [linkShown, setLinkShown] = useState(false);
  const [quickCode, setQuickCode] = useState<string | null>(null);
  const [friendName, setFriendName] = useState('');
  const [addError, setAddError] = useState('');
  const [adding, setAdding] = useState(false);
  const [tour, setTour] = useState(false);

  // The account forms.
  const [editAccount, setEditAccount] = useState(false);
  const [changeEmail, setChangeEmail] = useState(false);
  const [emailStep, setEmailStep] = useState<EmailStep | null>(null);
  const [appSetup, setAppSetup] = useState<{ secret: string; uri: string } | null>(null);
  const [appCode, setAppCode] = useState('');
  const [appError, setAppError] = useState('');
  const [appBusy, setAppBusy] = useState(false);
  const [saveUser, setSaveUser] = useState('');
  const [savePass, setSavePass] = useState('');
  const [saveEmail, setSaveEmail] = useState('');
  const [saveError, setSaveError] = useState('');
  const [saveBusy, setSaveBusy] = useState(false);
  const [ecCode, setEcCode] = useState('');
  const [ecError, setEcError] = useState('');
  const [ecBusy, setEcBusy] = useState(false);


  if (!me) return null;
  const a = account && account !== 'off' ? account : null;
  const myPhoto = f.photos[me.id];
  // A fresh 7-day link that makes you friends straight away (quick_invite, 0051); the permanent one if that isn't there yet.
  const inviteLink = INVITE_BASE + '?invite=' + (quickCode || me.invite_code);

  /* ---------- taps ---------- */
  const savePhoto = (dataUrl: string | null) => {
    setPhotoBusy(true);
    rpc('set_photo', { p_photo: dataUrl })
      .then(() => f.refresh())
      .then(() => f.say(dataUrl ? 'Photo saved.' : 'Photo removed.'), (e: ApiError) => f.say(e.message))
      .then(() => setPhotoBusy(false));
  };
  const pickPhoto = async () => {
    let picked: ImagePicker.ImagePickerResult;
    try {
      picked = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 1 });
    } catch (e) { f.say('That photo could not be opened. Try a different one.'); return; }
    if (picked.canceled || !picked.assets || !picked.assets[0]) return;
    const asset = picked.assets[0];
    if (asset.type && asset.type !== 'image') { f.say('Pick a photo.'); return; }
    let dataUrl: string;
    try { dataUrl = await shrinkPhoto(asset); } catch (e) { f.say('That photo could not be opened. Try a different one.'); return; }
    savePhoto(dataUrl);
  };

  const [qrShown, setQrShown] = useState(false);
  const showQr = () => {
    if (qrShown) { setQrShown(false); return; }
    if (quickCode) { setQrShown(true); return; }
    rpc<string>('quick_invite').then((c) => { if (c) { setQuickCode(c); setQrShown(true); } else f.say("Couldn't make a QR code. Try again."); },
      (e: ApiError) => f.say(e.missing ? 'QR codes need a database update first.' : (e.message || "Couldn't make a QR code.")));
  };
  const share = () => {
    setLinkShown(true);
    rpc<string>('quick_invite').then((c) => c || null, () => null).then((c) => {
      if (c) setQuickCode(c);
      const link = INVITE_BASE + '?invite=' + (c || me.invite_code);
      Share.share({ title: 'Cruzy', message: "Join me on Cruzy so we can see when we're both up for a sesh. " + link }).catch(() => {});
    });
  };

  const addFriend = () => {
    const name = friendName.trim();
    if (!name) { setAddError("Type your friend's username."); return; }
    if (adding) return;
    setAdding(true);
    addFriendByUsername(name).then((r) => {
      if (!r || !r.ok) { setAddError((r && r.message) || "That didn't work. Try again."); return; }
      setAddError(''); setFriendName(''); openSets.friends = true;   // open Your friends so the new request shows
      f.say(r.state === 'accepted' ? 'You and ' + first(r.name) + ' are now friends.'
        : r.state === 'requested' ? 'Friend request sent to ' + first(r.name) + '.' : 'You and ' + first(r.name) + ' are already friends.');
      return f.refresh();
    }, (e: ApiError) => {
      setAddError(e.missing ? 'Adding by username needs a database update. Send your invite link for now.' : e.message);
    }).then(() => setAdding(false));
  };

  const setGender = (v: string) => {
    const sf = safety && safety !== 'off' ? safety : { gender: null, women_only: false };
    f.act('set_safety', { p_gender: v || null, p_women_only: (v === 'woman' || v === 'nonbinary') && !!sf.women_only })
      .then((r) => { if (r) setSafety(r); });
  };
  const setWomenOnly = (on: boolean) => {
    const sf = safety && safety !== 'off' ? safety : { gender: null, women_only: false };
    f.act('set_safety', { p_gender: sf.gender, p_women_only: on }, on ? 'Women and non-binary only is on.' : 'Women and non-binary only is off.')
      .then((r) => { if (r) setSafety(r); });
  };

  const setAmberFor = (friend: string, on: boolean) => {
    f.act('set_amber_allowed', { p_friend: friend, p_allow: on }, on ? 'They can see you on amber.' : 'They only see you on green.')
      .then((r) => { if (Array.isArray(r)) setAmber(r as string[]); });
  };

  // Username and password, and adding or changing the login email (the save-account and add-email forms).
  const askEmail = !a && emailsOn;
  const submitSave = async (addingEmail: boolean) => {
    const su = addingEmail ? '' : saveUser.trim().toLowerCase(), sp = addingEmail ? '' : savePass;
    const hasEmail = addingEmail || askEmail, em = saveEmail.trim();
    if (!addingEmail && !/^[a-z0-9_]{3,20}$/.test(su)) { setSaveError('Pick a username of 3 to 20 letters, numbers or _.'); return; }
    if (!addingEmail && sp.length < 10) { setSaveError('Use a password of at least 10 characters.'); return; }
    if (hasEmail && !EMAIL_RE.test(em)) { setSaveError('Enter your email address. Login codes go there.'); return; }
    setSaveBusy(true); setSaveError('');
    try {
      if (!addingEmail) {
        const r = await rpc('save_account', { p_username: su, p_password: sp });
        setEditAccount(false);
        rememberUsername(r.username);
        f.setUsername(r.username);
        if (a) f.say(a.username !== r.username ? 'Saved. Your username is now ' + r.username + '.' : 'Saved. Use this password next time you log in.');
        loadAccount().then(setAccount);
      }
      let step: EmailStep | null = null;
      if (hasEmail && em) {
        // The account is saved either way; if the email can't be sent, it can be added again from here.
        try {
          const s = await emailCode('setup', { email: em });
          step = { email: em, hint: s.hint || em, renew: addingEmail };
          setEmailStep(step);
        } catch (x) { if (addingEmail) throw x; f.say((x as Error).message); }
      }
      setSavePass(''); setSaveEmail('');
    } catch (x) {
      setSaveError((x as Error).message);
    }
    setSaveBusy(false);
  };

  const confirmEmail = async () => {
    const code = ecCode.replace(/\D/g, '');
    if (code.length !== 6) { setEcError('Enter the 6-digit code from the email.'); return; }
    setEcBusy(true); setEcError('');
    try {
      const r = await rpc('two_step_check', { p_code: code });
      if (!r || !r.ok) { setEcError((r && r.message) || "That didn't work. Try again."); setEcBusy(false); return; }
      const changed = !!(a && a.email);
      setAccount((old) => (old && old !== 'off' ? { ...old, email: r.email } : old));
      setEmailStep(null); setChangeEmail(false); setEcCode('');
      f.say(changed ? 'Email changed. Login codes now go to ' + r.email + '.' : 'Email confirmed. New logins will ask for a code from it.');
      rememberPhone();   // the phone that confirmed the email doesn't need a code at its next login
    } catch (x) {
      setEcError((x as Error).message);
    }
    setEcBusy(false);
  };
  // The authenticator app (appCard and the 'app-start', 'app-confirm' and 'app-off' handlers in docs/app.js). On the
  // phone itself there is nothing to scan, so it opens the authenticator app with the otpauth link, or the key is typed in.
  const startApp = () => {
    setAppError(''); setAppCode('');
    rpc('totp_start').then((r) => setAppSetup(r), (x: Error) => f.say(x.message));
  };
  const confirmApp = async () => {
    const code = appCode.replace(/\D/g, '');
    if (code.length !== 6) { setAppError('Enter the 6-digit code the app shows for Cruzy.'); return; }
    setAppBusy(true); setAppError('');
    try {
      const r = await rpc('totp_confirm', { p_code: code });
      if (!r || !r.ok) { setAppError((r && r.message) || "That didn't work. Try again."); setAppBusy(false); return; }
      setAppSetup(null); setAppCode('');
      setAccount((old) => (old && old !== 'off' ? { ...old, app: true } : old));
      rememberPhone();   // this phone doesn't need a code at its next login
      f.say('Authenticator app is on. New logins will ask for its code.');
    } catch (x) { setAppError((x as Error).message); }
    setAppBusy(false);
  };
  const appOff = () => {
    setConfirm(null);
    rpc('totp_off').then(() => {
      setAccount((old) => (old && old !== 'off' ? { ...old, app: false } : old));
      f.say('Authenticator app turned off.');
    }, (x: Error) => f.say(x.message));
  };
  const resendEmail = () => {
    if (!emailStep) return;
    emailCode('setup', { email: emailStep.email }).then(() => f.say('Code sent again.'), (x: Error) => f.say(x.message));
  };

  // Log out: this phone forgets the sign-in, in secure storage and in the web page, which then shows the login.
  const logOut = () => {
    clearTour();
    onSignedOut('Logged out. Log in again with your username and password.');
    setSession(null);
  };
  const deleteAccount = () => {
    const goneId = currentSession() && currentSession()!.user_id;
    setConfirm(null);
    rpc('delete_account').then(() => {
      if (goneId) forgetPhone(goneId);
      rememberUsername(null);
      clearTour();
      onSignedOut('Your account has been deleted.');
      setSession(null);
    }, (e: ApiError) => { if (!e.signedOut) f.say(e.message); });
  };

  /* ---------- the page ---------- */
  const sf = safety && safety !== 'off' ? safety : null;

  return (
    <View style={styles.fill}>
      <KeyboardAvoidingView style={styles.fill} behavior="padding">
        <ScrollView style={styles.fill} contentContainerStyle={[styles.view, { paddingTop: 20 + headH }]} keyboardShouldPersistTaps="handled">
          <Pressable style={[styles.hero, { borderColor: fade(COLOURS[me.colour], 0.55) }]} onPress={() => openFriend(me.id)} accessibilityRole="button"
            accessibilityLabel="See and customise your profile" testID="you-hero">
            <LinearGradient colors={[fade(COLOURS[me.colour], 0.28), 'transparent']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />
            <Avatar id={me.id} name={me.name} photos={f.photos} ring={COLOURS[me.colour]} size={64} font={20} />
            <View style={styles.grow}>
              <Text style={styles.h1} accessibilityRole="header" numberOfLines={1}>{me.name}</Text>
              <View style={styles.statusPill}>
                <View style={[styles.statusDot, { backgroundColor: COLOURS[me.colour] }]} />
                <Text style={styles.statusText}>{LABELS[me.colour]}</Text>
              </View>
              <Text style={[styles.muted, styles.small]}>See and customise your profile</Text>
            </View>
            <View style={styles.chevronRight} />
          </Pressable>

          <Pressable style={styles.crewsRow} onPress={() => onOpenWeb('crews')} accessibilityRole="button" accessibilityLabel="Crews and besties" testID="open-crews">
            <View style={styles.grow}>
              <Text style={[styles.h2, { fontSize: 17 }]}>Crews and besties</Text>
              <Text style={[styles.muted, styles.small]}>Share when you're free with the people you pick, and get catch-up ideas.</Text>
            </View>
            <View style={styles.chevronRight} />
          </Pressable>

          <Text style={styles.group}>Your profile</Text>

          <Section k="photo" icon="you" tint="#FF4FA3" title="Your photo" hint={myPhoto ? 'Added' : 'None yet'} force={photoBusy} onToggle={toggle}>
            <View style={styles.row}>
              <View style={[styles.mePic, { borderColor: COLOURS[me.colour] }]}>
                <Face id={me.id} name={me.name} photos={f.photos} size={64} font={22} />
              </View>
              <Text style={[styles.muted, styles.small, styles.grow]}>Only your friends see it on your circle, never strangers or anyone you block. Use a photo of you.</Text>
            </View>
            <View style={styles.row}>
              <Button small label={photoBusy ? 'Saving...' : myPhoto ? 'Change photo' : 'Add a photo'} disabled={photoBusy} onPress={pickPhoto} />
              {myPhoto && !photoBusy ? <Button small ghost label="Remove" onPress={() => savePhoto(null)} /> : null}
            </View>
          </Section>

          {typeof about === 'string' ? (
            <Section k="about" icon="chat" tint="#7C4DFF" title="About you" hint={about ? 'Added' : 'None yet'} onToggle={toggle}>
              <Text style={[styles.muted, styles.small]}>A line friends see on your profile.</Text>
              <TextInput
                style={styles.input}
                value={about}
                onChangeText={setAbout}
                onSubmitEditing={saveAbout}
                placeholder="Good vibes only"
                placeholderTextColor={C.muted}
                maxLength={80}
              />
              <Button small label="Save" onPress={saveAbout} />
            </Section>
          ) : null}

          <Section k="birthday" icon="tick" tint="#FFB23F" title="Your birthday" hint="Optional" onToggle={toggle}>
            <BirthdaySettings myId={me.id} onSay={f.say} />
          </Section>

          <Text style={styles.group}>Friends</Text>
          <Section k="add" icon="plus" tint="#3DDC84" title="Add a friend" force={!friends.length} onToggle={toggle}>
            {account !== 'off' ? (
              <View style={styles.stack8}>
                <View style={styles.field}>
                  <Text style={styles.label}>Add by username</Text>
                  <View style={styles.row}>
                    <TextInput
                      style={[styles.input, styles.grow]}
                      value={friendName}
                      onChangeText={setFriendName}
                      onSubmitEditing={addFriend}
                      placeholder="their username"
                      placeholderTextColor={C.muted}
                      autoCapitalize="none"
                      autoCorrect={false}
                      maxLength={21}
                      accessibilityLabel="Add by username"
                    />
                    <Button label="Add" small disabled={adding} onPress={addFriend} />
                  </View>
                </View>
                {addError ? <Text style={styles.error}>{addError}</Text> : null}
                <Text style={[styles.muted, styles.small]}>
                  {a ? <Text>Your username is <Text style={styles.strong}>{a.username}</Text>. Tell your friends so they can add you.</Text>
                    : 'Pick a username on the You page so friends can add you too.'}
                </Text>
              </View>
            ) : null}
            <Text style={[styles.muted, styles.small]}>Not on Cruzy yet? Send them your invite link. When they join with it you're friends straight away. It works for 7 days.</Text>
            <Button label="Send your invite link" ghost onPress={share} />
            {/* Face to face: they point their phone camera at this and open the link, and you're friends. */}
            <Button label={qrShown ? 'Hide my QR code' : 'Show my QR code'} ghost onPress={showQr} testID="show-qr" />
            {qrShown && quickCode ? (
              <View style={styles.qrBox} accessibilityLabel="Your invite QR code" testID="invite-qr">
                <QRCode value={INVITE_BASE + '?invite=' + quickCode} size={220} backgroundColor="#FFFFFF" color="#050506" />
                <Text style={styles.qrNote}>Point their phone camera here. They join as your friend. Works for 7 days.</Text>
              </View>
            ) : null}
            {linkShown ? (
              <>
                <Text style={[styles.muted, styles.small]}>Copy this link and send it to a friend:</Text>
                <Text selectable style={styles.linkbox}>{inviteLink}</Text>
              </>
            ) : null}
          </Section>

          {friends.length || requestsOut.length ? (
            <Section k="friends" icon="sesh" tint="#2F7BFF" title="Your friends" hint={String(friends.length)} force={/^(unfriend|block):/.test(confirm || '')} onToggle={toggle}>
              {friends.map((fr) => {
                const asking = confirm === 'unfriend:' + fr.friendship, blocking = confirm === 'block:' + fr.id;
                return (
                  <View key={fr.friendship} style={[styles.row, styles.wrapRow]} testID={'friend-' + fr.id}>
                    <View style={styles.grow}>
                      <Text style={styles.body} onPress={() => openFriend(fr.id)} accessibilityRole="button">{fr.name}</Text>
                      {blocking ? <Text style={[styles.muted, styles.small]}>They won't see you or be able to add you again.</Text> : null}
                      {Array.isArray(amber) && !asking && !blocking ? (
                        <View style={styles.row}>
                          <Switch
                            value={amber.includes(fr.id)}
                            onValueChange={(on) => setAmberFor(fr.id, on)}
                            accessibilityLabel={'Let ' + fr.name + ' see me on amber'}
                            trackColor={{ true: C.thinking, false: C.line }}
                          />
                          <Text style={[styles.muted, styles.small]}>Can see me on amber</Text>
                        </View>
                      ) : null}
                    </View>
                    {asking ? (
                      <>
                        <Button small label="Remove" colour={C.off} ink onPress={() => { setConfirm(null); f.act('answer_friend', { p_friendship: fr.friendship, p_accept: false }); }} />
                        <Button small ghost label="Keep" onPress={() => setConfirm(null)} />
                      </>
                    ) : blocking ? (
                      <>
                        <Button small label="Block" colour={C.off} ink onPress={() => { setConfirm(null); f.act('block_user', { p_user: fr.id }, 'Blocked.'); }} />
                        <Button small ghost label="Cancel" onPress={() => setConfirm(null)} />
                      </>
                    ) : (
                      <>
                        <Button small ghost label="Remove" onPress={() => setConfirm('unfriend:' + fr.friendship)} />
                        <Button small ghost label="Block" onPress={() => setConfirm('block:' + fr.id)} />
                      </>
                    )}
                  </View>
                );
              })}
              {requestsOut.map((rq) => (
                <View key={rq.friendship} style={styles.row}>
                  <View style={styles.grow}>
                    <Text style={styles.body}>{rq.name}</Text>
                    <Text style={[styles.muted, styles.small]}>Waiting for them to accept</Text>
                  </View>
                  <Button small ghost label="Cancel" onPress={() => f.act('answer_friend', { p_friendship: rq.friendship, p_accept: false })} />
                </View>
              ))}
            </Section>
          ) : null}

          <Text style={styles.group}>Safety and alerts</Text>
          {sf ? (
            <Section k="safety" icon="lock" tint="#F0524B" title="Safety" hint={sf.women_only ? 'Women only on' : ''} onToggle={toggle}>
              <Text style={[styles.muted, styles.small]}>Your gender is private. It is never shown to anyone, and you don't have to say.</Text>
              <View style={[styles.row, styles.wrapRow]}>
                {[['woman', 'Woman'], ['man', 'Man'], ['nonbinary', 'Non-binary'], ['', 'Rather not say']].map(([v, label]) => {
                  const on = (sf.gender || '') === v;
                  return <Button key={label} small ghost={!on} pressed={on} label={label} onPress={() => setGender(v)} />;
                })}
              </View>
              {sf.gender === 'woman' || sf.gender === 'nonbinary' ? (
                <>
                  <Text style={[styles.h2, { marginTop: 8 }]}>Women and non-binary only</Text>
                  <Text style={[styles.muted, styles.small]}>
                    {sf.women_only
                      ? "On. Only women and non-binary people can see your status, add you, or join and chat in seshes you start. Anyone else just sees you as red. In someone else's sesh, the people in it can still see you."
                      : "When it's on, only women and non-binary people can see your status, add you, or join and chat in seshes you start."}
                  </Text>
                  <View style={styles.start}>
                    <Button small ghost={sf.women_only} pressed={sf.women_only} label={sf.women_only ? 'Turn off' : 'Turn on'} onPress={() => setWomenOnly(!sf.women_only)} />
                  </View>
                </>
              ) : null}
            </Section>
          ) : null}

          {push && push !== 'off' && push.kinds.length ? (
            <Section k="notifications" icon="bolt" tint="#F5C542" title="Notifications" hint={permission === 'granted' && push.registered ? 'On' : 'Off'} onToggle={toggle}>
              <Text style={[styles.muted, styles.small]}>
                Choose what Cruzy can ping you about. Notifications only say who it is from. They never show where anyone is, and nothing is sent about someone who has hidden their status from you.
              </Text>
              {permission === 'granted' && push.registered ? null : (
                <View style={styles.stack8}>
                  <Text style={[styles.muted, styles.small]}>
                    {permission === 'denied' ? "Notifications are blocked for Cruzy on this phone. Turn them on in your phone's settings." : 'Notifications are off on this phone.'}
                  </Text>
                  <View style={styles.start}>
                    {permission === 'denied'
                      ? <Button small label="Open phone settings" onPress={() => Linking.openSettings().catch(() => {})} />
                      : <Button small label="Turn on notifications" onPress={turnOnPush} />}
                  </View>
                </View>
              )}
              {push.kinds.map((k) => (
                <View key={k.kind} style={styles.row}>
                  <View style={styles.grow}>
                    <Text style={styles.body}>{k.label}</Text>
                    <Text style={[styles.muted, styles.small]}>{k.hint}</Text>
                  </View>
                  <Switch
                    value={k.on}
                    onValueChange={(v) => switchPush(k.kind, v)}
                    trackColor={{ false: C.line, true: C.on }}
                    thumbColor={C.fg}
                    accessibilityLabel={k.label}
                    testID={'push-' + k.kind}
                  />
                </View>
              ))}
            </Section>
          ) : null}

          {blocked.length ? (
            <Section k="blocked" icon="cross" tint="#9B9EA8" title="Blocked people" hint={String(blocked.length)} onToggle={toggle}>
              {blocked.map((b) => (
                <View key={b.id} style={styles.row}>
                  <Text style={[styles.body, styles.grow]}>{b.name}</Text>
                  <Button small ghost label="Unblock" onPress={() => f.act('unblock_user', { p_user: b.id }, 'Unblocked. You can add each other again.')} />
                </View>
              ))}
            </Section>
          ) : null}

          <Text style={styles.group}>Login and account</Text>
          {/* ---------- accountCards ---------- */}
          {account !== 'off' && account !== undefined ? (
            emailStep ? (
              <View style={[styles.card, styles.cardOn]}>
                <Text style={styles.h2}>Confirm your email</Text>
                <Text style={[styles.muted, styles.small]}>We sent a 6-digit code to <Text style={styles.strong}>{emailStep.hint}</Text>. Once it's confirmed, every new login asks for a code from this email as well as your password.</Text>
                <Field label="Code from the email">
                  <TextInput style={styles.input} value={ecCode} onChangeText={setEcCode} onSubmitEditing={confirmEmail} keyboardType="number-pad"
                    autoComplete="one-time-code" textContentType="oneTimeCode" maxLength={7} accessibilityLabel="Code from the email" />
                </Field>
                {ecError ? <Text style={styles.error}>{ecError}</Text> : null}
                <Button label="Confirm email" disabled={ecBusy} onPress={confirmEmail} />
                <View style={styles.row}>
                  <Button small ghost label="Send again" onPress={resendEmail} />
                  <Button small ghost label="Later" onPress={() => setEmailStep(null)} />
                </View>
              </View>
            ) : a && !editAccount ? (
              <>
              <Section k="login" icon="arrow" tint="#2F7BFF" title="Username and password" hint={a.username} onToggle={toggle}>
                <Text style={[styles.muted, styles.small]}>You're logged in as <Text style={styles.strong}>{a.username}</Text>. Use it to log in on another phone.</Text>
                {a.email && !changeEmail ? (
                  <Text style={[styles.muted, styles.small]}>New logins also need a code sent to <Text style={styles.strong}>{a.email}</Text>.</Text>
                ) : emailsOn ? (
                  <View style={styles.stack12}>
                    <Text style={[styles.muted, styles.small]}>
                      {a.email ? <Text>We'll send a code to the new email. Until you type it, codes keep going to <Text style={styles.strong}>{a.email}</Text>.</Text>
                        : 'Add an email so every new login needs a code from it as well as your password.'}
                    </Text>
                    <EmailField label={a.email ? 'New email' : 'Email for login codes'} value={saveEmail} onChange={setSaveEmail} onSubmit={() => submitSave(true)} />
                    {saveError ? <Text style={styles.error}>{saveError}</Text> : null}
                    <View style={styles.row}>
                      <Button small label="Send me a code" disabled={saveBusy} onPress={() => submitSave(true)} />
                      {a.email ? <Button small ghost label="Cancel" onPress={() => { setChangeEmail(false); setSaveError(''); }} /> : null}
                    </View>
                  </View>
                ) : null}
                <View style={[styles.row, styles.wrapRow]}>
                  {a.email && !changeEmail && emailsOn ? <Button small ghost label="Change email" onPress={() => { setChangeEmail(true); setSaveError(''); }} /> : null}
                  <Button small ghost label="Change username" onPress={() => { setEditAccount(true); setSaveUser(''); setSaveError(''); }} testID="change-username" />
                  <Button small ghost label="Change password" onPress={() => { setEditAccount(true); setSaveUser(a.username); setSaveError(''); }} />
                  <Button small ghost label="Log out" onPress={logOut} />
                </View>
              </Section>
              <Section k="app" icon="clock" tint="#3DDC84" title="Authenticator app" hint={a.app ? 'On' : appSetup ? undefined : 'Off'} force={!!appSetup || confirm === 'app-off'} onToggle={toggle}>
                {a.app ? (
                  <>
                    <Text style={[styles.muted, styles.small]}>On. New logins ask for the 6-digit code your authenticator app shows for Cruzy{a.email ? ', or you can get a code by email instead.' : '.'}</Text>
                    {confirm === 'app-off' ? (
                      <>
                        <Text style={[styles.muted, styles.small]}>Turn it off? New logins will only need {a.email ? 'your password and an email code.' : 'your password.'}</Text>
                        <View style={styles.row}>
                          <Button small label="Turn it off" onPress={appOff} />
                          <Button small ghost label="Keep it on" onPress={() => setConfirm(null)} />
                        </View>
                      </>
                    ) : <View style={styles.start}><Button small ghost label="Turn off" onPress={() => setConfirm('app-off')} /></View>}
                  </>
                ) : appSetup ? (
                  <View style={styles.stack12}>
                    <Text style={[styles.muted, styles.small]}>1. Tap Open in authenticator app. Or, in your authenticator app, add an account and type in this key:</Text>
                    <View style={styles.start}><Button small ghost label="Open in authenticator app" onPress={() => Linking.openURL(appSetup.uri).catch(() => f.say('No authenticator app found. Install one, or type the key into it.'))} /></View>
                    <Text selectable style={styles.linkbox} testID="app-secret">{appSetup.secret.replace(/(.{4})/g, '$1 ').trim()}</Text>
                    <Text style={[styles.muted, styles.small]}>2. Type the 6-digit code the app now shows for Cruzy.</Text>
                    <Field label="Code from the app">
                      <TextInput style={styles.input} value={appCode} onChangeText={setAppCode} onSubmitEditing={confirmApp} keyboardType="number-pad"
                        autoComplete="one-time-code" textContentType="oneTimeCode" maxLength={7} accessibilityLabel="Code from the app" />
                    </Field>
                    {appError ? <Text style={styles.error}>{appError}</Text> : null}
                    <View style={styles.row}>
                      <Button small label="Turn on" disabled={appBusy} onPress={confirmApp} />
                      <Button small ghost label="Cancel" onPress={() => { setAppSetup(null); setAppError(''); }} />
                    </View>
                  </View>
                ) : (
                  <>
                    <Text style={[styles.muted, styles.small]}>For extra safety, use an app like Google Authenticator or Microsoft Authenticator. New logins will ask for the code it shows as well as your password.</Text>
                    <View style={styles.start}><Button small ghost label="Set up an authenticator app" onPress={startApp} /></View>
                  </>
                )}
              </Section>
              </>
            ) : (
              <View style={styles.card}>
                <Text style={styles.h2}>{a ? 'Change username or password' : 'Keep your account'}</Text>
                {a ? null : (
                  <Text style={[styles.muted, styles.small]}>Right now your account only lives in this app. Add a username and password so you can log in on a new phone.{emailsOn ? ' Each new login will also need a code we email you.' : ''}</Text>
                )}
                <View style={styles.stack12}>
                  <Field label={a ? 'Username (now ' + a.username + ')' : 'Username'} note="3 to 20 letters, numbers or _. Friends who know it can add you.">
                    <TextInput style={styles.input} value={saveUser} onChangeText={setSaveUser} autoCapitalize="none" autoCorrect={false} autoComplete="username"
                      maxLength={20} accessibilityLabel="Username" />
                  </Field>
                  <Field label="Password" note={a ? 'Your password, or a new one. At least 10 characters.' : 'At least 10 characters.'}>
                    <Password value={savePass} onChange={setSavePass} label="Password" />
                  </Field>
                  {askEmail ? <EmailField label="Email" value={saveEmail} onChange={setSaveEmail} /> : null}
                  {saveError ? <Text style={styles.error}>{saveError}</Text> : null}
                  <Button label={a ? 'Save' : 'Save my account'} disabled={saveBusy} onPress={() => submitSave(false)} />
                </View>
                {a ? <Button ghost label="Cancel" onPress={() => { setEditAccount(false); setSaveError(''); setSavePass(''); }} /> : null}
              </View>
            )
          ) : null}

          <Section k="account" icon="query" tint="#9B9EA8" title="Your account" force={confirm === 'delete'} onToggle={toggle}>
            <Text style={[styles.muted, styles.small]}>{a ? 'You can log in on any phone with your username and password.' : 'Your account lives in this app on this phone.'} If Cruzy staff ask for your account ID, it's this:</Text>
            <Text selectable style={styles.linkbox}>{me.id}</Text>
            {confirm === 'delete' ? (
              <>
                <Text style={styles.error}>This removes your name, friends, votes and ratings for good.</Text>
                <View style={styles.row}>
                  <Button small label="Delete for good" colour={C.off} ink onPress={deleteAccount} />
                  <Button small ghost label="Keep my account" onPress={() => setConfirm(null)} />
                </View>
              </>
            ) : <Button ghost label="Delete my account" onPress={() => setConfirm('delete')} />}
          </Section>

          <Text style={styles.group}>App</Text>
          <Section k="look" icon="eye" tint="#FF4FA3" title="Look" hint={(LOOKS.find((l) => l.id === currentLook()) || LOOKS[0]).name} onToggle={toggle}>
            <Text style={[styles.muted, styles.small]}>Pick how Cruzy looks on this phone.</Text>
            {LOOKS.map((l) => {
              const here = l.id === currentLook();
              return (
                <Pressable key={l.id} style={[styles.lookRow, here && styles.lookRowOn]} onPress={() => setLook(l.id)}
                  accessibilityRole="radio" accessibilityState={{ checked: here }} accessibilityLabel={l.name} testID={'look-' + l.id}>
                  <View style={[styles.lookSwatch, { backgroundColor: l.colours.bg, borderColor: l.colours.line }]}>
                    <View style={[styles.lookDot, { backgroundColor: COLOURS.on }]} />
                    <View style={[styles.lookDot, { backgroundColor: COLOURS.thinking }]} />
                    <View style={[styles.lookDot, { backgroundColor: COLOURS.off }]} />
                    <View style={[styles.lookBar, { backgroundColor: l.colours.accent }]} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.body, styles.lookName]}>{l.name}</Text>
                    <Text style={[styles.muted, styles.small]}>{l.note}</Text>
                  </View>
                  {here ? <Icon name="tick" size={20} colour={C.fg} /> : null}
                </Pressable>
              );
            })}
          </Section>

          <Section k="tour" icon="tick" tint="#F5C542" title="How Cruzy works" onToggle={toggle}>
            <Text style={[styles.muted, styles.small]}>A quick look at your switch, the party lobby, seshes, the map and your friends.</Text>
            <View style={styles.start}><Button small ghost label="Show the tour" onPress={() => setTour(true)} /></View>
            <Text style={[styles.muted, styles.small]}>Or let Cruzy walk you round the real app, lighting up each button and showing what it does.</Text>
            <View style={styles.start}><Button small ghost label="Show me around" onPress={() => { onOpenWeb('home'); startGuide(); }} /></View>
            <Text style={[styles.muted, styles.small]}>Tips pop up the first time you tap each button. Seen them all, or turned them off? Bring them back here.</Text>
            <View style={styles.start}><Button small ghost label="Show tips again" onPress={() => { resetTips(); f.say("Tips are back on. They'll pop up as you tap around."); }} /></View>
            <Text style={[styles.muted, styles.small]}>See what changed in the latest updates.</Text>
            <View style={styles.start}><Button small ghost label="What's new" onPress={showWhatsNew} /></View>
          </Section>

          <Section k="info" icon="search" tint="#7C4DFF" title="About" onToggle={toggle}>
            <Pressable accessibilityRole="link" onPress={() => Linking.openURL(WEB_URL + 'privacy.html').catch(() => {})}>
              <Text style={[styles.body, styles.small, styles.link]}>Privacy Policy</Text>
            </Pressable>
            <Pressable accessibilityRole="link" onPress={() => Linking.openURL(WEB_URL + 'terms.html').catch(() => {})}>
              <Text style={[styles.body, styles.small, styles.link]}>Terms of use</Text>
            </Pressable>
            <Pressable accessibilityRole="link" onPress={() => Linking.openURL(WEB_URL + 'complaints.html').catch(() => {})}>
              <Text style={[styles.body, styles.small, styles.link]}>Safety, reports and complaints</Text>
            </Pressable>
            {Constants.expoConfig?.version ? <KnockLine style={[styles.muted, styles.small]} /> : null}
          </Section>
        </ScrollView>
      </KeyboardAvoidingView>
      <FloatHead colour={me.colour} onHeight={setHeadH}><TopBar f={f} onOpenWeb={onOpenWeb} /></FloatHead>
      {tour ? <Tour name={first(me.name)} onClose={() => setTour(false)} /> : null}
      <Toast text={f.toast} />
    </View>
  );
}

// A drop-down settings section (sec() in docs/app.js): tap the title to open or close it.
function Section({ k, title, hint, icon, tint, force, onToggle, children }: {
  k: string; title: string; hint?: string; icon?: string; tint?: string; force?: boolean; onToggle: (k: string) => void; children: React.ReactNode;
}) {
  const open = !!(force || openSets[k]);
  return (
    <View style={[styles.card0, open && styles.card0On]}>
      <Pressable
        style={styles.summary}
        onPress={() => onToggle(k)}
        accessibilityRole="button"
        accessibilityLabel={title}
        aria-expanded={open}
        testID={'set-' + k}
      >
        {icon ? <View style={[styles.setIcon, { backgroundColor: fade(tint || C.muted, 0.18) }]}><Icon name={icon} size={17} colour={tint || C.fg} /></View> : null}
        <Text style={[styles.h2, styles.summaryTitle]} numberOfLines={2}>{title}</Text>
        {hint ? <Text style={[styles.muted, styles.small, styles.hint]} numberOfLines={1}>{hint}</Text> : null}
        <View style={[styles.chevron, open && styles.chevronOpen]} />
      </Pressable>
      {open ? <View style={styles.setBody}>{children}</View> : null}
    </View>
  );
}

function Field({ label, note, children }: { label: string; note?: string; children: React.ReactNode }) {
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      {children}
      {note ? <Text style={[styles.muted, styles.small]}>{note}</Text> : null}
    </View>
  );
}
function EmailField({ label, value, onChange, onSubmit }: { label: string; value: string; onChange: (t: string) => void; onSubmit?: () => void }) {
  return (
    <Field label={label} note="For login codes only. Nobody else ever sees it.">
      <TextInput style={styles.input} value={value} onChangeText={onChange} onSubmitEditing={onSubmit} keyboardType="email-address" autoComplete="email"
        autoCapitalize="none" autoCorrect={false} maxLength={254} accessibilityLabel={label} />
    </Field>
  );
}
// A password box with an eye button that shows what was typed, so typos are easy to spot.
function Password({ value, onChange, label }: { value: string; onChange: (t: string) => void; label: string }) {
  const [shown, setShown] = useState(false);
  return (
    <View>
      <TextInput style={[styles.input, { paddingRight: 56 }]} value={value} onChangeText={onChange} secureTextEntry={!shown} autoComplete="new-password"
        autoCapitalize="none" autoCorrect={false} maxLength={72} accessibilityLabel={label} />
      <Pressable style={styles.peek} onPress={() => setShown((x) => !x)} accessibilityRole="button"
        accessibilityLabel={shown ? 'Hide password' : 'Show password'} accessibilityState={{ selected: shown }}>
        <Icon name="eye" size={20} colour={shown ? C.fg : C.muted} />
      </Pressable>
    </View>
  );
}

const styles = themed(() => StyleSheet.create({
  lookRow: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 10, borderRadius: 18, borderWidth: 1, borderColor: C.line },
  lookRowOn: { borderColor: C.fg, backgroundColor: C.surface },
  lookSwatch: { width: 64, height: 44, borderRadius: 12, borderWidth: 1, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center', gap: 4, padding: 6 },
  lookDot: { width: 9, height: 9, borderRadius: 5 },
  lookBar: { width: 40, height: 7, borderRadius: 4 },
  lookName: { fontFamily: F.bodyBold },
  fill: { flex: 1 },
  view: { paddingHorizontal: 18, paddingTop: 20, paddingBottom: 124, gap: 10, maxWidth: 440, width: '100%', alignSelf: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  wrapRow: { flexWrap: 'wrap', rowGap: 8, columnGap: 8 },
  between: { justifyContent: 'space-between' },
  start: { flexDirection: 'row' },
  grow: { flex: 1, minWidth: 0 },
  stack6: { gap: 6 },
  stack8: { gap: 8 },
  stack12: { gap: 12 },
  h1: { fontFamily: F.display, fontSize: 28, lineHeight: 31, letterSpacing: -0.5, color: C.fg },
  h2: { fontFamily: F.displayBold, fontSize: 19, letterSpacing: -0.2, color: C.fg },
  body: { fontFamily: F.body, fontSize: 16, color: C.fg },
  strong: { fontFamily: F.bodyBold },
  muted: { fontFamily: F.body, fontSize: 16, lineHeight: 22, color: C.muted },
  small: { fontSize: 14, lineHeight: 20 },
  link: { textDecorationLine: 'underline' },
  error: { fontFamily: F.bodyMid, fontSize: 14, color: C.off },
  pill: { alignSelf: 'flex-start', marginTop: 4, fontFamily: F.bodyBold, fontSize: 12, letterSpacing: 0.8, textTransform: 'uppercase', paddingVertical: 5, paddingHorizontal: 10, borderRadius: 999, borderWidth: 1, borderColor: C.line, color: C.muted, overflow: 'hidden' },
  card: { backgroundColor: C.surface, borderRadius: 18, padding: 14, gap: 10, borderWidth: 1, borderColor: 'transparent' },
  cardOn: { borderColor: C.on },
  card0: { backgroundColor: C.surface, borderRadius: 20, borderWidth: 1, borderColor: C.line },
  card0On: { borderColor: C.fg },
  summary: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 58, paddingHorizontal: 14 },
  setIcon: { width: 34, height: 34, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
  group: { marginTop: 14, marginLeft: 4, fontFamily: F.bodyBold, fontSize: 12, letterSpacing: 1, textTransform: 'uppercase', color: C.muted },
  hero: { flexDirection: 'row', alignItems: 'center', gap: 14, padding: 16, borderRadius: 24, borderWidth: 1, backgroundColor: C.surface, overflow: 'hidden' },
  statusPill: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', paddingHorizontal: 10, paddingVertical: 3, borderRadius: 999, backgroundColor: C.surface2, marginVertical: 3 },
  statusDot: { width: 8, height: 8, borderRadius: 4 },
  statusText: { fontFamily: F.bodyBold, fontSize: 12, color: C.fg },
  summaryTitle: { flex: 1, minWidth: 0, fontSize: 17 },
  hint: { maxWidth: '45%' },
  chevron: { width: 9, height: 9, borderRightWidth: 2, borderBottomWidth: 2, borderColor: C.muted, transform: [{ rotate: '45deg' }], marginTop: -4 },
  chevronOpen: { transform: [{ rotate: '-135deg' }], marginTop: 4 },
  crewsRow: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 64, paddingHorizontal: 16, paddingVertical: 12, borderRadius: 18, backgroundColor: C.surface },
  chevronRight: { width: 9, height: 9, borderRightWidth: 2, borderBottomWidth: 2, borderColor: C.muted, transform: [{ rotate: '-45deg' }] },
  setBody: { gap: 10, paddingHorizontal: 16, paddingBottom: 16 },
  mePic: { borderWidth: 2, borderRadius: 40, padding: 3, margin: 4 },
  linkbox: { fontFamily: F.body, fontSize: 14, paddingVertical: 12, paddingHorizontal: 14, borderRadius: 12, backgroundColor: C.bg, borderWidth: 1, borderColor: C.line, color: C.fg, overflow: 'hidden' },
  qrBox: { alignSelf: 'center', alignItems: 'center', gap: 10, padding: 16, borderRadius: 18, backgroundColor: '#FFFFFF' },
  qrNote: { fontFamily: F.body, fontSize: 13, color: '#333338', textAlign: 'center', maxWidth: 220 },
  code: { fontSize: 20, fontFamily: F.bodyBold, letterSpacing: 1, textAlign: 'center' },
  field: { gap: 8 },
  label: { fontFamily: F.bodyMid, fontSize: 16, color: C.fg },
  input: { height: 52, borderRadius: 14, borderWidth: 1, borderColor: C.line, backgroundColor: C.surface, paddingHorizontal: 16, color: C.fg, fontFamily: F.body, fontSize: 16 },
  peek: { position: 'absolute', right: 4, top: 4, width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }
}));

// TEMPORARY (testing bump, 2026-11-29): the version line, redrawn every second so the knock numbers are live.
function KnockLine({ style }: { style: any }) {
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 1000); return () => clearInterval(t); }, []);
  const k = knockInfo;
  return <Text style={style}>App version {Constants.expoConfig?.version} · update {String(Updates.updateId || 'built-in').slice(0, 8)} · knock {k.on ? 'on' : 'off'} · reads {k.reads} · felt {k.felt} · restarts {k.restarts} · peak {k.peak.toFixed(2)} · jump {k.jumpMax.toFixed(2)}{k.error ? ' ' + k.error : ''}</Text>;
}
