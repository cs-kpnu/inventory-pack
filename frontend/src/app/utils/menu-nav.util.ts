function isMenuItemVisible(el: HTMLElement): boolean {
  if (el.closest('[inert], [hidden], [aria-hidden="true"]')) {
    return false;
  }
  if (typeof window === 'undefined' || typeof window.getComputedStyle !== 'function') {
    return true;
  }
  const style = window.getComputedStyle(el);
  return style.display !== 'none' && style.visibility !== 'hidden';
}

export function getEnabledMenuItems(menu: HTMLElement | null | undefined): HTMLElement[] {
  if (!menu) {
    return [];
  }
  return Array.from(menu.querySelectorAll<HTMLElement>('[role="menuitem"]')).filter((el) => {
    if (el instanceof HTMLButtonElement && el.disabled) {
      return false;
    }
    return el.getAttribute('aria-disabled') !== 'true' && isMenuItemVisible(el);
  });
}

export function handleMenuNavKeydown(
  event: KeyboardEvent,
  menu: HTMLElement | null | undefined,
): boolean {
  if (
    event.key !== 'ArrowDown' &&
    event.key !== 'ArrowUp' &&
    event.key !== 'Home' &&
    event.key !== 'End'
  ) {
    return false;
  }

  event.preventDefault();
  event.stopPropagation();
  const items = getEnabledMenuItems(menu);
  if (items.length === 0) {
    return true;
  }

  const activeIndex = items.indexOf(document.activeElement as HTMLElement);
  if (event.key === 'Home') {
    items[0].focus();
  } else if (event.key === 'End') {
    items[items.length - 1].focus();
  } else if (event.key === 'ArrowDown') {
    items[activeIndex < 0 ? 0 : (activeIndex + 1) % items.length].focus();
  } else {
    items[activeIndex <= 0 ? items.length - 1 : activeIndex - 1].focus();
  }
  return true;
}
