import { useCallback, useEffect, useState } from 'react';

const VIEWS = ['list', 'grid'];

/** The list or grid view remembered for one kind of list (`key`), or null when that list was never switched. */
export function rememberedView(key) {
  try { const v = localStorage.getItem(key); return VIEWS.includes(v) ? v : null; } catch { return null; }
}

/**
 * List/grid view remembered per kind of list in this browser, like the sort: switching Recent to grid leaves
 * folders, Shared with Me and the rest as they were. A list never switched follows Settings → Default view.
 */
export function useListView(key, fallback) {
  const [chosen, setChosen] = useState(() => rememberedView(key));
  useEffect(() => { setChosen(rememberedView(key)); }, [key]);
  const setView = useCallback((v) => {
    if (!VIEWS.includes(v)) return;
    setChosen(v);
    try { localStorage.setItem(key, v); } catch { /* storage off: this visit only */ }
  }, [key]);
  return [chosen || (VIEWS.includes(fallback) ? fallback : 'list'), setView];
}
