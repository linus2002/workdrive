/**
 * Activity-log actions the server records itself, from what it really applied (Workspace.auditChanges): shares with
 * people (outside guests included), share links, permanent deletes, team membership and roles, accounts' roles and
 * status, legal holds and organization settings. A browser connected to a server doesn't log these (the entry would be
 * there twice), and the server doesn't keep one a browser sends: a scripted or modified client can neither leave them
 * out nor make them up. The browser-only demo still logs them itself.
 */
export const SERVER_AUDIT_ACTIONS = new Set([
  'File shared', 'Permission changed', 'Share removed', 'Link created', 'Link changed', 'Link turned off',
  'Permanently deleted', 'Member added', 'Member removed', 'User updated', 'User removed',
  'Legal hold placed', 'Legal hold released', 'Legal hold changed', 'Organization settings updated',
]);
