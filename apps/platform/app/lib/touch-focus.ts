/** True on touch-first devices, where focusing a text field raises the on-screen keyboard. */
export function isCoarsePointer(): boolean {
  // Server renders have no matchMedia; they never autofocus anyway.
  return globalThis.matchMedia?.("(pointer: coarse)").matches;
}

const TEXT_ENTRY =
  'input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=button]):not([disabled]), textarea:not([disabled]), [contenteditable="true"]';

/**
 * Radix overlays focus their first field on open. On a coarse pointer that raises the
 * keyboard, shrinks the visual viewport and moves the overlay before the user asked to
 * type. Focus the list (cmdk) or the overlay itself instead; the keyboard appears only
 * when the user taps the search field. Fine pointers keep the default autofocus.
 */
export function keepTouchKeyboardClosed(event: Event): void {
  if (event.defaultPrevented || !isCoarsePointer()) return;
  const container = event.currentTarget ?? event.target;
  if (!(container instanceof HTMLElement) || !container.querySelector(TEXT_ENTRY)) return;
  event.preventDefault();
  const list = container.querySelector<HTMLElement>("[cmdk-list]");
  (list ?? container).focus({ preventScroll: true });
}
