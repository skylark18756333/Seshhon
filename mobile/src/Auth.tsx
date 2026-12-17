// Signing up and logging in, as native screens. They show the same things in the same words as welcome(),
// loginScreen(), resetScreen(), emailCard() and tooYoung() in docs/app.js, and the same database
// functions and email-code function are called by the form handlers there (the 'join', 'login',
// 'reset-send', 'reset-new' and 'email-confirm' submit handlers, finishSignUp and saveNewLogin).
// The app opens on Log in (like the website's loginScreen()): Create an account and Are you a venue? sit under it.
// Steps: sign up (name, date of birth, username, password, email, human check) -> the 18+ age check if the
// database asks for it (the last step before the account is made: no account until it is passed, 3 tries, then
// this phone is blocked, see AgeCheck) -> confirm the email with a 6-digit code ("Later" skips) -> the tour (App.tsx shows it).
// Log in (username or email + password + human check), "Forgot your password?" (a code to the confirmed email),
// and the login code and age check for an account that needs them (App.tsx shows those).
// Only the human check and the provider's age check page are web pages, in a small WebView (HumanCheck, AgeWeb).
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Linking, Platform, StyleSheet, Text, TextInput, View } from 'react-native';
import AgeCheck, { AgeBlocked } from './AgeCheck';
import { loadAge } from './api';
import { Field, Page, Password, styles } from './Forms';
import HumanCheck, { type HumanCheckHandle } from './HumanCheck';
import { Button, Toast } from './Parts';
import {
  currentSession, emailCode, isAgeBlocked, emailLoginName, googleSignInUrl, isGoogleSession, isUnderage, jwtClaims, lastUsername, pendingInvite, refreshSession, rememberPhone, rememberUsername,
  rpc, sessionFromLink, setSession, setTourPending, setUnderage, signInAnonymously, signInWithPassword, type ApiError
} from './session';
import { C, F } from './theme';

// Apple's rule 4.8: an iPhone app that offers Google sign-in must also offer Sign in with Apple. Until that is built,
// iPhones get username sign-up and login only (Google accounts can still log in on Android or the website).
const GOOGLE_OK = Platform.OS !== 'ios';

const SITE = 'https://cruzy.au/';
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[A-Za-z]{2,}$/;

export type AuthStart = 'join' | 'login';
export type AuthDone = { tour?: boolean; you?: boolean; note?: string };
type Screen = 'join' | 'login' | 'reset' | 'tooyoung' | 'blocked' | 'age' | 'email' | 'google';
type Login = { username: string; password: string; email: string };
type Waiting = { name: string; dob: string; login?: Login; google?: string };

// Today's date on this phone (local time, anywhere in Australia), as YYYY-MM-DD.
function todayPerth(): string { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
function eighteenYearsAgo(): string {
  const t = todayPerth().split('-');
  return (Number(t[0]) - 18) + '-' + t[1] + '-' + t[2];   // someone born on or before this date is 18 or over
}
// The date of birth is typed as DD/MM/YYYY (the slashes go in by themselves); the database takes YYYY-MM-DD.
function dobText(raw: string): string {
  const d = raw.replace(/\D/g, '').slice(0, 8);
  return d.length > 4 ? d.slice(0, 2) + '/' + d.slice(2, 4) + '/' + d.slice(4) : d.length > 2 ? d.slice(0, 2) + '/' + d.slice(2) : d;
}
function dobIso(text: string): string {
  const m = text.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (!m) return '';
  const d = new Date(Date.UTC(Number(m[3]), Number(m[2]) - 1, Number(m[1])));
  if (d.getUTCFullYear() !== Number(m[3]) || d.getUTCMonth() !== Number(m[2]) - 1 || d.getUTCDate() !== Number(m[1])) return '';
  return m[3] + '-' + m[2] + '-' + m[1];
}

// Under 18 or out of age check tries on this phone: sign-up shows only that screen.
function joinScreen(): Screen { return isUnderage() ? 'tooyoung' : isAgeBlocked() ? 'blocked' : 'join'; }

export default function Auth({ start, note, onDone }: { start: AuthStart; note: string | null; onDone: (r: AuthDone) => void }) {
  const [screen, setScreen] = useState<Screen>(start === 'join' ? joinScreen() : start);
  const [loginName, setLoginName] = useState('');
  const [loginNote, setLoginNote] = useState<string | null>(null);
  const [waiting, setWaiting] = useState<Waiting | null>(null);
  const [emailStep, setEmailStep] = useState<{ email: string; hint: string } | null>(null);
  const ticket = useRef<string | null>(null);   // straight after a password reset, the next login doesn't need the email code
  const [toast, setToast] = useState<string | null>(note);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const say = useCallback((text: string) => {
    setToast(text);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 3600);
  }, []);
  useEffect(() => { if (note) say(note); return () => { if (toastTimer.current) clearTimeout(toastTimer.current); }; }, []);

  // The details were checked and the 18+ check is out of the way (finishSignUp and saveNewLogin in docs/app.js).
  const finishSignUp = useCallback(async (w: Waiting) => {
    await rpc('api_sign_up', { p_name: w.name, p_birth_date: w.dob });
    setTourPending();   // the tour after sign-up; App.tsx shows it once the email step is done
    setWaiting(null);
    // Signed in with Google: just the username (no password, and Google already has their email).
    if (w.google) {
      try { const r = await rpc('save_google_username', { p_username: w.google }); rememberUsername(r.username); onDone({ tour: true }); }
      catch (e) { onDone({ tour: true, you: true, note: (e as Error).message }); }
      return;
    }
    if (!w.login) { onDone({ tour: true }); return; }
    const login = w.login;
    try {
      const r = await rpc('save_account', { p_username: login.username, p_password: login.password });
      rememberUsername(r.username);
      // Then a code to confirm the email. The account is saved either way; the email can be added later on the You page.
      let step: { email: string; hint: string } | null = null;
      if (login.email) {
        try { const sent = await emailCode('setup', { email: login.email }); step = { email: login.email, hint: sent.hint || '' }; }
        catch (x) { say((x as Error).message); }
      }
      if (!step) { onDone({ tour: true }); return; }
      setEmailStep(step);
      setScreen('email');
    } catch (e) {
      onDone({ tour: true, you: true, note: (e as Error).message + ' Pick another username below.' });
    }
  }, [onDone, say]);

  // Back from Google (Continue with Google): a known account goes straight in; a new one picks a name and username.
  const afterGoogle = useCallback(async () => {
    try {
      const st = await rpc('google_account_state');
      if (st && st.profile) { onDone({}); return; }
      setScreen(isUnderage() ? 'tooyoung' : isAgeBlocked() ? 'blocked' : 'google');
    } catch (x) { say((x as Error).message); }
  }, [onDone, say]);
  useEffect(() => {
    const take = (url: string | null) => {
      const r = sessionFromLink(url);
      if (r === true) afterGoogle();
      else if (r) say(r);
    };
    Linking.getInitialURL().then(take).catch(() => {});
    const sub = Linking.addEventListener('url', ({ url }) => take(url));
    // Signed in with Google earlier but the account was never finished (the app was closed half way).
    if (isGoogleSession()) afterGoogle();
    return () => sub.remove();
  }, [afterGoogle, say]);
  const google = () => { Linking.openURL(googleSignInUrl()).catch(() => say("Couldn't open Google. Try again.")); };

  /* ---------- the screens ---------- */
  if (screen === 'tooyoung') {
    return (
      <View style={styles.fill}>
        <Page>
          <Text style={styles.h1}>Cruzy is for people aged 18 and over.</Text>
          <Text style={styles.muted}>We can't set up an account for you. If you entered your date of birth wrongly, contact us through the Privacy Policy page.</Text>
        </Page>
      </View>
    );
  }
  if (screen === 'blocked') {
    return <View style={styles.fill}><AgeBlocked onLogin={() => setScreen('login')} /></View>;
  }
  if (screen === 'google') {
    return (
      <View style={styles.fill}>
        <GoogleFinish
          onTooYoung={() => { setUnderage(); setScreen('tooyoung'); }}
          onOther={() => { setSession(null); setScreen('join'); }}
          onReady={async (w) => {
            const age = await loadAge();
            if (age.required && !age.passed) { setWaiting(w); setScreen('age'); return; }
            await finishSignUp(w);
          }}
        />
        <Toast text={toast} />
      </View>
    );
  }
  if (screen === 'age') {
    return <View style={styles.fill}><AgeCheck signUp onPassed={() => finishSignUp(waiting as Waiting)} /><Toast text={toast} /></View>;
  }
  if (screen === 'email' && emailStep) {
    return (
      <View style={styles.fill}>
        <EmailConfirm
          step={emailStep}
          onSay={say}
          onConfirmed={() => { setEmailStep(null); onDone({ tour: true }); }}
          onLater={() => { setEmailStep(null); onDone({ tour: true }); }}
        />
        <Toast text={toast} />
      </View>
    );
  }
  if (screen === 'reset') {
    return (
      <View style={styles.fill}>
        <Reset
          initial={loginName}
          onBack={() => setScreen('login')}
          onReset={(username, ticketValue) => {
            // The temporary sign-in was only for the reset; log in with the new password next.
            ticket.current = ticketValue;
            setSession(null);
            setLoginName(username);
            setLoginNote('Your password is changed. Log in with your username ' + username + ' and your new password.');
            setScreen('login');
          }}
        />
        <Toast text={toast} />
      </View>
    );
  }
  if (screen === 'login') {
    return (
      <View style={styles.fill}>
        <Login
          initial={loginName}
          note={loginNote}
          onReset={(name) => { setLoginName(name); setLoginNote(null); setScreen('reset'); }}
          onJoin={() => setScreen(joinScreen())}
          onGoogle={google}
          onLoggedIn={async () => {
            // Straight after a password reset, this login doesn't need the email code.
            const t = ticket.current; ticket.current = null;
            if (t) { try { const ok = await rpc('two_step_use_ticket', { p_ticket: t }); if (ok) await refreshSession(); } catch (e) {} }
            onDone({});
          }}
        />
        <Toast text={toast} />
      </View>
    );
  }
  return (
    <View style={styles.fill}>
      <Join
        onLogin={() => setScreen('login')}
        onGoogle={google}
        onTooYoung={() => { setUnderage(); setScreen('tooyoung'); }}
        onReady={async (w) => {
          // The 18+ check, if the database asks for it, comes before the account is made.
          const age = await loadAge();
          if (age.required && !age.passed) { setWaiting(w); setScreen('age'); return; }
          await finishSignUp(w);
        }}
      />
      <Toast text={toast} />
    </View>
  );
}

/* ---------- sign up (welcome() and the 'join' form) ---------- */
// Before anyone makes an account, a short box says what Cruzy never keeps (first and biggest) and what it does
// keep, with a link to the full policy. The same words are in welcome() in docs/app.js.
export const NEVER_KEEP = [
  'Your location. Maps work it out on your phone.',
  "Your friend messages. They're scrambled so even we can't read them.",
  'Selfies or ID photos from the age check.',
  'Your full date of birth.',
  'Catch-up chats once the catch-up ends.'
];
export const WE_KEEP = 'Your name, username, email, photos, friends and plans, so the app works. Never sold, never used for ads.';
function DataPromise() {
  return (
    <View style={dp.box}>
      <Text style={dp.title}>What Cruzy never keeps</Text>
      {NEVER_KEEP.map((t) => (
        <View key={t} style={dp.row}><Text style={dp.mark}>✕</Text><Text style={dp.item}>{t}</Text></View>
      ))}
      <Text style={dp.keepTitle}>What we do keep</Text>
      <Text style={[styles.muted, styles.small]}>{WE_KEEP}</Text>
      <Text style={[styles.muted, styles.small, styles.link]} accessibilityRole="link" onPress={() => Linking.openURL(SITE + 'privacy.html').catch(() => {})}>Read the full Privacy Policy</Text>
    </View>
  );
}
const dp = StyleSheet.create({
  box: { borderWidth: 1, borderColor: C.on, borderRadius: 18, padding: 16, gap: 8, backgroundColor: C.surface },
  title: { fontFamily: F.displayBold, fontSize: 18, color: C.fg, marginBottom: 2 },
  row: { flexDirection: 'row', gap: 10, alignItems: 'flex-start' },
  mark: { fontFamily: F.body, fontSize: 15, lineHeight: 22, color: C.on, width: 16, textAlign: 'center' },
  item: { flex: 1, fontFamily: F.body, fontSize: 15, lineHeight: 22, color: C.fg },
  keepTitle: { fontFamily: F.bodyBold, fontSize: 15, color: C.fg, marginTop: 8 }
});

function Join({ onLogin, onGoogle, onTooYoung, onReady }: { onLogin: () => void; onGoogle: () => void; onTooYoung: () => void; onReady: (w: Waiting) => Promise<void> }) {
  const [name, setName] = useState('');
  const [dob, setDob] = useState('');
  const [user, setUser] = useState('');
  const [pass, setPass] = useState('');
  const [email, setEmail] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const check = useRef<HumanCheckHandle>(null);
  const invited = pendingInvite();
  const signedIn = !!currentSession();

  const submit = async () => {
    const fail = (msg: string) => { setError(msg); setBusy(false); };
    const first = name.trim(), birth = dobIso(dob), ju = user.trim().toLowerCase(), je = email.trim();
    if (!first) return fail('Enter your first name to continue.');
    if (!birth || birth < '1900-01-01' || birth > todayPerth()) return fail('Enter your date of birth.');
    if (birth > eighteenYearsAgo()) { onTooYoung(); return; }
    if (!/^[a-z0-9_]{3,20}$/.test(ju)) return fail('Pick a username of 3 to 20 letters, numbers or _.');
    if (pass.length < 10) return fail('Use a password of at least 10 characters.');
    if (!EMAIL_RE.test(je)) return fail('Enter your email address. Login codes go there.');
    setBusy(true); setError('');
    try {
      if (!currentSession()) await signInAnonymously(await (check.current ? check.current.take() : Promise.resolve('')));
      // An older database without username_free() just skips this early check; save_account still refuses a taken name.
      let free: boolean = true;
      try { free = await rpc('username_free', { p_username: ju }); } catch (x) { if (!(x as ApiError).missing) throw x; }
      if (free === false) throw new Error('That username is taken. Try another.');
      await onReady({ name: first, dob: birth, login: { username: ju, password: pass, email: je } });
    } catch (x) { fail((x as Error).message); return; }
    setBusy(false);
  };

  return (
    <Page>
      <Text style={styles.h1}>The social app that gets you off the apps and out with your mates.</Text>
      <Text style={styles.muted}>{invited ? 'A friend invited you. Sign up and they will get your friend request.' : "Go green when you're keen, see which friends are too, and pick a place together."}</Text>
      <DataPromise />
      {GOOGLE_OK ? <Button ghost label="Continue with Google" onPress={onGoogle} testID="google" /> : null}
      {GOOGLE_OK ? <Text style={[styles.muted, styles.small, { textAlign: 'center' }]}>or sign up with a username</Text> : null}
      <View style={styles.stack16}>
        <Field label="Your first name">
          <TextInput style={styles.input} value={name} onChangeText={setName} autoComplete="given-name" textContentType="givenName" maxLength={24} accessibilityLabel="Your first name" />
        </Field>
        <Field label="Date of birth" note="Cruzy is for people aged 18 and over. We only use this to check your age and do not keep it.">
          <TextInput style={styles.input} value={dob} onChangeText={(t) => setDob(dobText(t))} keyboardType="number-pad" placeholder="DD/MM/YYYY" placeholderTextColor={C.muted}
            autoComplete="birthdate-full" maxLength={10} accessibilityLabel="Date of birth" />
        </Field>
        <Field label="Pick a username" note="3 to 20 letters, numbers or _. Friends add you with it.">
          <TextInput style={styles.input} value={user} onChangeText={setUser} autoComplete="username-new" autoCapitalize="none" autoCorrect={false} spellCheck={false} maxLength={20} accessibilityLabel="Pick a username" />
        </Field>
        <Field label="Make a password" note="At least 10 characters. You use it to log in on another phone.">
          <Password value={pass} onChange={setPass} label="Make a password" />
        </Field>
        <Field label="Your email" note="We email you a code to confirm it, and again whenever you log in on a new phone. Nobody else ever sees it.">
          <TextInput style={styles.input} value={email} onChangeText={setEmail} onSubmitEditing={submit} keyboardType="email-address" autoComplete="email" autoCapitalize="none" autoCorrect={false}
            spellCheck={false} maxLength={254} accessibilityLabel="Your email" />
        </Field>
        {signedIn ? null : <HumanCheck ref={check} onWait={setChecking} />}
        {error ? <Text style={styles.error}>{error}</Text> : null}
        <Button label={checking ? "Checking you're human…" : 'Get started'} disabled={busy} onPress={submit} />
        <Text style={[styles.muted, styles.small]}>
          By continuing you agree to the <Text style={styles.link} onPress={() => Linking.openURL(SITE + 'terms.html').catch(() => {})}>Terms</Text> and{' '}
          <Text style={styles.link} onPress={() => Linking.openURL(SITE + 'privacy.html').catch(() => {})}>Privacy Policy</Text>.
        </Text>
      </View>
      <Button ghost label="Back to log in" onPress={onLogin} />
    </Page>
  );
}

/* ---------- first Google sign-in: name, date of birth and username (googleFinish() and the 'google-finish' form) ---------- */
function GoogleFinish({ onTooYoung, onOther, onReady }: { onTooYoung: () => void; onOther: () => void; onReady: (w: Waiting) => Promise<void> }) {
  const s = currentSession();
  const md = (s ? jwtClaims(s.access_token).user_metadata : null) || {};
  const [name, setName] = useState(String(md.given_name || String(md.full_name || md.name || '').split(' ')[0] || '').slice(0, 24));
  const [dob, setDob] = useState('');
  const [user, setUser] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    const fail = (msg: string) => { setError(msg); setBusy(false); };
    const first = name.trim(), birth = dobIso(dob), gu = user.trim().toLowerCase();
    if (!first) return fail('Enter your first name to continue.');
    if (!birth || birth < '1900-01-01' || birth > todayPerth()) return fail('Enter your date of birth.');
    if (birth > eighteenYearsAgo()) { onTooYoung(); return; }
    if (!/^[a-z0-9_]{3,20}$/.test(gu)) return fail('Pick a username of 3 to 20 letters, numbers or _.');
    setBusy(true); setError('');
    try {
      let free: boolean = true;
      try { free = await rpc('username_free', { p_username: gu }); } catch (x) { if (!(x as ApiError).missing) throw x; }
      if (free === false) throw new Error('That username is taken. Try another.');
      await onReady({ name: first, dob: birth, google: gu });
    } catch (x) { fail((x as Error).message); return; }
    setBusy(false);
  };

  return (
    <Page>
      <Text style={styles.h1}>Nearly there</Text>
      <Text style={styles.muted}>You're signed in with Google. Pick the name your friends see and a username, and you're in.</Text>
      <View style={styles.stack16}>
        <Field label="Your first name">
          <TextInput style={styles.input} value={name} onChangeText={setName} autoComplete="given-name" textContentType="givenName" maxLength={24} accessibilityLabel="Your first name" />
        </Field>
        <Field label="Date of birth" note="Cruzy is for people aged 18 and over. We only use this to check your age and do not keep it.">
          <TextInput style={styles.input} value={dob} onChangeText={(t) => setDob(dobText(t))} keyboardType="number-pad" placeholder="DD/MM/YYYY" placeholderTextColor={C.muted}
            autoComplete="birthdate-full" maxLength={10} accessibilityLabel="Date of birth" />
        </Field>
        <Field label="Pick a username" note="3 to 20 letters, numbers or _. Friends add you with it.">
          <TextInput style={styles.input} value={user} onChangeText={setUser} onSubmitEditing={submit} autoComplete="username-new" autoCapitalize="none" autoCorrect={false} spellCheck={false} maxLength={20} accessibilityLabel="Pick a username" />
        </Field>
        {error ? <Text style={styles.error}>{error}</Text> : null}
        <Button label="Finish" disabled={busy} onPress={submit} />
        <Text style={[styles.muted, styles.small]}>
          By continuing you agree to the <Text style={styles.link} onPress={() => Linking.openURL(SITE + 'terms.html').catch(() => {})}>Terms</Text> and{' '}
          <Text style={styles.link} onPress={() => Linking.openURL(SITE + 'privacy.html').catch(() => {})}>Privacy Policy</Text>.
        </Text>
      </View>
      <Button ghost label="Use a different account" onPress={onOther} />
    </Page>
  );
}

/* ---------- log in (loginScreen() and the 'login' form) ---------- */
function Login({ initial, note, onJoin, onGoogle, onReset, onLoggedIn }: { initial: string; note: string | null; onJoin: () => void; onGoogle: () => void; onReset: (name: string) => void; onLoggedIn: () => Promise<void> }) {
  const [user, setUser] = useState(initial);
  const [pass, setPass] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const check = useRef<HumanCheckHandle>(null);
  const invited = pendingInvite();
  // The username used last time is filled in (LAST_USER_KEY in docs/app.js).
  useEffect(() => {
    if (initial) return;
    const last = lastUsername();
    if (last) setUser(last);
  }, []);

  const submit = async () => {
    const lu = user.trim();
    const fail = (msg: string) => { setError(msg); setBusy(false); };
    if (!lu || !pass) return fail('Enter your username or email, and your password.');
    setBusy(true); setError('');
    try {
      const token = await (check.current ? check.current.take() : Promise.resolve(''));
      const name = lu.indexOf('@') > 0 ? await emailLoginName(lu, pass) : lu;
      await signInWithPassword(name, pass, token);
      rememberUsername(lu.toLowerCase());
      await onLoggedIn();
    } catch (x) { fail((x as Error).message); }
  };

  return (
    <Page>
      <Text style={styles.h1}>Log in</Text>
      {note ? <Text style={styles.muted}>{note}</Text> : null}
      <View style={styles.stack16}>
        <Field label="Username or email">
          <TextInput style={styles.input} value={user} onChangeText={setUser} autoComplete="username" autoCapitalize="none" autoCorrect={false} spellCheck={false} maxLength={254} accessibilityLabel="Username or email" />
        </Field>
        <Field label="Password">
          <Password value={pass} onChange={setPass} onSubmit={submit} label="Password" current />
        </Field>
        <HumanCheck ref={check} onWait={setChecking} />
        {error ? <Text style={styles.error}>{error}</Text> : null}
        <Button label={checking ? "Checking you're human…" : 'Log in'} disabled={busy} onPress={submit} />
        {GOOGLE_OK ? <Button ghost label="Continue with Google" onPress={onGoogle} testID="google" /> : null}
      </View>
      <Button ghost label="Forgot your password?" onPress={() => onReset(user.trim())} />
      <View style={styles.stack12}>
        <Text style={[styles.muted, { textAlign: 'center' }]}>{invited ? "A friend invited you. Make an account and they'll get your friend request." : 'New to Cruzy?'}</Text>
        <Button ghost label="Create an account" onPress={onJoin} testID="create-account" />
      </View>
      <View style={au.venue}>
        <Text style={[styles.body, styles.strong, { flex: 1 }]}>Are you a venue?</Text>
        <Button small ghost label="Click here" onPress={() => Linking.openURL(SITE + '?venue=1').catch(() => {})} testID="venue" />
      </View>
      <Text style={[styles.muted, styles.small, { textAlign: 'center', marginTop: -12 }]}>Venue accounts are run on cruzy.au from a computer.</Text>
    </Page>
  );
}

const au = StyleSheet.create({
  venue: { flexDirection: 'row', alignItems: 'center', gap: 12, borderWidth: 1, borderColor: C.line, borderRadius: 18, paddingVertical: 12, paddingHorizontal: 16, backgroundColor: C.surface }
});

/* ---------- forgot your password: a code to the confirmed email (resetScreen() and the 'reset-send' and 'reset-new' forms) ---------- */
function Reset({ initial, onBack, onReset }: { initial: string; onBack: () => void; onReset: (username: string, ticket: string | null) => void }) {
  const [email, setEmail] = useState(initial.indexOf('@') > 0 ? initial : '');
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [pass, setPass] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const check = useRef<HumanCheckHandle>(null);
  const signedIn = !!currentSession();
  const fail = (msg: string) => { setError(msg); setBusy(false); };

  const send = async () => {
    const se = email.trim().toLowerCase();
    if (!EMAIL_RE.test(se)) return fail('Enter the email you confirmed for Cruzy.');
    setBusy(true); setError('');
    try {
      if (!currentSession()) await signInAnonymously(await (check.current ? check.current.take() : Promise.resolve('')));
      await emailCode('reset', { email: se });
      setSentTo(se); setBusy(false);
    } catch (x) { fail((x as Error).message); }
  };
  const submit = async () => {
    const nc = code.replace(/\D/g, '');
    if (nc.length !== 6) return fail('Enter the 6-digit code from the email.');
    if (pass.length < 10) return fail('Use a password of at least 10 characters.');
    if (!currentSession()) { setSentTo(null); return; }
    setBusy(true); setError('');
    try {
      const r = await rpc('reset_password', { p_email: sentTo, p_code: nc, p_password: pass });
      if (!r || !r.ok) return fail((r && r.message) || "That didn't work. Try again.");
      onReset(r.username, r.ticket || null);
    } catch (x) { fail((x as Error).message); }
  };

  return (
    <Page>
      <Text style={styles.h1}>Forgot your password?</Text>
      {sentTo ? (
        <>
          <Text style={styles.muted}>If {sentTo} has a Cruzy account, we sent it a 6-digit code. Check your junk folder too.</Text>
          <View style={styles.stack16}>
            <Field label="Code from the email">
              <TextInput style={styles.input} value={code} onChangeText={setCode} keyboardType="number-pad" autoComplete="one-time-code" maxLength={7} accessibilityLabel="Code from the email" />
            </Field>
            <Field label="New password" note="At least 10 characters.">
              <Password value={pass} onChange={setPass} onSubmit={submit} label="New password" />
            </Field>
            {error ? <Text style={styles.error}>{error}</Text> : null}
            <Button label="Set new password" disabled={busy} onPress={submit} />
          </View>
          <Button ghost label="Use a different email, or send a new code" onPress={() => { setSentTo(null); setCode(''); setError(''); }} />
        </>
      ) : (
        <>
          <Text style={styles.muted}>Enter the email you confirmed for Cruzy. We'll send it a code to choose a new password.</Text>
          <View style={styles.stack16}>
            <Field label="Email">
              <TextInput style={styles.input} value={email} onChangeText={setEmail} keyboardType="email-address" autoComplete="email" autoCapitalize="none" autoCorrect={false} spellCheck={false} maxLength={254} accessibilityLabel="Email" />
            </Field>
            {signedIn ? null : <HumanCheck ref={check} onWait={setChecking} />}
            {error ? <Text style={styles.error}>{error}</Text> : null}
            <Button label={checking ? "Checking you're human…" : 'Email me a code'} disabled={busy} onPress={send} />
          </View>
        </>
      )}
      <Button ghost label="Back" onPress={onBack} />
    </Page>
  );
}

/* ---------- confirming the email right after sign-up (emailCard() and the 'email-confirm' form) ---------- */
function EmailConfirm({ step, onSay, onConfirmed, onLater }: { step: { email: string; hint: string }; onSay: (t: string) => void; onConfirmed: () => void; onLater: () => void }) {
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  // Tapping "Confirm my email" in the email (0092) confirms it from anywhere: notice that and carry on.
  useEffect(() => {
    let done = false;
    const timer = setInterval(() => {
      rpc('my_account').then((a) => {
        if (done || !a || !a.email || a.pending_email) return;
        done = true; clearInterval(timer);
        onSay('Email confirmed. New logins will ask for a code from it.');
        rememberPhone();
        onConfirmed();
      }, () => {});
    }, 3000);
    return () => { done = true; clearInterval(timer); };
  }, []);

  const submit = async () => {
    const digits = code.replace(/\D/g, '');
    if (digits.length !== 6) { setError('Enter the 6-digit code from the email.'); return; }
    setBusy(true); setError('');
    try {
      const r = await rpc('two_step_check', { p_code: digits });
      if (!r || !r.ok) { setError((r && r.message) || "That didn't work. Try again."); setBusy(false); return; }
      onSay('Email confirmed. New logins will ask for a code from it.');
      rememberPhone();   // the phone that confirmed the email doesn't need a code at its next login
      onConfirmed();
    } catch (x) { setError((x as Error).message); setBusy(false); }
  };

  return (
    <Page>
      <View style={styles.stack12}>
        <Text style={styles.h2}>Confirm your email</Text>
        <Text style={[styles.muted, styles.small]}>We sent a 6-digit code to <Text style={styles.strong}>{step.hint}</Text>. Once it's confirmed, every new login asks for a code from this email as well as your password.</Text>
        <Field label="Code from the email">
          <TextInput style={styles.input} value={code} onChangeText={setCode} onSubmitEditing={submit} keyboardType="number-pad" autoComplete="one-time-code" textContentType="oneTimeCode"
            maxLength={7} autoCorrect={false} accessibilityLabel="Code from the email" />
        </Field>
        {error ? <Text style={styles.error}>{error}</Text> : null}
        <Button label="Confirm email" disabled={busy} onPress={submit} />
        <View style={styles.row}>
          <Button small ghost label="Send again" onPress={() => { emailCode('setup', { email: step.email }).then(() => onSay('Code sent again.'), (x: Error) => onSay(x.message)); }} />
          <Button small ghost label="Later" onPress={onLater} />
        </View>
      </View>
    </Page>
  );
}
