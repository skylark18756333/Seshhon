// Holidays on the "Your plans" calendar (Sarah, 2026-12-15): every Australian state and territory's public holidays,
// plus special days people plan around (Mother's Day, Father's Day, International Women's Day, religious and cultural
// days from all faiths). Everything is worked out on the phone from rules, so it needs no server, no permission and
// nothing is stored except which state you picked.
// Rules checked against Fair Work's 2026 and 2027 lists (fairwork.gov.au/employment-conditions/public-holidays).
// Each year: add the AFL Grand Final Friday below once it's announced, and extend DATES in occasions.ts (moon dates).
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useState } from 'react';
import { DATES } from './occasions';

export type State = 'WA' | 'NSW' | 'VIC' | 'QLD' | 'SA' | 'TAS' | 'ACT' | 'NT';
export const STATES: State[] = ['WA', 'NSW', 'VIC', 'QLD', 'SA', 'TAS', 'ACT', 'NT'];
const ALL = STATES;
// public = a public holiday in `states` (area: only part of the state); part = from the evening only; special = not a day off.
export type Holiday = { name: string; emoji: string; kind: 'public' | 'special'; states?: State[]; area?: string; part?: string };

// Your state from the phone's time zone (Sydney covers both NSW and the ACT, so ACT people pick it in settings).
const ZONE_STATE: Record<string, State> = {
  Perth: 'WA', West: 'WA', Eucla: 'WA', Sydney: 'NSW', NSW: 'NSW', Canberra: 'ACT', ACT: 'ACT', Melbourne: 'VIC', Victoria: 'VIC',
  Brisbane: 'QLD', Queensland: 'QLD', Lindeman: 'QLD', Adelaide: 'SA', South: 'SA', Broken_Hill: 'NSW', Hobart: 'TAS', Tasmania: 'TAS',
  Currie: 'TAS', Darwin: 'NT', North: 'NT'
};
export function phoneState(): State {
  try {
    const m = /^Australia\/(.+)$/.exec(Intl.DateTimeFormat().resolvedOptions().timeZone || '');
    if (m && ZONE_STATE[m[1]]) return ZONE_STATE[m[1]];
  } catch (e) { /* no time zone */ }
  return 'WA';
}

/* ---------- date helpers (month is 1 to 12) ---------- */
const D = (y: number, m: number, d: number) => new Date(y, m - 1, d);
const plus = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const key = (d: Date) => d.getFullYear() + '-' + d.getMonth() + '-' + d.getDate();
// The nth weekday (0 Sunday) of a month; n = -1 is the last one.
function nth(y: number, m: number, wd: number, n: number): Date {
  if (n < 0) { let d = D(y, m + 1, 0); while (d.getDay() !== wd) d = plus(d, -1); return d; }
  let d = D(y, m, 1); while (d.getDay() !== wd) d = plus(d, 1); return plus(d, 7 * (n - 1));
}
const onOrAfter = (d: Date, wd: number) => { let x = d; while (x.getDay() !== wd) x = plus(x, 1); return x; };
const weekend = (d: Date) => d.getDay() === 0 || d.getDay() === 6;
// Western Easter Sunday (anonymous Gregorian computus).
function easter(y: number): Date {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return D(y, month, day);
}
// Orthodox Easter Sunday (Julian computus, moved to our calendar; right for 1900 to 2099).
function orthodoxEaster(y: number): Date {
  const a = y % 4, b = y % 7, c = y % 19, d = (19 * c + 15) % 30, e = (2 * a + 4 * b - d + 34) % 7;
  const month = Math.floor((d + e + 114) / 31), day = ((d + e + 114) % 31) + 1;
  return plus(D(y, month, day), 13);
}
// Friday before the AFL Grand Final (VIC): set each year by the AFL, so only known years are listed.
const AFL_FRIDAY: Record<number, [number, number]> = { 2026: [9, 25] };

function forYear(y: number): [Date, Holiday][] {
  const out: [Date, Holiday][] = [];
  const pub = (d: Date, name: string, emoji: string, states: State[], extra: Partial<Holiday> = {}) => out.push([d, { name, emoji, kind: 'public', states, ...extra }]);
  const special = (d: Date | null, name: string, emoji: string) => { if (d) out.push([d, { name, emoji, kind: 'special' }]); };
  const extraDay = (name: string) => name + ' (extra day off)';

  // New Year's Day and Australia Day: a weekend one gives the Monday off everywhere.
  const ny = D(y, 1, 1);
  pub(ny, "New Year's Day", '🎆', ALL);
  if (weekend(ny)) pub(onOrAfter(ny, 1), extraDay("New Year's Day"), '🎆', ALL);
  const oz = D(y, 1, 26);
  if (weekend(oz)) pub(onOrAfter(oz, 1), 'Australia Day', '☀️', ALL); else pub(oz, 'Australia Day', '☀️', ALL);

  // Easter
  const e = easter(y);
  pub(plus(e, -2), 'Good Friday', '✝️', ALL);
  pub(plus(e, -1), 'Easter Saturday', '🐣', ['NSW', 'VIC', 'QLD', 'SA', 'ACT', 'NT']);
  pub(e, 'Easter Sunday', '🐣', ['WA', 'NSW', 'VIC', 'QLD', 'SA', 'ACT', 'NT']);
  pub(plus(e, 1), 'Easter Monday', '🐣', ALL);

  // Anzac Day: on a Saturday NSW, the ACT and WA add the Monday; on a Sunday so do QLD and the NT.
  const anzac = D(y, 4, 25);
  pub(anzac, 'Anzac Day', '🌺', ALL);
  if (anzac.getDay() === 6) pub(plus(anzac, 2), extraDay('Anzac Day'), '🌺', ['NSW', 'ACT', 'WA']);
  if (anzac.getDay() === 0) pub(plus(anzac, 1), extraDay('Anzac Day'), '🌺', ['NSW', 'ACT', 'WA', 'QLD', 'NT']);

  // Labour Day and the March long weekends
  pub(nth(y, 3, 1, 1), 'Labour Day', '🛠️', ['WA']);
  pub(nth(y, 3, 1, 2), 'Labour Day', '🛠️', ['VIC']);
  pub(nth(y, 3, 1, 2), 'Eight Hours Day', '🛠️', ['TAS']);
  pub(nth(y, 3, 1, 2), 'Canberra Day', '🏛️', ['ACT']);
  pub(nth(y, 3, 1, 2), 'Adelaide Cup Day', '🏇', ['SA']);
  pub(nth(y, 5, 1, 1), 'Labour Day', '🛠️', ['QLD']);
  pub(nth(y, 5, 1, 1), 'May Day', '🛠️', ['NT']);
  pub(nth(y, 10, 1, 1), 'Labour Day', '🛠️', ['NSW', 'ACT', 'SA']);

  // King's Birthday: June most places, October in QLD, late September in WA.
  pub(nth(y, 6, 1, 2), "King's Birthday", '👑', ['NSW', 'VIC', 'SA', 'TAS', 'ACT', 'NT']);
  pub(nth(y, 10, 1, 1), "King's Birthday", '👑', ['QLD']);
  pub(nth(y, 9, 1, -1), "King's Birthday", '👑', ['WA']);

  // State days
  pub(nth(y, 6, 1, 1), 'WA Day', '🦢', ['WA']);
  pub(onOrAfter(D(y, 5, 27), 1), 'Reconciliation Day', '🤝', ['ACT']);
  pub(nth(y, 8, 1, 1), 'Picnic Day', '🧺', ['NT']);
  pub(plus(nth(y, 8, 5, 1), 5), 'Ekka show day', '🎡', ['QLD'], { area: 'Brisbane area' });
  pub(nth(y, 11, 2, 1), 'Melbourne Cup', '🏇', ['VIC'], { area: 'Melbourne area' });
  if (AFL_FRIDAY[y]) pub(D(y, AFL_FRIDAY[y][0], AFL_FRIDAY[y][1]), 'AFL Grand Final Friday', '🏉', ['VIC']);
  pub(nth(y, 2, 1, 2), 'Royal Hobart Regatta', '⛵', ['TAS'], { area: 'Hobart and the south' });
  pub(nth(y, 11, 1, 1), 'Recreation Day', '🌿', ['TAS'], { area: 'northern Tasmania' });

  // Christmas, Boxing Day and the evenings before
  const xmas = D(y, 12, 25), boxing = D(y, 12, 26);
  pub(D(y, 12, 24), 'Christmas Eve', '🎄', ['SA', 'NT'], { part: 'from 7 pm' });
  pub(D(y, 12, 24), 'Christmas Eve', '🎄', ['QLD'], { part: 'from 6 pm' });
  pub(xmas, 'Christmas Day', '🎄', ALL);
  const notTas = STATES.filter((s) => s !== 'TAS');
  pub(boxing, 'Boxing Day', '🎁', notTas.filter((s) => s !== 'SA')); pub(boxing, 'Proclamation Day', '🎁', ['SA']);
  if (xmas.getDay() === 6) {        // Sat/Sun: Mon for Christmas, Tue for Boxing Day
    pub(plus(xmas, 2), extraDay('Christmas Day'), '🎄', ALL);
    pub(plus(xmas, 3), extraDay('Boxing Day'), '🎁', notTas); pub(plus(xmas, 3), 'Boxing Day', '🎁', ['TAS']);
  } else if (xmas.getDay() === 0) { // Sun/Mon: Tue for Christmas
    pub(plus(xmas, 2), extraDay('Christmas Day'), '🎄', ALL);
    pub(boxing, 'Boxing Day', '🎁', ['TAS']);
  } else if (xmas.getDay() === 5) { // Fri/Sat: Mon for Boxing Day
    pub(plus(xmas, 3), extraDay('Boxing Day'), '🎁', notTas); pub(plus(xmas, 3), 'Boxing Day', '🎁', ['TAS']);
  } else pub(boxing, 'Boxing Day', '🎁', ['TAS']);
  pub(D(y, 12, 31), "New Year's Eve", '🎆', ['SA', 'NT'], { part: 'from 7 pm' });

  // Special days (not days off). Moon-based dates can move a day either way.
  const faith = (k: string) => (DATES[k] && DATES[k][y] ? D(y, DATES[k][y][0], DATES[k][y][1]) : null);
  special(D(y, 2, 14), "Valentine's Day", '💘');
  special(D(y, 3, 8), "International Women's Day", '💜');
  special(D(y, 3, 21), 'Harmony Day', '🧡');
  special(nth(y, 5, 0, 2), "Mother's Day", '💐');
  special(D(y, 5, 26), 'National Sorry Day', '🤍');
  special(nth(y, 7, 0, 1), 'NAIDOC Week starts', '🪃');
  special(nth(y, 9, 0, 1), "Father's Day", '👔');
  special(D(y, 10, 31), 'Halloween', '🎃');
  special(D(y, 11, 11), 'Remembrance Day', '🌺');
  special(D(y, 11, 19), "International Men's Day", '💙');
  special(D(y, 12, 24), 'Christmas Eve', '🎄');
  special(D(y, 12, 31), "New Year's Eve", '🎆');
  special(faith('lunar-new-year'), 'Lunar New Year', '🏮');
  special(R[y] ? D(y, R[y][0], R[y][1]) : null, 'Ramadan starts', '🌙');
  special(faith('eid-al-fitr'), 'Eid al-Fitr', '🌙');
  special(faith('holi'), 'Holi', '🌈');
  special(D(y, 3, 20), 'Nowruz', '🌷');
  special(plus(e, -46), 'Ash Wednesday', '✝️');
  special(plus(e, -7), 'Palm Sunday', '🌿');
  special(faith('passover'), 'Passover starts', '✡️');
  const oe = orthodoxEaster(y);
  if (key(oe) !== key(e)) special(oe, 'Orthodox Easter', '☦️');
  special(D(y, 4, 14), 'Vaisakhi', '🌾');
  special(faith('vesak'), 'Vesak', '🪷');
  special(faith('eid-al-adha'), 'Eid al-Adha', '🕌');
  special(faith('mid-autumn'), 'Mid-Autumn Festival', '🥮');
  special(faith('rosh-hashanah'), 'Rosh Hashanah', '🍎');
  special(YK[y] ? D(y, YK[y][0], YK[y][1]) : null, 'Yom Kippur', '✡️');
  special(faith('diwali'), 'Diwali', '🪔');
  special(faith('hanukkah'), 'Hanukkah starts', '🕎');
  return out;
}
// Moon-based dates not in occasions.ts (month, day).
const R: Record<number, [number, number]> = { 2026: [2, 18], 2027: [2, 8], 2028: [1, 28] };      // Ramadan starts
const YK: Record<number, [number, number]> = { 2026: [9, 21], 2027: [10, 11], 2028: [9, 30] };   // Yom Kippur

// Every holiday by day ('y-m-d', month from 0) for the years asked, for one state or all of Australia ('AU').
const cache: Record<string, Record<string, Holiday[]>> = {};
export function holidayMap(years: number[], state: State | 'AU', specials: boolean): Record<string, Holiday[]> {
  const ck = years.join(',') + state + specials;
  if (cache[ck]) return cache[ck];
  const out: Record<string, Holiday[]> = {};
  for (const y of years) {
    for (const [d, h] of forYear(y)) {
      if (h.kind === 'special') {
        if (!specials) continue;
        // Christmas Eve / NYE are already public (part-day) in some states: show one or the other.
        const k = key(d);
        if ((out[k] || []).some((x) => x.name === h.name)) continue;
      } else if (state !== 'AU' && !(h.states || []).includes(state)) continue;
      const k = key(d);
      const list = out[k] || (out[k] = []);
      // All of Australia: merge the same holiday across states ("Labour Day · NSW, ACT, SA").
      const same = list.filter((x) => x.kind === h.kind && x.name === h.name && x.part === h.part)[0];
      if (same && h.states) same.states = Array.from(new Set((same.states || []).concat(h.states)));
      else list.push({ ...h, states: h.states ? h.states.slice() : undefined });
    }
  }
  // Specials that duplicate a public holiday that day (e.g. Christmas Eve in SA) are dropped.
  for (const k of Object.keys(out)) {
    const pubNames = out[k].filter((x) => x.kind === 'public').map((x) => x.name);
    out[k] = out[k].filter((x) => x.kind === 'public' || !pubNames.includes(x.name)).sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'public' ? -1 : 1));
  }
  return (cache[ck] = out);
}
export const holidayKey = key;

// The line under a holiday's name, e.g. "Public holiday in WA", "Public holiday in NSW, ACT, WA", "Special day".
export function holidayLine(h: Holiday, state: State | 'AU'): string {
  if (h.kind === 'special') return 'Special day';
  const where = state === 'AU' || !h.states ? (h.states && h.states.length === STATES.length ? 'across Australia' : 'in ' + (h.states || []).join(', ')) : 'in ' + state;
  return (h.part ? 'Public holiday ' + h.part + ' ' : 'Public holiday ') + where + (h.area ? ' (' + h.area + ')' : '');
}

// Calendar holiday settings, kept on this phone only: which state (or all of Australia), and whether special days show.
const STATE_KEY = 'cruzy-holiday-state', SPECIAL_KEY = 'cruzy-special-days-off';
type Prefs = { state: State | 'AU'; specials: boolean };
let prefs: Prefs | null = null;
const listeners = new Set<(p: Prefs) => void>();
export function useHolidayPrefs(): [Prefs, (p: Partial<Prefs>) => void] {
  const [p, setP] = useState<Prefs>(prefs || { state: phoneState(), specials: true });
  useEffect(() => {
    listeners.add(setP);
    if (!prefs) {
      Promise.all([AsyncStorage.getItem(STATE_KEY), AsyncStorage.getItem(SPECIAL_KEY)]).then(([s, sp]) => {
        prefs = { state: s && (s === 'AU' || (STATES as string[]).includes(s)) ? (s as State | 'AU') : phoneState(), specials: sp !== '1' };
        listeners.forEach((f) => f(prefs as Prefs));
      }, () => {});
    }
    return () => { listeners.delete(setP); };
  }, []);
  const set = (x: Partial<Prefs>) => {
    prefs = { ...(prefs || p), ...x };
    if (x.state) AsyncStorage.setItem(STATE_KEY, x.state).catch(() => {});
    if (x.specials !== undefined) AsyncStorage.setItem(SPECIAL_KEY, x.specials ? '0' : '1').catch(() => {});
    listeners.forEach((f) => f(prefs as Prefs));
  };
  return [p, set];
}
