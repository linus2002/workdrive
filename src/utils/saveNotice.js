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
      if (id) ui.updateToast(id, done, { type: 'success', duration: 5000 });
      else ui.toast(done, { type: 'success' });
    } else if (id) ui.dismissToast(id);
    return ok;
  });
}
