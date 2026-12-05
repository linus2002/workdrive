import { accessOf, canManage } from '../store/selectors';

/**
 * Who may change an item's sharing (people, link settings): its owner, or a team folder's admins and organizers.
 * Mirrors the server's rule (server/lib/workspace.js: MANAGE_FIELDS need canManage or ownership). Editors can
 * change the contents but not who else gets in.
 */
export const canShareItem = (state, item) => !!item && (canManage(accessOf(state, item)) || item.ownerId === state.meId);
