// Swipe left or right to move to the next or last tab (Home, Map, Events, Chats), on Home, Events and Chats. It only
// fires on a clear, long, mostly sideways drag, so scrolling and the status switch keep working, and nothing starts
// near the screen edges (that is Android's own back gesture). On the Map a drag pans the map; use the tabs there.
import React, { useRef } from 'react';
import { Dimensions, PanResponder, StyleSheet, View } from 'react-native';

const width = () => Dimensions.get('window').width;

const ORDER = ['home', 'map', 'events', 'messages'];
// Swiping works on these; on the Map a drag pans the map, so you leave it with the tabs.
const SWIPES = ['home', 'events', 'messages'];
const EDGE = 28;   // px from each side kept for Android's own back gesture

export default function Swipe({ tab, onPick, children }: { tab: string; onPick: (tab: string) => void; children: React.ReactNode }) {
  const live = useRef({ tab, onPick });
  live.current = { tab, onPick };
  const pan = useRef(PanResponder.create({
    onMoveShouldSetPanResponder: (e, g) => SWIPES.indexOf(live.current.tab) >= 0 && g.x0 > EDGE && g.x0 < width() - EDGE && Math.abs(g.dx) > 30 && Math.abs(g.dx) > Math.abs(g.dy) * 3,
    onPanResponderTerminationRequest: () => true,
    onPanResponderRelease: (_e, g) => {
      const { tab: t, onPick: pick } = live.current;
      const at = ORDER.indexOf(t);
      if (at < 0 || SWIPES.indexOf(t) < 0 || Math.abs(g.dx) < 90 || Math.abs(g.dx) < Math.abs(g.dy) * 3) return;
      const next = ORDER[at + (g.dx < 0 ? 1 : -1)];
      if (next) pick(next);
    }
  })).current;
  return <View style={styles.fill} {...pan.panHandlers}>{children}</View>;
}

const styles = StyleSheet.create({ fill: { flex: 1 } });
