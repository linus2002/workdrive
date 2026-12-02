import { useEffect, useRef } from 'react';

// Keyboard behaviour for the editors' dialogs: focus moves into the dialog when it opens (its [autofocus] /
// [data-autofocus] control, else the first field, else the first button), Tab stays inside it, Esc closes it (only
// the topmost dialog, and nothing underneath — like the file preview — also reacts), and focus returns afterwards.

const stack = [];
const FOCUSABLE = 'input:not([disabled]):not([type=hidden]), select:not([disabled]), textarea:not([disabled]), button:not([disabled]), [href], [tabindex]:not([tabindex="-1"])';

export function useDialogFocus(ref, onCancel) {
  const cb = useRef(onCancel);
  cb.current = onCancel;
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const back = document.activeElement;
    const token = {};
    stack.push(token);
    const items = () => [...el.querySelectorAll(FOCUSABLE)].filter((x) => x.offsetParent !== null || x === document.activeElement);
    const first = el.querySelector('[autofocus], [data-autofocus]') || items().find((x) => /^(INPUT|SELECT|TEXTAREA)$/.test(x.tagName)) || items()[0];
    if (first && !el.contains(document.activeElement)) setTimeout(() => first.focus({ preventScroll: true }), 0);
    const onKey = (e) => {
      if (stack[stack.length - 1] !== token) return;
      if (e.key === 'Escape') {
        e.preventDefault(); e.stopImmediatePropagation();
        cb.current?.();
        return;
      }
      if (e.key === 'Tab') {
        const list = items();
        if (!list.length) return;
        const i = list.indexOf(document.activeElement);
        if (!el.contains(document.activeElement)) { e.preventDefault(); list[0].focus(); return; }
        if (e.shiftKey && i === 0) { e.preventDefault(); list[list.length - 1].focus(); }
        else if (!e.shiftKey && i === list.length - 1) { e.preventDefault(); list[0].focus(); }
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      const at = stack.indexOf(token);
      if (at >= 0) stack.splice(at, 1);
      if (back && back.isConnected && typeof back.focus === 'function') setTimeout(() => back.focus({ preventScroll: true }), 0);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
}
