import { accessOf, canManage, ownsToManage } from '../store/selectors';

/**
 * Who may change an item's sharing (people, link settings): its owner, or a team folder's admins and organizers.
 * Mirrors the server's rule (server/lib/workspace.js: MANAGE_FIELDS need canManage or ownership). Editors can
 * change the contents but not who else gets in. In a team folder the team role decides, also for what someone made.
 */
export const canShareItem = (state, item) => !!item && (canManage(accessOf(state, item)) || ownsToManage(state, item));
