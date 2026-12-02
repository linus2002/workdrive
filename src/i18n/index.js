// Tiny translation runtime (no dependency).
//
// Keys ARE the English source strings, so anything not in a catalog (or not yet loaded) falls back to English:
//   t('New folder')                              -> 'Bagong folder' (fil)
//   t('Moved {name} to Trash', { name })         -> {placeholders} are filled from vars
//   t('{n, plural, one {# item} other {# items}}', { n: 3 })
//                                                -> ICU-lite plurals: `{var, plural, <cat> {…} other {…}}`, categories
//                                                   from Intl.PluralRules (one/few/many/other) plus exact `=0`, `=1`;
//                                                   `#` is the locale-formatted number. Branches may contain {name}.
// Catalogs: en is the source (no file needed); fil and es are lazy-loaded with dynamic import().
// In components use `const t = useT();` (re-renders when the language setting changes). The plain `t` export
// translates with whatever language is active right now (fine for event handlers / toasts).
import { useEffect, useSyncExternalStore } from 'react';
import { useDrive } from '../store/DriveStore';

import { resolveLanguage, setLanguage, subscribeLanguage, activeLanguage, translatorFor } from './core.js';

export * from './core.js';

/**
 * Hook for components outside the workspace store (e.g. the update banner, mounted above it): follows the
 * language that's active, without choosing one. Inside the app, use useT.
 */
export function useActiveT() {
  const code = useSyncExternalStore(subscribeLanguage, activeLanguage, activeLanguage);
  return translatorFor(code);
}

/** Hook: returns a translator for the language in settings.language; re-renders when it changes or loads. */
export function useT() {
  const { state } = useDrive();
  const want = resolveLanguage(state.settings?.language);
  useEffect(() => { setLanguage(want); }, [want]);
  const code = useSyncExternalStore(subscribeLanguage, activeLanguage, activeLanguage);
  return translatorFor(code);
}
