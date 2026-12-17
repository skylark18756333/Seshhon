// The line icons, with the same drawings as the ICON list in docs/app.js.
import React from 'react';
import Svg, { Circle, Path } from 'react-native-svg';

type Shape = { d: string } | { c: [number, number, number] };   // a line, or a circle (x, y, radius)

const ICON: Record<string, Shape[]> = {
  home: [{ d: 'M3 11l9-8 9 8' }, { d: 'M5 10v10h14V10' }],
  sesh: [{ c: [9, 8, 4] }, { d: 'M2 21c0-4 3-6 7-6s7 2 7 6' }, { d: 'M17 4a4 4 0 0 1 0 8' }, { d: 'M22 21c0-3-1-5-4-6' }],
  map: [{ d: 'M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11z' }, { c: [12, 10, 2.5] }],
  venues: [{ d: 'M5 3h14l-7 9z' }, { d: 'M12 12v8' }, { d: 'M8 21h8' }],
  events: [{ d: 'M9 18V5l12-2v13' }, { c: [6, 18, 3] }, { c: [18, 16, 3] }],
  you: [{ c: [12, 8, 4] }, { d: 'M4 21c0-4 4-6 8-6s8 2 8 6' }],
  // Status lamps: a tick for green (out), a question mark for amber (maybe), a cross for red (off)
  tick: [{ d: 'M4.5 12.5l5 5L19.5 7' }],
  query: [{ d: 'M8.5 8.5a3.5 3.5 0 1 1 5.2 3c-1.1.7-1.7 1.4-1.7 2.7v.6' }, { c: [12, 19, 0.6] }],
  cross: [{ d: 'M6 6l12 12' }, { d: 'M18 6L6 18' }],
  // The Sesh tab's
  back: [{ d: 'M15 5l-7 7 7 7' }],
  close: [{ d: 'M6 6l12 12' }, { d: 'M18 6L6 18' }],
  send: [{ d: 'M21 3L10 14' }, { d: 'M21 3l-7 18-4-7-7-4z' }],
  clock: [{ c: [12, 12, 9] }, { d: 'M12 7v5l3 2' }],
  lock: [{ d: 'M7 11h10a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-6a2 2 0 0 1 2-2z' }, { d: 'M8 11V8a4 4 0 0 1 8 0v3' }],
  up: [{ d: 'M12 19V5' }, { d: 'M5 12l7-7 7 7' }],
  down: [{ d: 'M12 5v14' }, { d: 'M5 12l7 7 7-7' }],
  // Venue bubbles on the Map tab (kindGlyph in docs/app.js)
  cafe: [{ d: 'M4 10h13v4a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5z' }, { d: 'M17 11.5h1.5a2.5 2.5 0 0 1 0 5H16' }, { d: 'M8 3.5v3' }, { d: 'M12 3.5v3' }],
  pub: [{ d: 'M6 4h10l-1.2 16H7.2z' }, { d: 'M16 8h2a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-2.6' }, { d: 'M6.3 8.5h9.4' }],
  fork: [{ d: 'M7 3v8' }, { d: 'M4 3v5a3 3 0 0 0 6 0V3' }, { d: 'M7 11v10' }, { d: 'M17 21V3c-2.5 1-4 4-4 8h4' }],
  mic: [{ d: 'M9 6a3 3 0 0 1 6 0v5a3 3 0 0 1-6 0z' }, { d: 'M5.5 11a6.5 6.5 0 0 0 13 0' }, { d: 'M12 17.5V21' }, { d: 'M8.5 21h7' }],
  film: [{ d: 'M4 5h16v14H4z' }, { d: 'M8 5v14' }, { d: 'M16 5v14' }, { d: 'M4 9.5h4' }, { d: 'M4 14.5h4' }, { d: 'M16 9.5h4' }, { d: 'M16 14.5h4' }],
  climb: [{ d: 'M2 20l7-12 4 6 3-4 6 10z' }, { d: 'M9 8V3l4 2-4 1.5' }],
  gym: [{ d: 'M6 8v8' }, { d: 'M3 10v4' }, { d: 'M18 8v8' }, { d: 'M21 10v4' }, { d: 'M6 12h12' }],
  dice: [{ d: 'M7 4h10a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3z' }, { c: [8.5, 8.5, 1] }, { c: [12, 12, 1] }, { c: [15.5, 15.5, 1] }],
  arrow: [{ d: 'M21 3L3 10.5l7.5 3 3 7.5z' }],
  search: [{ c: [11, 11, 7] }, { d: 'M20 20l-4-4' }],
  // The Map tab's Filters button and the venue pop-up's walking time
  sliders: [{ d: 'M4 7h9' }, { d: 'M17 7h3' }, { c: [15, 7, 2] }, { d: 'M4 17h3' }, { d: 'M11 17h9' }, { c: [9, 17, 2] }],
  walk: [{ c: [13, 4, 1.8] }, { d: 'M10 21l2-6 3 3v3' }, { d: 'M12 15l1-6-3 2-2 3' }, { d: 'M13 9l2 3h3' }],
  // The You page's
  // The header's Messages and Friends buttons, and the lobby's tiles
  chat: [{ d: 'M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z' }],
  plus: [{ d: 'M12 5v14' }, { d: 'M5 12h14' }],
  edit: [{ d: 'M4 20h4L19 9l-4-4L4 16z' }, { d: 'M13.5 6.5l4 4' }],
  bolt: [{ d: 'M13 2L4 14h7l-1 8 9-12h-7z' }],
  // The Events tab's
  calendar: [{ d: 'M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z' }, { d: 'M4 10h16' }, { d: 'M9 3v4' }, { d: 'M15 3v4' }],
  calTick: [{ d: 'M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z' }, { d: 'M4 10h16' }, { d: 'M9 3v4' }, { d: 'M15 3v4' }, { d: 'M9.5 15l2 2 3.5-4' }],
  share: [{ d: 'M4 12v7a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-7' }, { d: 'M12 3v12' }, { d: 'M7 8l5-5 5 5' }],
  external: [{ d: 'M7 17L17 7' }, { d: 'M9 7h8v8' }],
  eye: [{ d: 'M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z' }, { c: [12, 12, 3] }]
};

export default function Icon({ name, size, colour, weight }: { name: string; size: number; colour: string; weight?: number }) {
  const shapes = ICON[name] || [];
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={colour} strokeWidth={weight || 2} strokeLinecap="round" strokeLinejoin="round">
      {shapes.map((s, i) => ('d' in s
        ? <Path key={i} d={s.d} />
        : <Circle key={i} cx={s.c[0]} cy={s.c[1]} r={s.c[2]} />))}
    </Svg>
  );
}
