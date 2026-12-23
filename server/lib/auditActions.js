/**
 * What a browser may write into the activity log (the `action` of an entry it sends, see Workspace.applyList).
 * Everything else in the log is written by the server itself. An entry with an action not listed here is refused:
 * nobody can make up entries ("IT: re-enter your password …") that read like the app's own. Every action the app
 * logs from the browser (log(), logEvent(), commitVersion() in src/) must be listed: tests/unit/batchC5-drive.test.js
 * checks that.
 */
export const CLIENT_AUDIT_ACTIONS = new Set([
  'Access expiration changed', 'Approval cancelled', 'Approval complete', 'Approval rejected', 'Approval reminder sent',
  'Approval requested', 'Approved', 'Archive extracted', 'Auto-labeled', 'Bulk renamed', 'Comment reopened',
  'Comment resolved', 'Commented', 'Copied', 'Created from template', 'Custom fields removed', 'Custom fields updated',
  'Data template created', 'Data template deleted', 'Data template updated', 'DLP warning overridden', 'Document signed',
  'Downloaded with markup', 'Expired access removed', 'File created', 'File deleted', 'File downloaded', 'File locked',
  'File renamed', 'File request created', 'File request deleted', 'File request updated', 'File shared', 'File unlocked',
  'File uploaded', 'Files received via request', 'Files uploaded', 'Folder created', 'Folder restored',
  'Guest access removed', 'Guest access updated', 'Invitation copied', 'Kept own change after a conflict', 'Label added',
  'Label created', 'Label deleted', 'Label removed', 'Legal hold placed', 'Legal hold released', 'Link created',
  'Markup saved', 'Member added', 'Member removed', 'Moved', 'New version', 'New version uploaded',
  'Organization settings updated', 'Password change failed', 'Password changed', 'Permanently deleted',
  'Permission changed', 'Public link limited (DLP)', 'Rejected', 'Replied to comment', 'Restored', 'Retention cleanup',
  'Sensitive data dismissed', 'Sensitive data restored', 'Session ended', 'Share blocked (DLP)', 'Shortcut created',
  'Sign-in failed', 'Signature declined', 'Signature reminder sent', 'Signature request blocked (DLP)',
  'Signature request cancelled', 'Signature request completed', 'Signature request viewed', 'Signature requested',
  'Sign-in details copied', 'Signed in', 'Signed out', 'Signed out everywhere', 'Suggestions applied', 'Task assigned', 'Task completed',
  'Task reassigned', 'Task reopened', 'Team folder created', 'Team folder deleted', 'Team folder renamed',
  'Two-factor authentication disabled', 'Two-factor authentication enabled', 'User invited', 'User offboarded',
  'User removed', 'User updated', 'Users exported', 'Version deleted', 'Version downloaded', 'Version restored',
  'Versions compared', 'Workspace exported', 'Workspace restored from backup',
]);

/**
 * Of those, the ones the server records itself (see src/data/serverAudit.js): a browser's copy is not kept. They stay
 * listed above because the browser-only demo logs them.
 */
export { SERVER_AUDIT_ACTIONS } from '../../src/data/serverAudit.js';

/** Longest `details` text kept from a browser (longer text is cut). */
export const CLIENT_AUDIT_DETAILS = 1000;
