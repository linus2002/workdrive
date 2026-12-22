import { accessOf, canManage, ownsToManage, isGuestMe } from '../store/selectors';

/** Owner, or a team folder's admin or organizer: the people who look after an item's sharing. */
const managesSharing = (state, item) => !!item && (canManage(accessOf(state, item)) || ownsToManage(state, item));

/**
 * Who may change an item's sharing (people, link settings): its owner, or a team folder's admins and organizers.
 * Mirrors the server's rule (server/lib/workspace.js: MANAGE_FIELDS need canManage or ownership). Editors can
 * change the contents but not who else gets in. In a team folder the team role decides, also for what someone made.
 * Outside guests never share (people or links), whatever their role: the server refuses it too (guestShareProblem).
 */
export const canShareItem = (state, item) => managesSharing(state, item) && !isGuestMe(state);

/**
 * May take sharing away: remove people, turn the link off. A guest who set up sharing before guests lost it may
 * still undo it (the server allows changes that only remove).
 */
export const canUnshareItem = (state, item) => managesSharing(state, item);

/** The new list of people only removes people (and changes nobody's access): a guest may do that. */
export const onlyRemovesShares = (prev, next) => (next || []).every((x) => (prev || []).some((p) => JSON.stringify(p) === JSON.stringify(x)));
