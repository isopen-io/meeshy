import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';

import { Composer } from '@/components/composer';

/**
 * OUVRIR LE MENU DE LA BAGUETTE (#24424, § E) — éphémère, flou, vue unique et les effets sont rangés derrière la
 * baguette du champ, plus derrière le « + ». Un témoin qui touche l'un d'eux l'ouvre comme le ferait la personne.
 */
export const OPEN_ATTACH_MENU = 'button[aria-label="Ouvrir le menu des pièces jointes"]';
export const WAND_DOOR = '[data-composer-door="wand"]';
const WAND_MENU = '[data-composer-wand-menu]';

export function openComposerTools(host: ParentNode): void {
  if (host.querySelector(WAND_MENU) !== null) return;
  leaveTheField(host);
  const wand = host.querySelector<HTMLButtonElement>(WAND_DOOR);
  if (wand !== null) act(() => wand.click());
}

/**
 * AU FOCUS, LE CHAMP NE PORTE QUE LA LANGUE (#24546) : une ligne d'une seule hauteur n'a pas la place de la baguette.
 * La personne quitte le champ (le clavier se range), et la baguette revient — le témoin fait de même.
 */
function leaveTheField(host: ParentNode): void {
  if (host.querySelector(WAND_DOOR) !== null) return;
  const field = host.querySelector<HTMLTextAreaElement>('textarea');
  if (field !== null && field === document.activeElement) act(() => field.blur());
}

/**
 * LE MENU SE CHARGE À LA DEMANDE (`lazy()`, préchargé au repos par le composeur). Un fichier de témoins qui l'ouvre
 * le charge UNE fois avant ses tests, comme le repos le fait chez la personne : sans cela, son premier test verrait la
 * baguette ouverte sur un menu encore en route, et le verdict dépendrait de l'ordre des fichiers.
 */
export async function preloadComposerWandMenu(): Promise<void> {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(createElement(Composer, { onSend: () => undefined, preferred: ['fr'] })));
  openComposerTools(container);
  const settle = async (left: number): Promise<void> => {
    if (left === 0 || container.querySelector(WAND_MENU) !== null) return;
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    await settle(left - 1);
  };
  await settle(50);
  const loaded = container.querySelector(WAND_MENU) !== null;
  act(() => root.unmount());
  container.remove();
  if (!loaded) throw new Error('le menu de la baguette ne s’est pas chargé');
}
