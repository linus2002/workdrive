/**
 * The product's name as people see it: "<Organization> WorkDrive" once the organization has a name
 * (Admin Console → Organization), plain "WorkDrive" before that (and on pages shown before sign-in).
 */
export const PRODUCT = 'WorkDrive';
export const orgName = (org) => String(org?.name || '').trim();
export const appName = (org) => (orgName(org) ? `${orgName(org)} ${PRODUCT}` : PRODUCT);
