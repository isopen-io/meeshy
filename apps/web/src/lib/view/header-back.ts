import { currentHistory, reelsExitOf } from '@/lib/reels/exit';

/**
 * **LE CHEVRON D'EN-TÊTE REVIENT À L'ÉCRAN D'ORIGINE** (#18318, constat N3) —
 * le retour de la pile iOS. Posé en `onClick` d'un `<Link replace>` vers le
 * parent : quand l'entrée précédente est dans Meeshy (même lecture que la
 * sortie des Réels, `lib/reels/exit.ts`), il recule l'historique et le lien ne
 * navigue pas ; sinon (lien profond, rechargement) le lien REMPLACE l'adresse
 * par le parent, sans empiler une entrée que le retour système rouvrirait. Le
 * lien garde son `href` : il s'ouvre toujours dans un onglet.
 */
export function returnToOrigin(event: { readonly preventDefault: () => void }): void {
  if (reelsExitOf(currentHistory()) !== 'back') return;
  event.preventDefault();
  window.history.back();
}
