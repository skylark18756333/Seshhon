// Google ratings and photos were removed on 2026-12-14 to cut costs (the google-rating Edge Function is gone).
// MapTab.tsx still imports this while the map fix (PR 246) is open, so it answers "no Google data" every time.
// Delete this file and its use in MapTab's PickCard once that PR has merged.
export type GoogleRating = { rating: number; count: number; url: string | null; price: number | null; open: boolean | null; photo: string | null; photoBy: string | null; summary: string | null; hours: string[] | null };

export function useGoogleRating(_id: string | null): GoogleRating | null {
  return null;
}
