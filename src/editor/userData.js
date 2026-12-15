// What the editors keep in this browser for one person: Quick Parts, the custom dictionary and the default design
// (Design → Set as Default). Kept under the person's user id (not their display name, which two people can share),
// and removed when they sign out, so the next person at a shared computer doesn't get them.

/** The localStorage key for `what` ('quickparts' | 'dict' | 'design-default') of the person `who` (user id). */
export const userKey = (what, who) => `wd-${what}:${who || 'anon'}`;

const PREFIXES = ['wd-quickparts:', 'wd-dict:', 'wd-design-default'];

/** Signed out: every person's editor data goes (older versions kept some under the display name, or no name at all). */
export function clearEditorData() {
  try {
    const gone = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && (k === 'wd-dict' || PREFIXES.some((p) => k.startsWith(p)))) gone.push(k);
    }
    gone.forEach((k) => localStorage.removeItem(k));
  } catch { /* storage blocked */ }
}
