// Cruzy's own icons for the Home "What's the move?" card (Sarah, 2026-12-15: no emojis). Line drawings in the
// look's colour with the red, amber and green status lights worked in, so they read as Cruzy's and not stock.
import React from 'react';
import Svg, { Circle, Path, Rect } from 'react-native-svg';
import { C } from './theme';

export type CruzyIconName = 'go' | 'crawl' | 'plans' | 'on' | 'crew' | 'find' | 'settings'
  // Hangouts (Sarah, 2026-12-18: our own emoji, not the phone's)
  | 'night' | 'food' | 'coffee' | 'gym' | 'footy' | 'chill' | 'gig'
  // The planner's "Add if you like" rows and the catch-up room's tiles
  | 'name' | 'cake' | 'note' | 'look' | 'pin' | 'vote';

// Whether a name is one of these icons (hangout keys, for example, come from the database).
export function isCruzyIcon(name: string | null | undefined): name is CruzyIconName {
  return !!name && NAMES.indexOf(name) >= 0;
}
const NAMES = ['go', 'crawl', 'plans', 'on', 'crew', 'find', 'settings', 'night', 'food', 'coffee', 'gym', 'footy', 'chill', 'gig', 'name', 'cake', 'note', 'look', 'pin', 'vote'];

export default function CruzyIcon({ name, size, colour }: { name: CruzyIconName; size: number; colour: string }) {
  const G = C.on, A = C.thinking, R = C.off;
  const line = { fill: 'none', stroke: colour, strokeWidth: 1.8, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
  let body: React.ReactNode = null;
  switch (name) {
    case 'go':      // the logo's chat bubble with its three lights
      body = <>
        <Path d="M5 18a9 9 0 1 1 3.5 2.3L4 21l1-3z" {...line} />
        <Circle cx={9} cy={12} r={1.6} fill={R} /><Circle cx={13} cy={12} r={1.6} fill={A} /><Circle cx={17} cy={12} r={1.9} fill={G} />
      </>; break;
    case 'crawl':   // a dotted walking trail through three stops
      body = <>
        <Path d="M5 19c3 0 3-5 7-5s4-6 7-6" {...line} strokeDasharray="2 3" />
        <Circle cx={5} cy={19} r={2.2} fill={R} /><Circle cx={12} cy={14} r={2.2} fill={A} /><Circle cx={19} cy={8} r={2.6} fill={G} />
      </>; break;
    case 'plans':   // a calendar with one day lit green
      body = <>
        <Rect x={4} y={5} width={16} height={15} rx={3} {...line} />
        <Path d="M4 10h16M9 3v4M15 3v4" {...line} />
        <Circle cx={9} cy={15} r={1.5} fill={colour} opacity={0.35} /><Circle cx={15} cy={15} r={2} fill={G} />
      </>; break;
    case 'on':      // a ticket stub with an amber star
      body = <>
        <Path d="M4 7h16v3a2 2 0 0 0 0 4v3H4v-3a2 2 0 0 0 0-4z" {...line} />
        <Path d="M9 7v10" {...line} strokeWidth={1.6} strokeDasharray="1.5 2" />
        <Path d="M15 9.5l.8 1.7 1.8.2-1.3 1.2.4 1.8-1.7-.9-1.7.9.4-1.8-1.3-1.2 1.8-.2z" fill={A} />
      </>; break;
    case 'crew':    // three friends' circles overlapping, green where they're all free
      body = <>
        <Circle cx={9} cy={10} r={4.5} {...line} /><Circle cx={15} cy={10} r={4.5} {...line} /><Circle cx={12} cy={15} r={4.5} {...line} />
        <Circle cx={12} cy={11.5} r={1.6} fill={G} />
      </>; break;
    case 'find':    // a magnifier over a green map pin dot
      body = <>
        <Circle cx={10.5} cy={10.5} r={6.5} {...line} /><Path d="M15.5 15.5L20 20" {...line} />
        <Circle cx={10.5} cy={10.5} r={2.2} fill={G} />
      </>; break;
    case 'settings':  // three sliders, one per light
      body = <>
        <Path d="M4 6h16M4 12h16M4 18h16" {...line} opacity={0.5} />
        <Circle cx={8} cy={6} r={2.2} fill={R} /><Circle cx={15} cy={12} r={2.2} fill={A} /><Circle cx={10} cy={18} r={2.2} fill={G} />
      </>; break;
    case 'night':   // a crescent moon with two stars lit amber and green
      body = <>
        <Path d="M19 14.5A7.5 7.5 0 1 1 9.5 5a6 6 0 0 0 9.5 9.5z" {...line} />
        <Circle cx={16} cy={5.5} r={1.4} fill={A} /><Circle cx={20} cy={9} r={1.8} fill={G} />
      </>; break;
    case 'food':    // a pizza slice topped with the three lights
      body = <>
        <Path d="M4 6.5c5.2-3 10.8-3 16 0L12 21z" {...line} />
        <Path d="M5.6 9.3c4.2-2.2 8.6-2.2 12.8 0" {...line} opacity={0.5} />
        <Circle cx={9.5} cy={11.5} r={1.4} fill={R} /><Circle cx={14} cy={12} r={1.4} fill={A} /><Circle cx={12} cy={16} r={1.6} fill={G} />
      </>; break;
    case 'coffee':  // a cup whose steam is the three lights
      body = <>
        <Path d="M4.5 11h12v3a5 5 0 0 1-5 5h-2a5 5 0 0 1-5-5z" {...line} />
        <Path d="M16.5 12h1.5a2.5 2.5 0 0 1 0 5h-1.8" {...line} /><Path d="M4 21.5h14" {...line} opacity={0.5} />
        <Circle cx={7.5} cy={7.5} r={1.2} fill={R} /><Circle cx={10.5} cy={5} r={1.4} fill={A} /><Circle cx={13.5} cy={7.5} r={1.7} fill={G} />
      </>; break;
    case 'gym':     // a dumbbell with a rep counter of lights
      body = <>
        <Path d="M8 15h8" {...line} />
        <Rect x={4.5} y={11} width={3.5} height={8} rx={1.2} {...line} /><Rect x={16} y={11} width={3.5} height={8} rx={1.2} {...line} />
        <Path d="M3 13.5v3M21 13.5v3" {...line} />
        <Circle cx={8} cy={6} r={1.4} fill={R} /><Circle cx={12} cy={6} r={1.4} fill={A} /><Circle cx={16} cy={6} r={1.8} fill={G} />
      </>; break;
    case 'footy':   // a footy flying through, leaving a trail of lights
      body = <>
        <Path d="M10 14c-1.6-4.2.6-8.6 5-10 2.6-.8 4.8-.4 5.4.2.6.6 1 2.8.2 5.4-1.4 4.4-5.8 6.6-10 5-.3-.1-.5-.3-.6-.6z" {...line} />
        <Path d="M12 12.5l6-6M13.5 8.5l1.5 1.5M15.5 6.8l1.5 1.5" {...line} strokeWidth={1.4} />
        <Circle cx={4} cy={20.5} r={1.2} fill={R} /><Circle cx={6.8} cy={17.6} r={1.4} fill={A} />
      </>; break;
    case 'chill':   // a couch with a lamp glowing green
      body = <>
        <Path d="M5 12V9.5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2V12" {...line} />
        <Path d="M3 13a1.5 1.5 0 0 1 3 0v1.5h12V13a1.5 1.5 0 0 1 3 0v4.5H3z" {...line} />
        <Path d="M5.5 17.5v2M18.5 17.5v2" {...line} />
        <Circle cx={12} cy={3.6} r={1.8} fill={G} />
      </>; break;
    case 'gig':     // two notes whose heads are lights
      body = <>
        <Path d="M9 17V6l10-2.2v11" {...line} /><Path d="M9 9l10-2.2" {...line} opacity={0.5} />
        <Circle cx={6.6} cy={17.2} r={2.6} fill={R} /><Circle cx={16.6} cy={15} r={2.6} fill={G} />
        <Circle cx={4} cy={6} r={1.3} fill={A} />
      </>; break;
    case 'name':    // a pencil writing a line of lights
      body = <>
        <Path d="M4.5 16.5l1-4L15 3l3 3-9.5 9.5z" {...line} /><Path d="M13 5l3 3" {...line} />
        <Circle cx={11} cy={20} r={1.3} fill={R} /><Circle cx={15} cy={20} r={1.3} fill={A} /><Circle cx={19} cy={20} r={1.6} fill={G} />
      </>; break;
    case 'cake':    // a cake with three candles lit red, amber and green
      body = <>
        <Rect x={4.5} y={12} width={15} height={8.5} rx={2} {...line} />
        <Path d="M4.5 15.2c1.9 1.2 3.8 1.2 5 0s3.1-1.2 5 0 3.1 1.2 5 0" {...line} opacity={0.6} />
        <Path d="M8 12V9M12 12V9M16 12V9" {...line} />
        <Circle cx={8} cy={6.2} r={1.4} fill={R} /><Circle cx={12} cy={5.6} r={1.5} fill={A} /><Circle cx={16} cy={6.2} r={1.6} fill={G} />
      </>; break;
    case 'note':    // a note with a green dot to say friends can read it
      body = <>
        <Path d="M6 3h8.5L19 7.5V20a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z" {...line} />
        <Path d="M14 3v5h5" {...line} opacity={0.5} />
        <Path d="M8.5 12h7M8.5 15h5" {...line} />
        <Circle cx={15.5} cy={18} r={1.6} fill={G} />
      </>; break;
    case 'look':    // a palette with the three lights as its paints
      body = <>
        <Path d="M12 3a9 9 0 0 0 0 18c1.4 0 2-.9 2-1.9s-.9-1.5-.9-2.5.9-1.6 2-1.6H17a4 4 0 0 0 4-4C21 6.6 17 3 12 3z" {...line} />
        <Circle cx={7.5} cy={12} r={1.5} fill={R} /><Circle cx={9} cy={7.5} r={1.5} fill={A} /><Circle cx={14} cy={7} r={1.7} fill={G} />
      </>; break;
    case 'pin':     // a map pin with a green light in it
      body = <>
        <Path d="M12 21.5s-7-6.2-7-11.5a7 7 0 0 1 14 0c0 5.3-7 11.5-7 11.5z" {...line} />
        <Circle cx={12} cy={10} r={2.6} fill={G} />
      </>; break;
    case 'vote':    // three bars, one per light, green out in front
      body = <>
        <Path d="M3.5 21h17" {...line} opacity={0.5} />
        <Rect x={4.5} y={14} width={4} height={7} rx={1.3} fill={R} /><Rect x={10} y={10} width={4} height={11} rx={1.3} fill={A} /><Rect x={15.5} y={4} width={4} height={17} rx={1.3} fill={G} />
      </>; break;
  }
  return <Svg width={size} height={size} viewBox="0 0 24 24">{body}</Svg>;
}
