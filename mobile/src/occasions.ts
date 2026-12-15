// Occasions a planned sesh can be for (Sarah, 2026-11-29): parties, WA public holidays, and religious and cultural
// days from all faiths. Picking one gives the plan its own colours and emoji, and fills in the sesh name if it has
// none (set_sesh_occasion, migration 0057). Faith days use calm, respectful looks (lights, lanterns, stars, flowers),
// never drinks or party jokes. Nothing here earns points.
// Holidays show up in the planner's row in the 3 weeks before their date (and under More all year round).
// Moon-based dates are close to the expected day and can shift by a day where they depend on a sighting; refresh the
// DATES table each year.

export type Occasion = { key: string; emoji: string; label: string; group: 'party' | 'public' | 'faith'; colours: [string, string]; title?: (who: string) => string };

const T = (s: string) => (who: string) => (who ? who + "'s " + s : 'My ' + s);

// Parties, in the order life usually goes (Sarah's ask): birthday first, as the most common.
export const OCCASIONS: Occasion[] = [
  { key: 'birthday', emoji: '🎂', label: 'Birthday', group: 'party', colours: ['#FF4FA0', '#FFB23F'], title: T('birthday') },
  { key: 'engagement', emoji: '💍', label: 'Engagement', group: 'party', colours: ['#C9A6FF', '#FF7EB6'], title: T('engagement') },
  { key: 'bucks', emoji: '🤵', label: 'Bucks', group: 'party', colours: ['#2A7FD4', '#1B2A4A'], title: T('bucks night') },
  { key: 'hens', emoji: '👰', label: 'Hens', group: 'party', colours: ['#FF7EB6', '#B5179E'], title: T('hens night') },
  { key: 'wedding', emoji: '💒', label: 'Wedding after-party', group: 'party', colours: ['#F3D9A4', '#C08A3E'] },
  { key: 'baby-shower', emoji: '🍼', label: 'Baby shower', group: 'party', colours: ['#9ED8FF', '#FFC2DA'], title: T('baby shower') },
  { key: 'gender-reveal', emoji: '🎀', label: 'Gender reveal', group: 'party', colours: ['#7CC8FF', '#FF8FC4'] },
  { key: 'anniversary', emoji: '💞', label: 'Anniversary', group: 'party', colours: ['#E0407A', '#7A1E48'] },
  { key: 'housewarming', emoji: '🏡', label: 'Housewarming', group: 'party', colours: ['#F5A623', '#3DAA6E'] },
  { key: 'new-job', emoji: '💼', label: 'New job', group: 'party', colours: ['#21C6A4', '#2A7FD4'] },
  { key: 'graduation', emoji: '🎓', label: 'Graduation', group: 'party', colours: ['#3A4BD6', '#F5C542'] },
  { key: 'farewell', emoji: '👋', label: 'Farewell', group: 'party', colours: ['#FF7A45', '#7A3CFF'] },
  { key: 'welcome-home', emoji: '🧳', label: 'Welcome home', group: 'party', colours: ['#38C6F4', '#2A9D6E'] },
  { key: 'reunion', emoji: '🤝', label: 'Reunion', group: 'party', colours: ['#FFB23F', '#E05A2A'] },
  // Public holidays and days out (WA)
  { key: 'new-year', emoji: '🎆', label: "New Year's", group: 'public', colours: ['#7A3CFF', '#F5C542'] },
  { key: 'australia-day', emoji: '☀️', label: 'Australia Day', group: 'public', colours: ['#F5C542', '#2A7FD4'] },
  { key: 'valentines', emoji: '💘', label: "Valentine's", group: 'public', colours: ['#FF4F7A', '#B5179E'] },
  { key: 'labour-day', emoji: '🛠️', label: 'Labour Day', group: 'public', colours: ['#F5A623', '#5B6B7A'] },
  { key: 'anzac', emoji: '🌺', label: 'Anzac Day', group: 'public', colours: ['#B3262E', '#3A2A2A'] },
  { key: 'mothers-day', emoji: '💐', label: "Mother's Day", group: 'public', colours: ['#FF9EC7', '#C77DFF'] },
  { key: 'wa-day', emoji: '🦢', label: 'WA Day', group: 'public', colours: ['#1B1B1B', '#F5C542'] },
  { key: 'naidoc', emoji: '🪃', label: 'NAIDOC Week', group: 'public', colours: ['#C8102E', '#FFC20E'] },
  { key: 'fathers-day', emoji: '👔', label: "Father's Day", group: 'public', colours: ['#2A7FD4', '#3DAA6E'] },
  { key: 'kings-birthday', emoji: '👑', label: "King's Birthday", group: 'public', colours: ['#5B3DF5', '#F5C542'] },
  { key: 'halloween', emoji: '🎃', label: 'Halloween', group: 'public', colours: ['#FF7A1A', '#3A1A5A'] },
  { key: 'melbourne-cup', emoji: '🏇', label: 'Melbourne Cup', group: 'public', colours: ['#3DAA6E', '#F5C542'] },
  { key: 'christmas', emoji: '🎄', label: 'Christmas', group: 'public', colours: ['#1E7A46', '#C8323C'] },
  { key: 'boxing-day', emoji: '🎁', label: 'Boxing Day', group: 'public', colours: ['#C8323C', '#2A7FD4'] },
  // Religious and cultural days
  { key: 'lunar-new-year', emoji: '🏮', label: 'Lunar New Year', group: 'faith', colours: ['#D62828', '#F5B700'] },
  { key: 'holi', emoji: '🌈', label: 'Holi', group: 'faith', colours: ['#FF4FA0', '#38C6F4'] },
  { key: 'nowruz', emoji: '🌷', label: 'Nowruz', group: 'faith', colours: ['#3DAA6E', '#FF9EC7'] },
  { key: 'eid-al-fitr', emoji: '🌙', label: 'Eid al-Fitr', group: 'faith', colours: ['#0F6E5A', '#D4AF37'] },
  { key: 'passover', emoji: '✡️', label: 'Passover', group: 'faith', colours: ['#3A4BD6', '#C9A6FF'] },
  { key: 'easter', emoji: '🐣', label: 'Easter', group: 'faith', colours: ['#C9A6FF', '#F5E27A'] },
  { key: 'vaisakhi', emoji: '🌾', label: 'Vaisakhi', group: 'faith', colours: ['#FF9A1F', '#1F4E9E'] },
  { key: 'vesak', emoji: '🪷', label: 'Vesak', group: 'faith', colours: ['#F5C542', '#FF9EC7'] },
  { key: 'eid-al-adha', emoji: '🕌', label: 'Eid al-Adha', group: 'faith', colours: ['#0F6E5A', '#2A7FD4'] },
  { key: 'mid-autumn', emoji: '🥮', label: 'Mid-Autumn', group: 'faith', colours: ['#F5A623', '#5B2A86'] },
  { key: 'rosh-hashanah', emoji: '🍎', label: 'Rosh Hashanah', group: 'faith', colours: ['#C8323C', '#D4AF37'] },
  { key: 'diwali', emoji: '🪔', label: 'Diwali', group: 'faith', colours: ['#FF9A1F', '#B5179E'] },
  { key: 'hanukkah', emoji: '🕎', label: 'Hanukkah', group: 'faith', colours: ['#1F4E9E', '#9ED8FF'] }
];

export function occasionOf(key: string | null | undefined): Occasion | null {
  return (key && OCCASIONS.filter((o) => o.key === key)[0]) || null;
}

// The sesh name an occasion suggests, e.g. "Jess's birthday", "Diwali night".
export function occasionTitle(o: Occasion, who = ''): string {
  if (o.title) return o.title(who);
  if (o.group === 'party') return o.label;
  return o.label + (o.key === 'new-year' ? ' Eve' : ' catch-up');
}

/* ---------- when the holidays fall ---------- */
// Moon-based and moving days (month is 1 to 12). Others are worked out by rule below.
export const DATES: Record<string, Record<number, [number, number]>> = {
  'lunar-new-year': { 2026: [2, 17], 2027: [2, 6], 2028: [1, 26] },
  holi: { 2026: [3, 4], 2027: [3, 22], 2028: [3, 11] },
  'eid-al-fitr': { 2026: [3, 20], 2027: [3, 10], 2028: [2, 27] },
  passover: { 2026: [4, 1], 2027: [4, 21], 2028: [4, 10] },
  easter: { 2026: [4, 5], 2027: [3, 28], 2028: [4, 16] },
  vesak: { 2026: [5, 1], 2027: [5, 20], 2028: [5, 9] },
  'eid-al-adha': { 2026: [5, 27], 2027: [5, 16], 2028: [5, 5] },
  'mid-autumn': { 2026: [9, 25], 2027: [9, 15], 2028: [10, 3] },
  'rosh-hashanah': { 2026: [9, 11], 2027: [10, 1], 2028: [9, 20] },
  diwali: { 2026: [11, 8], 2027: [10, 29], 2028: [10, 17] },
  hanukkah: { 2026: [12, 4], 2027: [12, 24], 2028: [12, 12] }
};
// The nth weekday (0 Sunday) of a month; n = -1 is the last one.
function nth(y: number, m: number, wd: number, n: number): Date {
  if (n < 0) { const d = new Date(y, m, 0); while (d.getDay() !== wd) d.setDate(d.getDate() - 1); return d; }
  const d = new Date(y, m - 1, 1); while (d.getDay() !== wd) d.setDate(d.getDate() + 1); d.setDate(d.getDate() + 7 * (n - 1)); return d;
}
function dayOf(key: string, y: number): Date | null {
  const fixed: Record<string, [number, number]> = { 'new-year': [12, 31], 'australia-day': [1, 26], valentines: [2, 14], anzac: [4, 25], vaisakhi: [4, 14], nowruz: [3, 20], halloween: [10, 31], christmas: [12, 25], 'boxing-day': [12, 26] };
  if (fixed[key]) return new Date(y, fixed[key][0] - 1, fixed[key][1]);
  if (DATES[key] && DATES[key][y]) return new Date(y, DATES[key][y][0] - 1, DATES[key][y][1]);
  switch (key) {
    case 'labour-day': return nth(y, 3, 1, 1);        // WA: first Monday in March
    case 'mothers-day': return nth(y, 5, 0, 2);       // second Sunday in May
    case 'wa-day': return nth(y, 6, 1, 1);            // first Monday in June
    case 'naidoc': return nth(y, 7, 0, 1);            // the week starts on the first Sunday in July
    case 'fathers-day': return nth(y, 9, 0, 1);       // first Sunday in September
    case 'kings-birthday': return nth(y, 9, 1, -1);   // WA: usually the last Monday in September
    case 'melbourne-cup': return nth(y, 11, 2, 1);    // first Tuesday in November
  }
  return null;
}
// Holidays within 3 weeks either side of a day (soonest first), so the row offers what fits the plan's date.
export function holidaysNear(at: number): Occasion[] {
  const day = new Date(at); day.setHours(0, 0, 0, 0);
  const out: [number, Occasion][] = [];
  for (const o of OCCASIONS) {
    if (o.group === 'party') continue;
    let best = Infinity;
    for (const y of [day.getFullYear() - 1, day.getFullYear(), day.getFullYear() + 1]) {
      const d = dayOf(o.key, y);
      if (!d) continue;
      const diff = (d.getTime() - day.getTime()) / 86400000;
      if (diff >= -2 && diff <= 21 && Math.abs(diff) < Math.abs(best)) best = diff;
    }
    if (best !== Infinity) out.push([best, o]);
  }
  return out.sort((a, b) => Math.abs(a[0]) - Math.abs(b[0])).map((x) => x[1]);
}
