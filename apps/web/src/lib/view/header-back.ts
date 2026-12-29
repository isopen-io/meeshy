import { currentHistory, reelsExitOf } from '@/lib/reels/exit';
import { navigate } from '@/lib/router';

import { onLayerEntry } from './layer-entry';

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

/**
 * **UN ÉCRAN QUI SE TERMINE REVIENT À SON ORIGINE** (#18318 N5) — la même
 * lecture que le chevron, pour un geste qui n'est pas un lien (« Inviter »
 * envoyé) : reculer l'historique quand l'entrée précédente est dans Meeshy,
 * sinon REMPLACER l'adresse par le parent.
 */
export function leaveToOrigin(parentUrl: string): void {
  if (reelsExitOf(currentHistory()) === 'back') {
    window.history.back();
    return;
  }
  navigate(parentUrl, true);
}

/**
 * **LE MÊME RETOUR, DEPUIS UNE CONFIRMATION** (#18332) — une suppression réussie
 * ferme sa fenêtre et quitte l'écran d'un même geste. La fenêtre rend d'abord
 * son entrée d'historique (`use-back-dismiss.ts`) ; reculer avant elle ne ferait
 * que la consommer, et l'écran supprimé resterait affiché.
 */
export function leaveToOriginOnceClosed(parentUrl: string): void {
  if (!onLayerEntry()) {
    leaveToOrigin(parentUrl);
    return;
  }
  window.addEventListener('popstate', () => leaveToOrigin(parentUrl), { once: true });
}
