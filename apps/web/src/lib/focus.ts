/**
 * Focus-trap Svelte action (v1.0 polish): Tab/Shift+Tab cycle inside the
 * dialog, focus enters on mount and returns to the previously-focused
 * element on destroy. Esc stays the dialog's own handler — this only
 * constrains Tab.
 */

const FOCUSABLE =
  'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])';

export function trapFocus(node: HTMLElement) {
  const previouslyFocused = document.activeElement as HTMLElement | null;

  function onKeydown(event: KeyboardEvent) {
    if (event.key !== 'Tab') return;
    const focusables = [...node.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
      (el) => !el.hasAttribute('disabled') && el.offsetParent !== null,
    );
    if (focusables.length === 0) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    const active = document.activeElement;
    const inside = active !== null && node.contains(active);
    if (event.shiftKey && (!inside || active === first)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && (!inside || active === last)) {
      event.preventDefault();
      first.focus();
    }
  }

  // Initial focus: the first focusable descendant (the quick switcher's
  // input, the settings dialog's close button).
  const first = node.querySelector<HTMLElement>(FOCUSABLE);
  first?.focus();

  node.addEventListener('keydown', onKeydown);
  return {
    destroy() {
      node.removeEventListener('keydown', onKeydown);
      previouslyFocused?.focus?.();
    },
  };
}
