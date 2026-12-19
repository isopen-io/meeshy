/**
 * LA COUPURE de la position en direct (#16794) — un blocage éteint, À L'INSTANT,
 * le partage en cours entre les deux comptes, dans les deux sens.
 *
 * Sans elle, le filtre d'annonce de `LocationHandler` ne voyait le blocage qu'à
 * son rafraîchissement suivant (une minute), soit jusqu'à 120 positions
 * successives vers le pair bloqué, puis une épingle figée sur la dernière.
 *
 * Un partage vit dans le registre EN MÉMOIRE du processus qui porte la socket du
 * partageur, et la route de blocage s'exécute sur n'importe quelle instance.
 *
 * **LA COUPURE ATTEINT TOUS LES NŒUDS DEPUIS #23722.** `LocationHandler.cutPair`
 * met un ordre `block-cut` sur le canal inter-instances
 * (`socketio/liveLocationStopRelay.ts`, posé par #23711), et chaque nœud en
 * dérive l'effet sur SES sessions de la paire : le filtre `blockRelated`, les
 * deux mémoires du pas, et le retrait de l'épingle chez le pair. Le retrait,
 * lui, passait déjà par `fetchSockets`, que l'adaptateur résout partout — mais
 * seulement pour les sessions que le nœud de la route CONNAÎT, ce qui n'était
 * aucune pour un partage hébergé ailleurs.
 *
 * **Ce que ce fichier affirmait avant, et qui était une PRÉMISSE et non un
 * fait** : « la passerelle est aujourd'hui MONO-INSTANCE, la coupure de ce
 * processus couvre donc tous les partages ». La mesure était juste (un seul
 * conteneur `meeshy-gateway`, aucun `replicas`) ; la conclusion ne valait que
 * tant que la mesure tenait, et elle se relisait comme une garde posée. C'est
 * ce que #23722 a corrigé, en même temps que le défaut.
 *
 * Ce que le pas d'une minute valait à la deuxième instance, et que l'ordre
 * ferme : jusqu'à 120 positions successives vers le bloqueur (cf.
 * `BLOCK_SET_REFRESH_MS`) — une trajectoire, pas un instant — et une épingle
 * figée chez lui jusqu'à l'arrêt. L'ordre ne porte AUCUNE liste de blocage, par
 * la décision de #23600 : seulement les deux identifiants de la paire, que la
 * route connaît déjà.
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
  readonly endSessionsForClosedConversation: (conversationId: string) => void;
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

/**
 * LA BASCULE EN BOUT EN BOUT (#13365) éteint les partages en cours du fil : à
 * partir de cet instant, le serveur ne relaie plus aucun lieu en clair dans
 * cette conversation, et une épingle laissée vivante continuerait d'en recevoir.
 *
 * L'extinction est celle de la CLÔTURE, et ce n'est pas un raccourci : les deux
 * disent « ce fil n'admet plus de lieu en clair ». Le terme avancé tait les
 * mises à jour d'après, le rattrapage saute l'entrée, l'ordre
 * `expire-conversation` traverse la grappe (#23711), et le verdict retenu d'une
 * session inconnue se retourne. Seule l'annonce `conversation:closed` n'en fait
 * pas partie : elle est l'affaire de `announceConversationClosed`, pas d'ici.
 */
export async function endLiveLocationsOnEndToEnd(
  params: { readonly conversationId: string },
  cutter: LiveLocationCutter | null = processCutter,
): Promise<void> {
  cutter?.endSessionsForClosedConversation(params.conversationId);
}
