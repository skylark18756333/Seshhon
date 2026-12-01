// "Send feedback" in You > App: an idea, a problem or anything else, straight to the Cruzy team's Feedback inbox on
// the Admin website (migration 0070, send_feedback). Separate from reporting a person, which goes to Reports.
import Constants from 'expo-constants';
import React, { useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Button } from './Parts';
import { rpc, type ApiError } from './session';
import { C, F, fade, themed } from './theme';

const KINDS: { id: 'idea' | 'problem' | 'other'; label: string }[] = [
  { id: 'idea', label: 'An idea' }, { id: 'problem', label: 'Something broke' }, { id: 'other', label: 'Something else' }
];

export function FeedbackForm({ onSay }: { onSay: (t: string) => void }) {
  const [kind, setKind] = useState<'idea' | 'problem' | 'other'>('idea');
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const send = () => {
    if (body.trim().length < 3) { setError('Write a few words first.'); return; }
    setBusy(true); setError('');
    rpc('send_feedback', { p_kind: kind, p_body: body.trim(), p_version: Constants.expoConfig?.version || null, p_platform: Platform.OS })
      .then(() => { setBody(''); onSay('Thanks! The Cruzy team reads every one.'); }, (e: ApiError) => setError(e.message))
      .finally(() => setBusy(false));
  };
  return (
    <View style={styles.stack}>
      <Text style={styles.muted}>Tell the Cruzy team what you'd love, or what went wrong. To report a person, use Report on their profile instead.</Text>
      <View style={styles.chips}>
        {KINDS.map((k) => (
          <Pressable key={k.id} style={[styles.chip, kind === k.id && styles.chipOn]} onPress={() => setKind(k.id)}
            accessibilityRole="button" accessibilityState={{ selected: kind === k.id }} testID={'feedback-' + k.id}>
            <Text style={[styles.chipText, kind === k.id && styles.chipTextOn]}>{k.label}</Text>
          </Pressable>
        ))}
      </View>
      <TextInput style={styles.input} value={body} onChangeText={setBody} multiline maxLength={1000} placeholder="Type here" placeholderTextColor={C.muted}
        accessibilityLabel="Your feedback" testID="feedback-text" />
      {error ? <Text style={styles.error}>{error}</Text> : null}
      <View style={styles.start}><Button small label={busy ? 'Sending...' : 'Send'} disabled={busy} onPress={send} testID="feedback-send" /></View>
    </View>
  );
}

const styles = themed(() => StyleSheet.create({
  stack: { gap: 12 },
  muted: { color: C.muted, fontFamily: F.body, fontSize: 14, lineHeight: 20 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 20, borderWidth: 1, borderColor: C.line },
  chipOn: { backgroundColor: fade(C.on, 0.18), borderColor: C.on },
  chipText: { color: C.fg, fontFamily: F.body, fontSize: 14 },
  chipTextOn: { fontWeight: '700' },
  input: { minHeight: 110, borderRadius: 14, borderWidth: 1, borderColor: C.line, backgroundColor: C.surface, padding: 14, color: C.fg, fontFamily: F.body, fontSize: 16, textAlignVertical: 'top' },
  error: { color: C.off, fontFamily: F.body, fontSize: 14 },
  start: { alignItems: 'flex-start' }
}));
