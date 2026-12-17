// "Last step: quick age check": the third-party 18+ check, in the same words as ageCheck() and finishAgeCheck() in
// docs/app.js. The provider's own page opens in a window (AgeWeb) and sends the person back here, then the database
// is asked how it went. It is the last step of sign-up: no account is made until it is passed. Each person gets
// 3 tries (migration 0097); after the 3rd failed try this phone is blocked and only AgeBlocked shows.
// Also used for an older account that still needs the check.
import Constants from 'expo-constants';
import React, { useEffect, useRef, useState } from 'react';
import { Linking, Text, View } from 'react-native';
import AgeWeb from './AgeWeb';
import { loadAge, type Age } from './api';
import { Button } from './Parts';
import { Page, styles } from './Forms';
import { ageCheckCall, ageCheckDevice, isAgeBlocked, setAgeBlocked, setSession, type ApiError } from './session';

const WEB_URL: string = (Constants.expoConfig?.extra?.webUrl as string) || 'https://cruzy.au/';
const PROVIDER_NAMES: Record<string, string> = { yoti: 'Yoti', didit: 'Didit' };
export const SUPPORT_EMAIL = 'support@cruzy.au';
const OUT_OF_TRIES = /all 3 age check tries/;

// Shown once the 3 tries are used up (blockedScreen() in docs/app.js).
export function AgeBlocked({ onLogin }: { onLogin?: () => void }) {
  const mail = () => Linking.openURL('mailto:' + SUPPORT_EMAIL + '?subject=' + encodeURIComponent('Cruzy age check')).catch(() => {});
  return (
    <Page>
      <Text style={styles.h1}>We can't make a Cruzy account for you</Text>
      <Text style={styles.muted}>Cruzy is for people aged 18 and over, and the age check didn't pass after 3 tries, so sign-up is blocked.</Text>
      <Text style={styles.muted}>If you are 18 or over and think this is a mistake, contact support and we'll look into it.</Text>
      <Button label="Contact support" onPress={mail} />
      <Text style={[styles.muted, styles.small, { textAlign: 'center' }]}>{SUPPORT_EMAIL}</Text>
      {onLogin ? <Button ghost label="Back to log in" onPress={onLogin} /> : null}
    </Page>
  );
}

export default function AgeCheck({ onPassed, signUp }: { onPassed: () => void | Promise<void>; signUp?: boolean }) {
  const [age, setAge] = useState<Age | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [url, setUrl] = useState<string | null>(null);
  const [started, setStarted] = useState(false);
  const [blocked, setBlocked] = useState(isAgeBlocked());
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);

  // Out of tries: this phone shows only the blocked screen from now on, and the half-made sign-up is gone.
  const block = () => {
    setAgeBlocked();
    setBlocked(true);
    if (signUp) setSession(null);
  };

  const finish = async () => {
    setBusy(true); setNote('');
    try {
      const r = await ageCheckCall('finish');
      const result = r && r.result;
      if (r && r.blocked) { if (alive.current) block(); return; }
      const fresh = await loadAge();
      if (!alive.current) return;
      setAge(fresh);
      if (result === 'passed') { await onPassed(); return; }
      if (result === 'pending') setNote('Your check is still being looked at. This can take a few minutes.');
      else if (result === 'failed') {
        const left = typeof r.tries_left === 'number' ? r.tries_left : fresh.tries_left;
        setNote("We couldn't confirm you're 18 or over." + (typeof left === 'number' ? ' You have ' + left + (left === 1 ? ' try' : ' tries') + ' left.' : '') + ' You can try again, for example with ID.');
      }
    } catch (x) {
      if (alive.current && !(x as ApiError).signedOut) setNote((x as Error).message);
    }
    if (alive.current) setBusy(false);
  };

  // Opened again while a check is still being looked at (or after the provider sent the person back): ask how it went.
  useEffect(() => {
    if (blocked) return;
    loadAge().then((a) => {
      if (!alive.current) return;
      setAge(a);
      if (a.blocked) { block(); return; }
      if (a.pending) finish();
    }).catch(() => {});
  }, []);

  const start = async () => {
    setBusy(true); setNote('');
    try {
      const r = await ageCheckCall('start', { return_to: WEB_URL, device: ageCheckDevice() });
      if (!/^https?:\/\//.test(String(r && r.url))) throw new Error('The age check is not working right now. Try again soon.');
      setStarted(true);
      setUrl(r.url);   // the provider's page sends the person back here with ?age_check=done
    } catch (x) {
      if (OUT_OF_TRIES.test((x as Error).message)) { block(); return; }
      setNote((x as Error).message);
    }
    setBusy(false);
  };

  if (blocked) return <AgeBlocked />;
  const who = PROVIDER_NAMES[(age && age.provider) || ''] || 'Our age check partner';
  const pending = started || !!(age && age.pending);
  const left = age && typeof age.tries_left === 'number' ? age.tries_left : 3;
  return (
    <Page>
      <Text style={styles.h1}>{signUp ? 'Last step: quick age check' : 'Quick age check'}</Text>
      <Text style={styles.muted}>Cruzy is for people aged 18 and over{signUp ? ', so your account is only made once you pass' : ''}. {who} checks your age with a quick selfie. If it can't tell from your face, it asks you to show ID instead.</Text>
      <Text style={styles.muted}>You get {left === 3 ? '3 tries' : left + (left === 1 ? ' try' : ' tries') + ' left'}. If the check doesn't pass after 3 tries, you can't sign up.</Text>
      <Text style={[styles.muted, styles.small]}>
        {who} only tells us whether you passed. Cruzy never sees or keeps your photo or ID. See the{' '}
        <Text style={styles.link} onPress={() => Linking.openURL(WEB_URL + 'privacy.html').catch(() => {})}>Privacy Policy</Text>.
      </Text>
      {note ? <Text style={styles.error}>{note}</Text> : null}
      <View style={styles.stack12}>
        {pending ? (
          <>
            <Button label="I've finished, check again" disabled={busy} onPress={finish} />
            <Button ghost label="Start again" disabled={busy} onPress={start} />
          </>
        ) : <Button label="Start age check" disabled={busy} onPress={start} />}
      </View>
      {url ? <AgeWeb url={url} onReturn={() => { setUrl(null); finish(); }} onClose={() => setUrl(null)} /> : null}
    </Page>
  );
}
