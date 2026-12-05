/** Keep the highlighted row inside its own list. Does not move the page behind it. */
export function scrollActiveOption(container: HTMLElement | null, index: number) {
  if (!container || index < 0) return;
  const row = container.querySelector<HTMLElement>(`[data-option-index="${index}"]`);
  if (!row) return;
  const list = container.getBoundingClientRect();
  const item = row.getBoundingClientRect();
  if (item.top < list.top) container.scrollTop -= list.top - item.top;
  else if (item.bottom > list.bottom) container.scrollTop += item.bottom - list.bottom;
}

export function placeFloatingMenu(anchor: HTMLElement | null, width: number, maxHeight = 256) {
  if (!anchor || typeof window === 'undefined') return null;
  const rect = anchor.getBoundingClientRect();
  const menuWidth = Math.min(width, Math.max(160, window.innerWidth - 16));
  let left = rect.left;
  if (left + menuWidth > window.innerWidth - 8) left = Math.max(8, window.innerWidth - menuWidth - 8);
  let top = rect.bottom + 4;
  if (top + maxHeight > window.innerHeight - 8 && rect.top > maxHeight * 0.6) {
    top = Math.max(8, rect.top - maxHeight - 4);
  }
  return { top, left, width: menuWidth, maxHeight };
}
