// Crewzy's own pop-up, in place of the phone's plain grey Alert: a sheet that slides up from the bottom in the app's
// look (all three themes), with big thumb-sized buttons. ask() takes the same things as Alert.alert, so any screen can
// call it; AskHost (in App.tsx) draws it.
import React, { useEffect, useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { C, F, themed } from './theme';

export type AskButton = { text: string; style?: 'default' | 'cancel' | 'destructive'; onPress?: () => void };
type Asking = { title: string; body?: string; buttons: AskButton[] };

let show: ((a: Asking | null) => void) | null = null;
export function ask(title: string, body?: string, buttons?: AskButton[]) {
  const list = buttons && buttons.length ? buttons : [{ text: 'OK' }];
  if (show) show({ title, body, buttons: list });
}

export function AskHost() {
  const [a, setA] = useState<Asking | null>(null);
  const inset = useSafeAreaInsets();
  useEffect(() => { show = setA; return () => { show = null; }; }, []);
  if (!a) return null;
  const cancel = a.buttons.find((b) => b.style === 'cancel');
  const pick = (b?: AskButton) => { setA(null); if (b && b.onPress) setTimeout(b.onPress, 0); };
  const main = a.buttons.filter((b) => b.style !== 'cancel');
  return (
    <Modal transparent animationType="slide" visible onRequestClose={() => pick(cancel)} statusBarTranslucent>
      <Pressable style={styles.shade} onPress={() => pick(cancel)} accessibilityLabel="Close" />
      <View style={[styles.sheet, { paddingBottom: 16 + inset.bottom }]} accessibilityViewIsModal>
        <View style={styles.grab} />
        <Text style={styles.title} accessibilityRole="header">{a.title}</Text>
        {a.body ? <Text style={styles.body}>{a.body}</Text> : null}
        <View style={styles.buttons}>
          {main.map((b, i) => (
            <Pressable key={b.text} onPress={() => pick(b)} accessibilityRole="button"
              style={[styles.btn, i === 0 && b.style !== 'destructive' && styles.first, b.style === 'destructive' && styles.danger]}>
              <Text style={[styles.btnText, i === 0 && b.style !== 'destructive' && styles.firstText, b.style === 'destructive' && styles.dangerText]}>{b.text}</Text>
            </Pressable>
          ))}
          {cancel ? (
            <Pressable onPress={() => pick(cancel)} accessibilityRole="button" style={styles.cancel}>
              <Text style={styles.cancelText}>{cancel.text}</Text>
            </Pressable>
          ) : null}
        </View>
      </View>
    </Modal>
  );
}

const styles = themed(() => StyleSheet.create({
  shade: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)' },
  sheet: { backgroundColor: C.bg, borderWidth: 1, borderColor: C.line, borderTopLeftRadius: 28, borderTopRightRadius: 28, paddingHorizontal: 20, paddingTop: 10, gap: 8 },
  grab: { alignSelf: 'center', width: 40, height: 5, borderRadius: 3, backgroundColor: C.muted, opacity: 0.4, marginBottom: 8 },
  title: { color: C.fg, fontFamily: F.display, fontSize: 22 },
  body: { color: C.muted, fontFamily: F.body, fontSize: 15, lineHeight: 21 },
  buttons: { gap: 10, marginTop: 12 },
  btn: { minHeight: 54, borderRadius: 27, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 18, backgroundColor: C.surface2 },
  btnText: { color: C.fg, fontFamily: F.bodyBold, fontSize: 16 },
  first: { backgroundColor: C.accent },
  firstText: { color: C.accentInk },
  danger: { backgroundColor: '#FF5A5A' },
  dangerText: { color: '#FFFFFF' },
  cancel: { minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  cancelText: { color: C.muted, fontFamily: F.bodyBold, fontSize: 16 }
}));
