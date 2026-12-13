// A venue's own listing (migration 0085): About, tags, price, links, accent colour and pictures the venue set on the
// website. The small bits come with api_venues (tags, price, accent, listed); About and the cover picture load when
// a pin is tapped (venue_listing), and every picture when the venue page opens (venue_gallery). Kept in memory only.
import { useEffect, useState } from 'react';
import { rpc } from './session';

export type Listing = {
  id: string; about: string | null; tags: string[]; website: string | null; phone: string | null; booking_url: string | null;
  instagram: string | null; price: number | null; accent: string | null; cover: string | null; pictures: number;
};
export const ACCENTS: Record<string, string> = { pink: '#FF4FA0', teal: '#2EC4B6', violet: '#7C6CFF', orange: '#FF8A3D', blue: '#4FA3FF', lime: '#C9F24A' };
export const accentOf = (a: string | null | undefined): string | null => (a && ACCENTS[a]) || null;
export const priceText = (n: number | null | undefined): string => (n ? '$$$$'.slice(0, Math.max(1, Math.min(4, n))) : '');

const JPEG = /^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/;
const HTTPS = /^https:\/\/[^\s<>"]+$/;
const cache: Record<string, Listing | null | 'loading'> = {};
const gallery: Record<string, string[] | 'loading'> = {};
const waiting: Record<string, Array<() => void>> = {};
const wake = (key: string) => { (waiting[key] || []).splice(0).forEach((f) => f()); };

function tidy(r: any): Listing | null {
  if (!r || typeof r !== 'object' || !r.id) return null;
  return {
    id: String(r.id), about: typeof r.about === 'string' && r.about.trim() ? r.about.trim() : null,
    tags: Array.isArray(r.tags) ? r.tags.map(String).slice(0, 8) : [],
    website: HTTPS.test(r.website || '') ? r.website : null, booking_url: HTTPS.test(r.booking_url || '') ? r.booking_url : null,
    phone: typeof r.phone === 'string' && /^\+?[0-9 ]{8,16}$/.test(r.phone) ? r.phone : null,
    instagram: typeof r.instagram === 'string' && /^[A-Za-z0-9._]{1,30}$/.test(r.instagram) ? r.instagram : null,
    price: typeof r.price === 'number' ? r.price : null, accent: typeof r.accent === 'string' ? r.accent : null,
    cover: typeof r.cover === 'string' && JPEG.test(r.cover) ? r.cover : null, pictures: Number(r.pictures) || 0
  };
}

function useWaiter(key: string, deps: unknown[]) {
  const [, bump] = useState(0);
  useEffect(() => {
    const done = () => bump((n) => n + 1);
    (waiting[key] = waiting[key] || []).push(done);
    return () => { waiting[key] = (waiting[key] || []).filter((f) => f !== done); };
  }, deps); // eslint-disable-line react-hooks/exhaustive-deps
}

// The venue's listing, or null while loading or when the venue hasn't set one up (id null skips the call).
export function useListing(id: string | null): Listing | null {
  useWaiter('l:' + id, [id]);
  useEffect(() => {
    if (!id || id in cache) return;
    cache[id] = 'loading';
    rpc<any>('venue_listing', { p_venue: id }).then((r) => { cache[id] = tidy(r); }, () => { cache[id] = null; }).then(() => wake('l:' + id));
  }, [id]);
  const e = id ? cache[id] : null;
  return e && e !== 'loading' ? e : null;
}

// Every approved picture for the venue page, cover first. Empty while loading or when there are none.
export function useGallery(id: string | null, want: boolean): string[] {
  useWaiter('g:' + id, [id, want]);
  useEffect(() => {
    if (!id || !want || id in gallery) return;
    gallery[id] = 'loading';
    rpc<any>('venue_gallery', { p_venue: id }).then((r) => {
      gallery[id] = Array.isArray(r) ? r.map((x: any) => x && x.picture).filter((p: any) => typeof p === 'string' && JPEG.test(p)) : [];
    }, () => { gallery[id] = []; }).then(() => wake('g:' + id));
  }, [id, want]);
  const g = id ? gallery[id] : null;
  return Array.isArray(g) ? g : [];
}

// An event's picture (venue events can have one), loaded when its details open.
const evPics: Record<string, string | null | 'loading'> = {};
export function useEventPicture(id: string | null, has: boolean): string | null {
  useWaiter('e:' + id, [id, has]);
  useEffect(() => {
    if (!id || !has || id in evPics) return;
    evPics[id] = 'loading';
    rpc<any>('event_picture', { p_event: id }).then((r) => { evPics[id] = typeof r === 'string' && JPEG.test(r) ? r : null; }, () => { evPics[id] = null; }).then(() => wake('e:' + id));
  }, [id, has]);
  const p = id ? evPics[id] : null;
  return p && p !== 'loading' ? p : null;
}

// Migration 0086: food and entry offers (never drinks), and an anonymous "listing view" count for the venue.
export type Offer = { id: string; type: string; title: string; start_time: string; end_time: string };
const offerCache: Record<string, Offer[]> = {};
export function useOffers(id: string | null): Offer[] {
  const [list, setList] = useState<Offer[]>(id ? offerCache[id] || [] : []);
  useEffect(() => {
    if (!id) { setList([]); return; }
    let live = true;
    rpc<Offer[]>('venue_offers', { p_venue: id })
      .then((r) => { const ok = Array.isArray(r) ? r.filter((o) => o && o.title && (o.type === 'Food' || o.type === 'Entry')).slice(0, 6) : []; offerCache[id] = ok; if (live) setList(ok); })
      .catch(() => {});
    return () => { live = false; };
  }, [id]);
  return list;
}
const seenNow = new Set<string>();
export function markSeen(id: string) {
  if (seenNow.has(id)) return;   // once per app open is plenty
  seenNow.add(id);
  rpc('venue_seen', { p_venue: id }).catch(() => {});
}
