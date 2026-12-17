import type React from 'react';
// What the Map tab hands to the map itself. NativeMap.tsx draws it with Google Maps on the phone; NativeMap.web.tsx
// (used only by the browser test in tools/live, where react-native-maps can't draw a map) lists the same things.
export type LatLng = [number, number];

// Each kind of venue has its own icon: restaurants a knife and fork, cafés a cup, bars a cocktail glass, pubs a pint,
// nightclubs music notes, karaoke a microphone, cinemas a film strip, games
// venues (escape rooms, bowling, axe throwing, darts, pool, lawn bowls) a dice. The same words as the Map tab's filter buttons.
export type Glyph = 'fork' | 'cafe' | 'venues' | 'pub' | 'events' | 'mic' | 'film' | 'dice' | 'climb' | 'gym';
export function venueGlyph(kind: string | null | undefined): Glyph {
  const k = String(kind || '').toLowerCase();
  // These come first, so "Pub (Karaoke)" gets the mic and "Bar (Darts)" the dice.
  if (/karaoke/.test(k)) return 'mic';
  if (/^activity|climb|ice skat|karting|trampoline|theme park|water park|paintball/.test(k)) return 'climb';
  if (/^gym|yoga|pilates|fitness/.test(k)) return 'gym';
  if (/cinema|movie/.test(k)) return 'film';
  if (/games|bowling|escape|arcade|axe|darts|billiard|snooker|\bpool\b|golf|laser|trampoline|timezone/.test(k)) return 'dice';
  if (/night ?club|\bclub\b|disco|night|music|live/.test(k)) return 'events';
  if (/caf[eé]|coffee|bakery|brunch/.test(k)) return 'cafe';
  if (/\bpub\b|tavern|hotel|resort|beer garden|\binn\b/.test(k)) return 'pub';
  if (/restaurant|bistro|eatery|diner|food|eat|kitchen/.test(k)) return 'fork';
  return 'venues';
}

// One venue bubble (bubbleIcon in docs/app.js). kind: near = inside the circle or a search hit, far = a pin outside it,
// goal = the venue picked, mid = in the middle for everyone (gold). busy is 0 to 3 (api_buzz); open is null when the hours are unknown.
export type MapMarker = {
  id: string; at: LatLng; name: string; kind: 'near' | 'far' | 'goal' | 'mid'; glyph: Glyph;
  tag: string; busy: number; open: boolean | null; names: boolean;
  stop: { n: number; done: boolean } | null;   // a Sesh Map stop: drawn as a numbered circle
  count?: number;            // more than 1: a group of venues close together, drawn as one pin with the number on it
  group?: LatLng[];          // a group's venues, so a tap can zoom in on them
  art?: React.ReactNode;     // drawn instead of the glyph: an event's own kind icon (museum, market...) on its page's map
};

export type MapView = {
  centre: LatLng;             // the chosen spot, or the city centre
  radiusKm: number;
  radar?: boolean;
  tint?: string;              // the person's own status colour: venue pins and the radar circle take it
  pad?: { top: number; bottom: number };   // room taken by controls floating over the map (keeps Google's logo and fits clear of them)            // draw the radius as the glowing green radar circle (the Map tab)
  chosen: boolean;            // false until someone taps the map or "Near me": no circle, no spot mark
  mine: boolean;              // the spot is the person's own location ("Near me"): drawn as "Me"
  meName: string;
  mePhoto?: string;           // your own profile photo (a data URI) for the Me circle, if you added one
  markers: MapMarker[];
  route: LatLng[];            // the Sesh Map's stops in order, joined by a dotted line
  fit: { key: number; coords: LatLng[] };   // when key changes the map moves to show these
  focus: { key: number; at: LatLng } | null;   // when key changes the map centres on this (a venue picked from a list)
  onPick: (id: string) => void;
  onMapPress: (at: LatLng) => void;   // a double tap or long press: move the spot there
  onMapTap?: () => void;              // a single tap on empty map (closes an open card)
  onZoom: (names: boolean) => void;   // street names/venue names show once zoomed in (the web map's "names" class)
  onRadius?: (km: number) => void;   // the radar circle's edge was dragged to this distance
  onView?: (v: { lat: number; lng: number; dLat: number; dLng: number }) => void;   // where the map is looking, once it stops moving
};
