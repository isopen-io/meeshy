import type { Socket } from 'socket.io';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { ROOMS } from '@meeshy/shared/types/socketio-events';

import { PARTICIPATION_VIVANTE } from '../../routes/conversations/utils/access-control';
import { enhancedLogger } from '../../utils/logger-enhanced.js';

const logger = enhancedLogger.child({ module: 'JoinUserConversations' });

/**
 * Réessais de jonction de room, en plus de la première tentative.
 *
 * Extrait d'`AuthHandler` par #16687 suite : ce fichier était à 999 lignes,
 * soit le seuil au-delà duquel un découpage se justifie sans se discuter, et
 * le dépôt interdit d'ajouter à un fichier déjà hors budget — on extrait
 * d'abord, on ajoute ensuite.
 */
/**
 * EXPORTÉE depuis #20817 : la porte des rooms PERSONNELLES réessaie sous la
 * même borne, pour la même raison, et deux bornes jumelles divergeraient au
 * premier lot qui touche l'une (`join-personal-rooms.ts`).
 */
export const JOIN_RETRY_ATTEMPTS = 2;

/**
 * Rejoint chaque room de conversation, en ne réessayant que celles dont la
 * jonction a été REJETÉE (accroc passager de l'adaptateur). Rend les
 * identifiants restés hors de leur room après épuisement des réessais.
 *
 * **Sert les DEUX portes d'authentification** — l'inscrite sur toutes ses
 * conversations, l'invitée de lien partagé sur son unique room. La porte
 * invitée a longtemps appelé un `socket.join` NU : la garde de parité
 * d'`AuthHandler.test.ts` (§ « room joins — parité entre la porte inscrite et
 * la porte invitée ») compare désormais le nombre de tentatives des deux
 * portes, pour qu'un réessai ajouté d'un seul côté ne puisse plus tenir.
 *
 * Ce doc-comment vivait dans `AuthHandler`, où il est resté ORPHELIN quand
 * `b77a932da` a sorti la fonction sans lui : dix-sept lignes décrivant un code
 * absent, et six lignes ajoutées par-dessus ont fait franchir à ce fichier le
 * seuil de 1 000 lignes (#23763, #16721). La part déjà dite ici — la perte
 * SILENCIEUSE de message qu'une jonction non réessayée produit — n'a pas été
 * recopiée : elle est au doc-comment de `joinUserConversations` et au journal
 * d'escalade.
 */
export async function joinConversationRoomsWithRetry(socket: Socket, conversationIds: string[]): Promise<string[]> {
  const maxAttempts = 1 + JOIN_RETRY_ATTEMPTS;
  let pending = conversationIds;
  for (let attempt = 1; attempt <= maxAttempts && pending.length > 0; attempt++) {
    const results = await Promise.allSettled(pending.map(id => socket.join(ROOMS.conversation(id))));
    pending = pending.filter((_, i) => results[i].status === 'rejected');
  }
  return pending;
}

/**
 * Les rooms de conversation de ce compte, et ce que la jonction en a fait.
 *
 * Rend la liste des rooms DÉFINITIVEMENT échouées — souvent vide — ou
 * `undefined` quand la LECTURE elle-même est tombée (#16687 suite).
 *
 * **`[]` et `undefined` ne disent pas la même chose, et c'est tout l'objet de
 * cette signature.** `[]` AFFIRME « aucune room n'a échoué » ; `undefined`
 * avoue « je n'ai rejoint aucune room, et je ne sais même pas lesquelles ».
 * Le `catch` rendait `[]` — donc la socket entrait dans `connectedUsers` sans
 * marqueur, dans zéro room de conversation, et la file hors ligne la tenait
 * pour joignable : rien n'était enfilé pendant que
 * `io.to(ROOMS.conversation(...))` n'atteignait personne. Pour toute la vie
 * de cette socket, et sans recours — ce qui n'est pas enfilé n'existe nulle
 * part, donc la reconnexion suivante n'a rien à rejouer. C'est exactement le
 * danger que le journal d'escalade ci-dessous décrit, et que
 * `unreachableConversations` a été créé pour fermer.
 *
 * La jumelle `participant-superset.ts` porte la même leçon, mot pour mot :
 * elle rend `undefined`, jamais `[]`, quand elle tombe.
 *
 * Le seul `throw` que ce `try` puisse attraper est celui de la lecture :
 * `_joinConversationRoomsWithRetry` s'appuie sur `Promise.allSettled`, qui ne
 * rejette pas.
 */
export async function joinUserConversations(
prisma: Pick<PrismaClient, 'participant'>,
socket: Socket,
userId: string,
isAnonymous: boolean,
): Promise<string[] | undefined> {
  try {
    let conversations: { conversationId: string }[] = [];

    if (isAnonymous) {
      conversations = await prisma.participant.findMany({
        where: { id: userId, ...PARTICIPATION_VIVANTE },
        select: { conversationId: true }
      });
    } else {
      // #7389 — un inscrit banni dont la ligne a été rallumée (bannie
      // pendant une suppression pour soi, puis restaurée par
      // `restore-for-me` avant #10436) ne rejoint pas la room : il y
      // recevrait chaque `message:new` que les portes REST lui refusent.
      conversations = await prisma.participant.findMany({
        where: { userId: userId, ...PARTICIPATION_VIVANTE },
        select: { conversationId: true }
      });
    }

    const conversationIds = conversations.map(conv => conv.conversationId);
    const stillFailed = await joinConversationRoomsWithRetry(socket, conversationIds);
    if (stillFailed.length > 0) {
      // Escalated to error: after retries, these room joins are genuinely
      // broken. Because delivery gates the offline queue purely on
      // `connectedUsers.has(userId)`, this recipient now looks online but is
      // absent from these rooms — a message sent to them lands nowhere (no
      // live emit, no offline enqueue) until a later reconnect re-joins them.
      logger.error('conversation room joins failed after retries — recipient may miss live messages until reconnect', {
        userId,
        failed: stillFailed.length,
        total: conversationIds.length,
        conversationIds: stillFailed,
      });
    }
    logger.debug('user joined conversation rooms', { userId, count: conversationIds.length - stillFailed.length });
    return stillFailed;
  } catch (error) {
    // Jamais `[]` : voir le doc-comment. On n'a rejoint aucune room et on ne
    // sait pas lesquelles — l'appelant doit pouvoir le dire à la file.
    logger.error('error joining conversations for user — socket is unreachable for ALL its conversations', { userId, error });
    return undefined;
  }
}
