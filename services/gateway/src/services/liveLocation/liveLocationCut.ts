/**
 * LA COUPURE de la position en direct (#16794) — un blocage éteint, À L'INSTANT,
 * le partage en cours entre les deux comptes, dans les deux sens.
 *
 * Sans elle, le filtre d'annonce de `LocationHandler` ne voyait le blocage qu'à
 * son rafraîchissement suivant (une minute), soit jusqu'à 120 positions
 * successives vers le pair bloqué, puis une épingle figée sur la dernière.
 *
 * Un partage vit dans le registre EN MÉMOIRE du processus qui porte la socket du
 * partageur, et la route de blocage s'exécute sur n'importe quelle instance. La
 * passerelle est aujourd'hui MONO-INSTANCE (un seul conteneur `meeshy-gateway`,
 * aucun `replicas` dans `docker-compose.prod.yml`, mesuré pour #16794) : la
 * coupure de ce processus couvre donc tous les partages. Le retrait de l'épingle,
 * lui, passe par `fetchSockets`, que l'adaptateur Redis résout sur chaque nœud.
 *
 * À la deuxième instance, un partage porté par un AUTRE nœud que celui qui reçoit
 * le blocage retombe sur l'invariant de #16745 : son exclusion n'arrive qu'au
 * rafraîchissement d'une minute — soit jusqu'à 120 positions successives, cf.
 * `BLOCK_SET_REFRESH_MS` — et son épingle reste figée chez le pair jusqu'à
 * l'arrêt. **C'est #23722**, et le canal qu'il emprunte EXISTE désormais :
 * `socketio/liveLocationStopRelay.ts` (#23711), posé pour les trois fins de vie
 * qui n'arrivent pas par la socket du partageur. #23711 statue cette coupure
 * hors de son périmètre, et dit pourquoi : ce qu'elle écrit n'est pas une fin de
 * vie mais un FILTRE, et la liste de blocage ne voyage pas (#23600).
 *
 * **Le pointeur précédent était PÉRIMÉ, et dans le sens qui trompe** : il
 * envoyait le lecteur chez #16800 chercher « le canal partagé, sur le patron de
 * `talkie:cut:<de>:<vers>` ». #16800 est fermée (PR #21112) et n'a pas livré de
 * canal : des deux formes qu'elle proposait, elle a tranché pour l'exclusion par
 * IDENTITÉ — une room par compte — explicitement parce que c'est « la seule qui
 * soit réellement sans état ». Le patron existe bien dans le dépôt, mais c'est
 * `services/talkie/talkieCut.ts`, et pas cette issue.
 *
 * > Une référence croisée vers une issue est une affirmation sur son CONTENU,
 * > pas seulement sur son numéro. Celle-ci était juste le jour où elle a été
 * > écrite, et l'issue a tranché autre chose — le pointeur a survécu à son sujet.
 */

export type LiveLocationCutter = {
  readonly cutPair: (pair: { readonly userA: string; readonly userB: string }) => Promise<void>;
};

let processCutter: LiveLocationCutter | null = null;

/** Le registre de CE processus : `LocationHandler` s'y déclare à sa construction. */
export const registerProcessLiveLocationCutter = (cutter: LiveLocationCutter): void => {
  processCutter = cutter;
};

/** À l'arrêt (`dispose`), seul le registre déclaré se retire : un successeur déjà posé reste. */
export const unregisterProcessLiveLocationCutter = (cutter: LiveLocationCutter): void => {
  if (processCutter === cutter) processCutter = null;
};

/** Sans sockets montées (tâche hors serveur, test de route), il n'y a aucun partage à couper. */
export async function cutLiveLocationsOnBlock(
  params: { readonly blockerId: string; readonly blockedId: string },
  cutter: LiveLocationCutter | null = processCutter,
): Promise<void> {
  if (!cutter) return;
  await cutter.cutPair({ userA: params.blockerId, userB: params.blockedId });
}
