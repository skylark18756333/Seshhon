// Android back: a screen inside a tab (the crawl planner, say) registers how to close itself while it is open,
// so back closes that first, before the app moves between tabs or leaves.
import { useEffect, useRef } from 'react';

const stack: { current: () => void }[] = [];

export function useBack(open: boolean, close: () => void) {
  const fn = useRef(close);
  fn.current = close;
  useEffect(() => {
    if (!open) return;
    stack.push(fn);
    return () => { const i = stack.lastIndexOf(fn); if (i >= 0) stack.splice(i, 1); };
  }, [open]);
}

// True if an open screen took the back press.
export function runBack(): boolean {
  const top = stack[stack.length - 1];
  if (!top) return false;
  top.current();
  return true;
}
