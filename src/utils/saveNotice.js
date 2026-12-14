/**
 * Turn a progress toast ("Restoring…", "Saving…") into its result. When the person already closed the progress
 * toast (or there was none), the result still shows, as a new toast: closing "Restoring…" doesn't lose "Restored".
 */
export function settleToast(ui, id, message, opts = {}) {
  if (id && ui.updateToast(id, message, opts) !== false) return id;
  return ui.toast(message, opts);
}

/**
 * Say "created" only once the server has the new item. `saved` is a promise from api.whenItemSaved (true: accepted,
 * false: refused). When the server answers quickly (or in the browser-only demo) only the success message shows. When
 * it takes longer (the server failed and the change is being retried, or it can't be reached) a "Saving…" message
 * shows first and turns into the success message when the change lands. A refusal just removes it: the sync message
 * already says what was undone and why.
 */
export function announceWhenSaved(ui, saved, { saving, done }, { delay = 800 } = {}) {
  let id = null;
  let settled = false;
  const timer = setTimeout(() => { if (!settled) id = ui.toast(saving, { type: 'info', duration: 10 * 60000 }); }, delay);
  return Promise.resolve(saved).then((ok) => {
    settled = true;
    clearTimeout(timer);
    if (ok) {
      settleToast(ui, id, done, { type: 'success', duration: 5000 });
    } else if (id) ui.dismissToast(id);
    return ok;
  });
}

/**
 * Show the workspace's current problem (a failed save being retried, storage trouble…) as a warning toast, and take
 * the previous one down as soon as it is resolved or replaced: a retry that succeeded used to leave "The server had
 * a problem saving your changes…" up for seconds next to "Folder created". Returns the toast now showing (or null).
 */
export function showProblem(ui, shownId, message) {
  if (shownId) ui.dismissToast(shownId);
  return message ? ui.toast(message, { type: 'warning' }) : null;
}
