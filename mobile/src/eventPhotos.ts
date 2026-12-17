// A stock photo for each event (Sarah, 2026-12-17): picked by what the event is about, then by its kind. The photos
// are free Pexels photos (Pexels licence: free for app use, credit not required, we credit anyway), hand-picked and
// kept on Cruzy's own website in docs/event-photos/ (see CREDITS.md there). Never copy photos from event or venue sites.
// A venue's own uploaded picture always wins over these.
const BASE = 'https://cruzy.au/event-photos/';

// Words in the title or About that pick a more exact photo. kinds: only for these kinds (a Christmas pantomime keeps
// the theatre photo, a Christmas market keeps the market photo). No kinds: any kind.
const TOPICS: { re: RegExp; photo: string; kinds?: string[] }[] = [
  { re: /dinosaur|fossil|jurassic|t\.? ?rex/i, photo: 'dinosaur' },
  { re: /\bcarol/i, photo: 'carols', kinds: ['Holiday', 'Concert', 'Festival', 'Other'] },
  { re: /firework|new year'?s eve|\bnye\b|countdown/i, photo: 'fireworks', kinds: ['Holiday', 'Festival', 'Light show', 'Other'] },
  { re: /lunar new year|chinese new year|lantern/i, photo: 'lanterns', kinds: ['Holiday', 'Festival', 'Market', 'Light show', 'Art', 'Other'] },
  { re: /circus|acrobat|cirque|trapeze/i, photo: 'circus', kinds: ['Theatre', 'Festival', 'Comedy', 'Other'] },
  { re: /christmas|xmas|santa|pageant|festive/i, photo: 'christmas', kinds: ['Holiday', 'Festival', 'Other'] },
  { re: /\bdj\b|rave/i, photo: 'dj', kinds: ['Festival', 'Other'] },
  { re: /karaoke/i, photo: 'karaoke', kinds: ['Other', 'Club night'] },
  { re: /trivia|quiz/i, photo: 'trivia', kinds: ['Other'] },
  { re: /comedy|comedian|stand.?up/i, photo: 'comedy', kinds: ['Other', 'Festival'] },
  { re: /night market|twilight market|hawkers/i, photo: 'market', kinds: ['Other', 'Festival', 'Food and drink'] }
];

const KIND: Record<string, string> = {
  Concert: 'concert', Festival: 'festival', Gig: 'gig', Comedy: 'comedy', 'Food and drink': 'food', Market: 'market',
  Holiday: 'christmas', 'Light show': 'lightshow', Art: 'art', Museum: 'museum', 'Club night': 'club', Theatre: 'theatre',
  Ballet: 'ballet', Trivia: 'trivia', Karaoke: 'karaoke', DJ: 'dj', Sport: 'sport'
};

export type StockPhoto = { uri: string; credit: string };

// null: nothing fits (kind Other with no matching words), so the event keeps its colour header.
export function eventPhoto(e: { title: string; kind: string; about?: string | null }): StockPhoto | null {
  const text = e.title + ' ' + (e.about || '');
  const hit = TOPICS.find((t) => t.re.test(text) && (!t.kinds || t.kinds.includes(e.kind)));
  const name = hit ? hit.photo : KIND[e.kind];
  return name ? { uri: BASE + name + '.jpg', credit: 'Photo: Pexels' } : null;
}
