import { settleToast } from '../utils/saveNotice';

/** Why a team folder can't be deleted (api.deleteTeam refused it up front), in words. */
export function teamDeleteRefusal(t, r) {
  if (r.held) return t("{n, plural, one {Can't delete: # item is on legal hold. Release the hold first.} other {Can't delete: # items are on legal hold. Release the hold first.}}", { n: r.held });
  if (r.lockedBy?.length === 1) return t('{n, plural, one {Nothing was deleted: # file is checked out by {name}. Ask them to check it in first.} other {Nothing was deleted: # files are checked out by {name}. Ask them to check them in first.}}', { n: r.locked, name: r.lockedBy[0] });
  return t('{n, plural, one {Nothing was deleted: # file is checked out by someone else. Ask them to check it in first.} other {Nothing was deleted: # files are checked out by other people. Ask them to check them in first.}}', { n: r.locked });
}

/**
 * "Delete team folder", after the person confirmed: refused up front with the reason (legal hold, files someone else
 * has checked out), else "Deleting…" until the server has deleted it, then "Team folder deleted" (and `onDeleted`),
 * or why nothing was deleted. Returns the promise of the outcome (true: deleted).
 */
export function deleteTeamFolder({ api, ui, t, team, onDeleted }) {
  const r = api.deleteTeam(team.id);
  if (!r.ok) {
    ui.toast(teamDeleteRefusal(t, r), { type: 'error', duration: 8000 });
    return Promise.resolve(false);
  }
  const id = ui.toast(t('Deleting “{name}”…', { name: team.name }), { type: 'info', duration: 10 * 60000 });
  return r.saved.then((res) => {
    if (res.ok) {
      settleToast(ui, id, t('Team folder deleted'), { type: 'success', duration: 5000 });
      onDeleted?.();
      return true;
    }
    settleToast(ui, id, res.offline
      ? t('Can’t reach the WorkDrive server. Nothing was deleted; try again when you’re back online.')
      : t('“{name}” wasn’t deleted: {reason}', { name: team.name, reason: t(res.reason || 'The server refused the change') }), { type: 'error', duration: 8000 });
    return false;
  });
}
