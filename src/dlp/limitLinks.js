// "Limit link" for a file with sensitive data (details panel, Admin Console → Data protection). The public link that
// exposes it may be the file's own or a folder's above it (exposureOf in ./dlp.js): limit the ones that expose it, and
// only say "limited" when none is left.
import { canShareItem } from '../sharing/canShare';
import { limitPublicLinks } from './dlp';

/** The folders above `item` whose public link exposes it (empty when only its own link does). */
export const parentLinkSources = (item, exp) => (exp.linkSources || []).filter((s) => s.id !== item.id);

/**
 * Limit every public link exposing `item` that the signed-in person may change, then tell them what happened.
 * Returns { limited, left } (see limitPublicLinks). log(source) records each change (optional).
 */
export function limitExposure({ state, api, ui, t, item, exp, log }) {
  const res = limitPublicLinks(api, exp.linkSources || [], (s) => canShareItem(state, s));
  for (const s of res.limited) log?.(s);
  const org = state.org.name;
  if (!res.left.length) {
    const parents = parentLinkSources(item, exp);
    ui.toast(parents.length
      ? t('“{name}” is now limited to {org} (the link on “{folder}” was limited too)', { name: item.name, org, folder: parents.map((p) => p.name).join('”, “') })
      : t('“{name}” is now limited to {org}', { name: item.name, org }), { type: 'success' });
  } else {
    ui.toast(t('“{name}” is still public through the link on “{folder}”. Ask whoever manages that folder to limit it.', { name: item.name, folder: res.left[0].name }), { type: 'error' });
  }
  return res;
}
