function capteSaisie(e) {
  return e.defaultPrevented || e.isComposing ||
    e.target?.closest?.('input,textarea,select,[contenteditable]:not([contenteditable="false"]),[role="textbox"]');
}

export function raccourciRecherche(e) {
  if (e.repeat || e.altKey || capteSaisie(e)) return false;
  if (e.ctrlKey || e.metaKey) return !e.shiftKey && (e.code === 'Space' || e.key === ' ' || e.key?.toLowerCase() === 'k');
  return e.key === '/';
}

export function directionPage(e) {
  if (e.shiftKey || e.altKey || e.ctrlKey || e.metaKey || capteSaisie(e) ||
      e.target?.closest?.('[role="menu"],[role="tablist"],[role="slider"]')) return 0;
  return e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
}
