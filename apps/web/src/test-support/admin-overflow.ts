import { act } from 'react';

const SHEET_ACTIONS: ReadonlySet<string> = new Set(['cancel', 'confirm', 'save']);

const press = async (element: HTMLElement | null) => {
  await act(async () => element?.click());
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
};

const menuActions = () => [...document.querySelectorAll<HTMLButtonElement>('[data-admin-overflow-sheet] [data-admin-action]')];

export const clearActions = (host: ParentNode, scope = '[data-admin-identity]') =>
  [...host.querySelectorAll<HTMLButtonElement>(`${scope} [data-admin-action]`)].filter(
    (button) => button.closest('[data-admin-overflow-sheet]') === null && !SHEET_ACTIONS.has(button.getAttribute('data-admin-action') ?? ''),
  );

export const overflowTrigger = (host: ParentNode, scope = '[data-admin-identity]') => host.querySelector<HTMLButtonElement>(`${scope} [data-admin-overflow]`);

export async function openOverflow(host: ParentNode, scope = '[data-admin-identity]') {
  if (menuActions().length > 0) return menuActions();
  await press(overflowTrigger(host, scope));
  return menuActions();
}

export async function closeOverflow() {
  if (menuActions().length > 0) await press(document.querySelector<HTMLElement>('[data-admin-overflow-sheet]')?.closest('dialog')?.querySelector<HTMLElement>('[data-sheet-close]') ?? null);
}

export async function offeredActions(host: ParentNode, scope = '[data-admin-identity]') {
  const clear = clearActions(host, scope).map((button) => button.getAttribute('data-admin-action'));
  const hidden = (await openOverflow(host, scope)).map((button) => button.getAttribute('data-admin-action'));
  await closeOverflow();
  return [...clear, ...hidden];
}

export async function reachAction(host: ParentNode, name: string, scope = '[data-admin-identity]') {
  const clear = clearActions(host, scope).find((button) => button.getAttribute('data-admin-action') === name);
  if (clear !== undefined) return clear;
  return (await openOverflow(host, scope)).find((button) => button.getAttribute('data-admin-action') === name) ?? null;
}
