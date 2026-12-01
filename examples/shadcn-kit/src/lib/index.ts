/**
 * Keeps a native `<dialog>` in step with an `open` value: `showModal()` when it should show, `close()` when not.
 * Framework-agnostic; each target calls it whenever `open` changes, once the element exists.
 */
export function syncModal(
  dialog: HTMLDialogElement | null | undefined,
  open: boolean
): void {
  if (!dialog) return;
  if (open && !dialog.open) dialog.showModal();
  else if (!open && dialog.open) dialog.close();
}

/**
 * The keyboard pattern of a tab list: ArrowLeft and ArrowRight move to the previous or next enabled tab, wrapping
 * at the ends, and Home and End move to the first or last. The tab that gets focus is also clicked, so selection
 * follows focus. Framework-agnostic; call it from the tab list's `keydown` handler.
 */
export function moveTabsFocus(event: {
  key: string;
  target: EventTarget | null;
  currentTarget: EventTarget | null;
  preventDefault(): void;
}): void {
  const list = event.currentTarget as HTMLElement | null;
  const current = (event.target as HTMLElement | null)?.closest<HTMLElement>(
    '[role="tab"]'
  );
  if (!list || !current) return;
  const tabs = [...list.querySelectorAll<HTMLElement>('[role="tab"]')].filter(
    (tab) =>
      tab.closest('[role="tablist"]') === list &&
      !tab.hasAttribute('disabled') &&
      tab.getAttribute('aria-disabled') !== 'true'
  );
  const index = tabs.indexOf(current);
  if (index === -1) return;
  const last = tabs.length - 1;
  const nextIndex =
    event.key === 'ArrowRight'
      ? index === last
        ? 0
        : index + 1
      : event.key === 'ArrowLeft'
        ? index === 0
          ? last
          : index - 1
        : event.key === 'Home'
          ? 0
          : event.key === 'End'
            ? last
            : undefined;
  if (nextIndex === undefined) return;
  event.preventDefault();
  const next = tabs[nextIndex];
  if (!next) return;
  next.focus();
  next.click();
}
