import { expect, type Page } from '@playwright/test';

const FINGER = 44;

/** What on the page does not work under a thumb: sideways scrolling, buttons out of reach, small ones. */
async function faults(page: Page): Promise<string[]> {
  return page.evaluate((finger) => {
    const found: string[] = [];
    const wide = document.documentElement.scrollWidth - window.innerWidth;
    if (wide > 0) found.push(`the page is ${String(wide)} px too wide`);
    // Whether something around it can be moved sideways to reach it, such as a row of tabs.
    const scrolls = (e: Element | null): boolean =>
      e !== null && ((/(auto|scroll)/.test(getComputedStyle(e).overflowX) && e.scrollWidth > e.clientWidth) || scrolls(e.parentElement));
    const nameOf = (e: Element): string =>
      `${e.tagName.toLowerCase()} "${(e.getAttribute('aria-label') ?? e.textContent).trim().slice(0, 40) || e.getAttribute('placeholder') || e.outerHTML.slice(0, 200)}"`;
    // Behind an open dialog nothing can be tapped, so only the dialog counts.
    const open = [...document.querySelectorAll('[role=dialog], [role=menu], [role=listbox]')].at(-1) ?? document.body;
    for (const e of open.querySelectorAll(
      'button, input, select, textarea, [role=menuitem], [role=option], [role=tab], a[data-slot=button], nav:not([aria-label=Breadcrumb]) a',
    )) {
      const box = e.getBoundingClientRect();
      const style = getComputedStyle(e);
      if (box.width < 2 || box.height < 2 || style.visibility === 'hidden' || style.opacity === '0') continue;
      if ((box.left < -1 || box.right > window.innerWidth + 1) && !scrolls(e.parentElement))
        found.push(`${nameOf(e)} is outside the screen`);
      // A tick or a radio is tapped by its label.
      const label = e.closest('label') ?? (e.id !== '' ? document.querySelector(`label[for="${CSS.escape(e.id)}"]`) : null);
      const small = /checkbox|radio|switch/.test(e.getAttribute('role') ?? e.getAttribute('type') ?? '');
      // A search box is tapped anywhere in it, and a card by its title's reach.
      const group = e.closest('[data-slot=input-group]');
      const reach = getComputedStyle(e, '::after').position === 'absolute' ? parseFloat(getComputedStyle(e, '::after').height) : 0;
      const area = (small && label ? label : (group ?? e)).getBoundingClientRect();
      const height = Math.max(area.height, Number.isNaN(reach) ? 0 : reach);
      if (height < finger - 0.5) found.push(`${nameOf(e)} is ${String(Math.round(height))} px high`);
    }
    return [...new Set(found)];
  }, FINGER);
}

export async function expectToFit(page: Page, what: string): Promise<void> {
  await expect.poll(() => faults(page), { message: what, timeout: 5_000 }).toEqual([]);
}
