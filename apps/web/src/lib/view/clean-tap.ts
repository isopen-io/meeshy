import { LONG_PRESS_MS } from './long-press';
import { swipeMinimumDistance } from './swipe';

/**
 * **LE TOUCHER FRANC** (#21175) — ce qui distingue « ouvrir ce que la carte
 * montre » des gestes de la bulle qui la porte : un doigt qui a glissé au-delà
 * du seuil d'un balayage (`swipe.ts`) ou qui est resté posé jusqu'à l'appui long
 * (`long-press.ts`) n'ouvre rien. Les deux seuils sont ceux de la bulle, jamais
 * des copies. Sans appui connu (clavier, clic de script), le toucher est franc.
 */

export type TapPoint = { readonly x: number; readonly y: number; readonly at: number };

export function isCleanTap(start: TapPoint | null, end: TapPoint): boolean {
  if (start === null) return true;
  const travelled = Math.hypot(end.x - start.x, end.y - start.y);
  return travelled <= swipeMinimumDistance('normal') && end.at - start.at < LONG_PRESS_MS;
}
