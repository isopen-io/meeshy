import type { PublicationMode } from './publications';

/**
 * **LES TOUCHES DE LA CARTE UNIFIÉE** (#22715, miroir de `UnifiedMapKeys` d'iOS) : 1, 2 et 3 choisissent l'affichage
 * des publications (⌘1 à ⌘3 sur iPad — ⌘ chiffre change d'onglet dans un navigateur, d'où le chiffre seul), et les
 * flèches parcourent le rail. Pur : des touches et des index, aucun DOM.
 */

const MODE_BY_KEY: Readonly<Record<string, PublicationMode>> = { '1': 'density', '2': 'pins', '3': 'list' };

/** L'affichage que choisit une touche ; `null` pour toute autre. */
export const modeOfKey = (key: string): PublicationMode | null => MODE_BY_KEY[key] ?? null;

/**
 * L'entrée du rail que vise une touche : ↓ la suivante, ↑ la précédente, Début et Fin les bouts. En bout de rail, il
 * résiste, sans boucle (`railNeighbor`) ; une autre touche, ou un rail vide, ne déplace rien.
 */
export function railKeyTarget({ index, count, key }: { readonly index: number; readonly count: number; readonly key: string }): number | null {
  if (count <= 0) return null;
  const last = count - 1;
  const targets: Readonly<Record<string, number>> = { ArrowDown: Math.min(last, index + 1), ArrowUp: Math.max(0, index - 1), Home: 0, End: last };
  return targets[key] ?? null;
}
