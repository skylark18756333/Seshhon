// "Check your email" / "Enter your app code": after the password, a login on an account with email codes or an
// authenticator app (0034) waits here for a code. The words and steps are those of twoStepScreen() and the two-step
// form in docs/app.js. With the app turned on, its code is asked for first, and an email code is the backup.
import React, { useEffect, useRef, useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';
import { Button } from './Parts';
import Icon from './Icon';
import { Field, Page, styles } from './Forms';
import { currentSession, emailCode, forgetPhone, refreshSession, rememberPhone, rpc } from './session';
import { C } from './theme';

export default function TwoStep({ onDone, onCancel }: { onDone: () => void; onCancel: () => void }) {
  const [ways, setWays] = useState<{ app: boolean; email: boolean } | null>(null);
  const [mode, setMode] = useState<'app' | 'email'>('email');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [code, setCode] = useState('');
  const [remember, setRemember] = useState(true);
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);

  const send = () => {
    setNote('Sending a code...'); setError('');
    emailCode('login').then((r) => {
      if (alive.current) setNote('We sent a 6-digit code to ' + r.hint + '. It works for 10 minutes.');
    }, (x: Error) => {
      if (alive.current) { setNote(''); setError(x.message); }
    });
  };
  // Which codes this account uses (an older database without 0034 has email codes only).
  useEffect(() => {
    rpc('two_step_state').then((t) => {
      if (!alive.current) return;
      const w = { app: !!(t && t.app), email: !(t && t.app) || !!(t && t.email) };
      setWays(w); setMode(w.app ? 'app' : 'email');
      if (!w.app) send();
    }, () => { if (alive.current) { setWays({ app: false, email: true }); send(); } });
  }, []);
  const byApp = mode === 'app';
  // The email also has a "Verify me" button (0092). Tapped on any phone or computer, it lets this sign-in in,
  // so keep checking and move on by ourselves when it has.
  const rememberRef = useRef(remember); rememberRef.current = remember;
  useEffect(() => {
    if (byApp) return;
    let done = false;
    const timer = setInterval(() => {
      rpc('two_step_state').then(async (t) => {
        if (done || !alive.current || !t || t.needed !== false) return;
        done = true; clearInterval(timer);
        await refreshSession();
        if (rememberRef.current) await rememberPhone();
        else { const s = currentSession(); if (s && s.user_id) forgetPhone(s.user_id); }
        onDone();
      }, () => {});
    }, 3000);
    return () => { done = true; clearInterval(timer); };
  }, [byApp]);

  const submit = async () => {
    const digits = code.replace(/\D/g, '');
    if (digits.length !== 6) { setError(byApp ? 'Enter the 6-digit code from your authenticator app.' : 'Enter the 6-digit code from the email.'); return; }
    setBusy(true); setError('');
    try {
      const r = await rpc(byApp ? 'totp_check' : 'two_step_check', { p_code: digits });
      if (!r || !r.ok) { setError((r && r.message) || "That didn't work. Try again."); setBusy(false); return; }
      // A fresh sign-in token, now with full access.
      await refreshSession();
      if (remember) await rememberPhone();
      else { const s = currentSession(); if (s && s.user_id) forgetPhone(s.user_id); }
      onDone();
    } catch (x) {
      if (alive.current) { setError((x as Error).message); setBusy(false); }
    }
  };

  return (
    <Page>
      <Text style={styles.h1}>{byApp ? 'Enter your app code' : 'Check your email'}</Text>
      {byApp ? <Text style={styles.muted}>Open your authenticator app and type the 6-digit code it shows for Cruzy.</Text> : note ? <Text style={styles.muted}>{note}</Text> : null}
      <View style={styles.stack16}>
        <Field label={byApp ? 'Code from your authenticator app' : 'Code from the email'}>
          <TextInput style={styles.input} value={code} onChangeText={setCode} onSubmitEditing={submit} keyboardType="number-pad"
            autoComplete="one-time-code" textContentType="oneTimeCode" maxLength={7} autoCorrect={false} accessibilityLabel={byApp ? 'Code from your authenticator app' : 'Code from the email'} />
        </Field>
        <Pressable style={styles.check} onPress={() => setRemember((x) => !x)} accessibilityRole="checkbox" accessibilityState={{ checked: remember }}
          accessibilityLabel="Remember this phone for 30 days">
          <View style={[styles.box, remember && styles.boxOn]}>{remember ? <Icon name="tick" size={16} colour={C.accentInk} /> : null}</View>
          <Text style={styles.body}>Remember this phone for 30 days</Text>
        </Pressable>
        {error ? <Text style={styles.error}>{error}</Text> : null}
        <Button label="Log in" disabled={busy} onPress={submit} />
      </View>
      <View style={styles.stack12}>
        {byApp
          ? (ways && ways.email ? <Button ghost label="Email me a code instead" onPress={() => { setMode('email'); setCode(''); send(); }} /> : null)
          : <Button ghost label="Send a new code" onPress={send} />}
        {!byApp && ways && ways.app ? <Button ghost label="Use your authenticator app instead" onPress={() => { setMode('app'); setCode(''); setError(''); }} /> : null}
        <Button ghost label="Cancel" onPress={onCancel} />
      </View>
    </Page>
  );
}
