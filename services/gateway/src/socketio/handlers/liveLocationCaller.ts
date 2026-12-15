import type { PrismaClient } from '@meeshy/shared/prisma/client';

import type { MeeshySocket as Socket } from '../typed-socket';
import { getConnectedUser, type SocketUser } from '../utils/socket-helpers';

/**
 * QUI APPELLE, et AU NOM DE QUELLE PARTICIPATION — les deux résolveurs que les
 * trois verbes de position en direct posent avant toute autre question.
 *
 * Extraits de `LocationHandler` par #23885, et la raison est de budget autant
 * que de cohésion : le fichier était à 996 lignes pour un plafond de cliquet à
 * 1 000, donc à QUATRE lignes de refuser le prochain lot — le dépôt prescrit
 * d'extraire d'abord et d'ajouter ensuite. Ces deux unités sont le bon candidat
 * parce qu'elles ne touchent NI le registre des partages, NI les minuteries, NI
 * la grappe : elles répondent à « qui est là », pas à « qui partage ».
 *
 * Les deux restent SÉPARÉES parce qu'elles répondent à deux questions, et que
 * `Participant.userId` est NUL pour un invité de lien : la seconde doit donc
 * choisir sa COLONNE, et c'est la règle du `CLAUDE.md` de la passerelle — une
 * requête sur la mauvaise colonne ne rend pas une erreur, elle rend une liste
 * VIDE, donc un refus silencieux.
 */
export type LiveLocationCaller = {
  readonly userId: string;
  readonly isAnonymous: boolean;
  readonly participantId?: string;
  readonly displayName: string;
};

/**
 * L'appelant derrière une socket, ou `null` quand la grappe ne le connaît pas.
 *
 * `socketToUser` porte un `User.id` pour un inscrit et un JETON DE SESSION pour
 * un invité ; `getConnectedUser` rend l'identité réelle des deux, et c'est elle
 * — jamais la clé — qui nomme la room personnelle de l'appelant.
 */
export function liveLocationCallerOf(
  socket: Socket,
  socketToUser: Map<string, string>,
  connectedUsers: Map<string, SocketUser>,
): LiveLocationCaller | null {
  const userIdOrToken = socketToUser.get(socket.id);
  if (!userIdOrToken) return null;

  const result = getConnectedUser(userIdOrToken, connectedUsers);
  if (!result) return null;

  return {
    userId: result.realUserId,
    isAnonymous: result.user.isAnonymous,
    participantId: result.user.participantId,
    displayName: result.user.displayName || 'Unknown',
  };
}

/**
 * La ligne `Participant` VIVANTE qui signe cet appelant dans ce fil, ou
 * `undefined`.
 *
 * `isActive: true` est la clause, et c'est elle qui fait de la SORTIE d'un fil
 * un refus d'écriture pour les trois verbes — le doc-comment de
 * `_expireMemberLocally` s'appuie dessus.
 */
export async function resolveLiveLocationParticipantId(
  prisma: Pick<PrismaClient, 'participant'>,
  caller: Pick<LiveLocationCaller, 'userId' | 'isAnonymous' | 'participantId'>,
  conversationId: string,
): Promise<string | undefined> {
  if (caller.isAnonymous) {
    if (!caller.participantId) return undefined;
    const participant = await prisma.participant.findFirst({
      where: { id: caller.participantId, conversationId, isActive: true },
      select: { id: true },
    });
    return participant?.id;
  }

  const participant = await prisma.participant.findFirst({
    where: { userId: caller.userId, conversationId, isActive: true },
    select: { id: true },
  });
  return participant?.id;
}

/**
 * L'APPELANT EST-IL ENCORE AU BOUT DU FIL ? (#23885)
 *
 * `handleLiveLocationStart` franchit SIX lectures asynchrones avant d'ouvrir sa
 * session, et `LocationHandler.handleSocketDisconnecting` est **synchrone** : il
 * se déclenche sur `disconnecting`, la dernière fenêtre où la socket est encore
 * dans ses rooms. Une socket morte PENDANT ces lectures a donc déjà été ramassée
 * quand le verbe revient, et la session ouverte après elle n'appartient plus à
 * personne : aucune déconnexion ne la retire, et son unique fin de vie est sa
 * MINUTERIE — soit **jusqu'à huit heures de position FIGÉE** chez les pairs.
 *
 * **FAIL-CLOSED, sur la DÉCLARATION de la socket.** `connected` est toujours
 * posé sur une vraie instance Socket.IO ; le namespace (`io.sockets.sockets`)
 * dirait la même chose, mais un `?.` ou un `!== false` défensif ferait
 * disparaître la garde sous un double incomplet **sans qu'un témoin rougisse** —
 * ce que `__tests__/location-local-sockets.ts` interdit explicitement depuis
 * #23600, et qui reste vrai ici. Un harnais qui ne pose pas `connected` voit son
 * démarrage REFUSÉ : c'est le harnais qu'on complète, jamais la garde qu'on
 * relâche, et `__tests__/LocationHandler.deadSocketStart-23885.test.ts` fige la
 * mutation qui distingue les deux polarités.
 *
 * Sa PLACE fait partie de la garantie, et elle est prouvée par mutation : le
 * `stopped` qu'un démarrage relaie ferme la paire `(fil, compte)` sur toute la
 * grappe (#23721), donc refuser APRÈS l'avoir émis couperait le partage VIVANT
 * d'un second appareil sans rien ouvrir à la place — un défaut pire que celui
 * qu'on ferme. C'est aussi pourquoi elle ne vit pas dans `registry.open`.
 */
export function callerSocketStillAlive(socket: Pick<Socket, 'connected'>): boolean {
  return socket.connected === true;
}
