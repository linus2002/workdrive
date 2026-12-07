import { useRef } from 'react';

const coarse = () => typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches;

/**
 * Touch: a tap opens the item (or toggles it while you're selecting), a long press selects it.
 * Mouse/keyboard keep click-to-select, double-click-to-open.
 */
export function useTapBehaviour(item, { selectionMode, onClick, onOpen, toggleSelect }) {
  const timer = useRef(null);
  const longPressed = useRef(false);
  const start = useRef(null);
  const cancel = () => { clearTimeout(timer.current); timer.current = null; };
  return {
    onPointerDown: (e) => {
      if (e.pointerType !== 'touch') return;
      longPressed.current = false;
      start.current = { x: e.clientX, y: e.clientY };
      cancel();
      timer.current = setTimeout(() => { longPressed.current = true; toggleSelect(item); navigator.vibrate?.(15); }, 500);
    },
    onPointerMove: (e) => { if (timer.current && start.current && Math.hypot(e.clientX - start.current.x, e.clientY - start.current.y) > 10) cancel(); },
    onPointerUp: cancel,
    onPointerCancel: cancel,
    onClick: (e) => {
      if (longPressed.current) { longPressed.current = false; e.preventDefault(); return; }
      if (coarse() && !e.shiftKey && !e.metaKey && !e.ctrlKey) {
        if (selectionMode) toggleSelect(item); else onOpen(item);
        return;
      }
      onClick(e, item);
    },
    onContextMenuCapture: (e) => {
      // The long press already selected the item; don't also pop the menu over it.
      if (longPressed.current) { e.preventDefault(); e.stopPropagation(); }
    },
  };
}
