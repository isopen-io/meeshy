import { act } from 'react';

/**
 * OUVRIR LE MENU DE LA BAGUETTE (#24424, § E) — éphémère, flou, vue unique et les effets sont rangés derrière la
 * baguette du champ, plus derrière le « + ». Un témoin qui touche l'un d'eux l'ouvre comme le ferait la personne.
 */
export const OPEN_ATTACH_MENU = 'button[aria-label="Ouvrir le menu des pièces jointes"]';
export const WAND_DOOR = '[data-composer-door="wand"]';

export function openComposerTools(host: ParentNode): void {
  if (host.querySelector('[data-composer-wand-menu]') !== null) return;
  const wand = host.querySelector<HTMLButtonElement>(WAND_DOOR);
  if (wand !== null) act(() => wand.click());
}
