import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { conversationAudienceRooms, loadLiveAudience } from './conversationAudienceRooms';

/**
 * L'ADRESSE d'une diffusion de réaction — la room de conversation PLUS les rooms
 * personnelles (#20989).
 *
 * ## Le trou, en trois faits mesurés
 *
 * 1. les émetteurs de réaction n'adressaient que `conversation:<id>` ;
 * 2. un client **quitte délibérément** cette room en fermant le fil
 *    (`ConversationHandler.handleConversationLeave` : `await socket.leave(room)`,
 *    que le SDK iOS émet à la fermeture) ;
 * 3. un départ délibéré ne pose **aucun** marqueur d'injoignabilité — les seuls
 *    écrivains de `unreachableConversations` sont des ÉCHECS de jonction.
 *
 * La conséquence est arithmétique, et elle se lit dans
 * `offlineParticipantQueue` : le pair est connecté, rien ne le dit injoignable
 * ⇒ `reachableHere` est vrai ⇒ `continue` ⇒ **aucune entrée de file**. Et il
 * n'est plus dans la room ⇒ **aucune émission en direct**. Les deux canaux le
 * manquent, et il n'y a pas de troisième : une réaction posée pendant qu'un pair
 * est sur sa LISTE de conversations ne l'atteignait jamais, et rien ne le
 * réparait — ni événement, ni rejeu durable, seulement la réouverture du fil et
 * un `reaction:request-sync`.
 *
 * ## Pourquoi `loadLiveAudience` et NON `loadAdmittedAudience`
 *
 * C'est la loi que le dépôt applique déjà aux cinq jumeaux de cette famille
 * (`broadcastMessageMutation` pour `deleted` / `expired` / `pinned` /
 * `unpinned`, `emitMessageDeletedToAudience`, `broadcastViewOnceFact`,
 * `broadcastAttachmentDeleted`, `announceCitedPostWithdrawal`), et la raison y
 * est écrite : **ces charges ne portent que des IDS, jamais de contenu.**
 *
 * Mesuré sur les deux contrats de cette famille, et c'est ce qui autorise
 * l'arbitrage simple : `ReactionUpdateEvent` porte
 * `{ messageId, conversationId, participantId, userId?, emoji, action,
 * aggregation, timestamp }`, et `ReactionBroadcastAggregation` porte
 * `{ emoji, count, participantIds }` — pas une ligne de texte, pas un nom
 * d'affichage. `AttachmentReactionUpdateEventData` ajoute un `reactionSummary`,
 * qui est un COMPTE.
 *
 * La porte des liens de partage (`loadAdmittedAudience`) garde « tout ce qui
 * porte du CONTENU » (#20868), et c'est elle qui a fermé l'EXTRAIT d'une
 * réaction (#20980) — du texte, lui. Ce module ne la convoque donc pas, et il
 * ne décide rien de ce côté : **il n'y a aucune décision d'admission à prendre
 * ici, parce qu'il n'y en a pas une à changer.** La room de conversation est
 * rejointe inconditionnellement par un invité de lien
 * (`join-user-conversations.ts`), donc un porteur de lien mort qui a le fil
 * OUVERT recevait déjà ces événements avant ce lot ; élargir aux rooms
 * personnelles ajoute de la PORTÉE, pas une permission. Resserrer cette famille
 * sur l'admission serait un autre lot, avec sa propre instruction.
 *
 * ## Ce que coûte la lecture, mesuré avant d'être arbitré
 *
 * Un `participant.findMany` borné sur `conversationId`, projeté à deux colonnes
 * (`{ id, userId }`). Les trois sites qui l'appellent lisent DÉJÀ au moins une
 * fois dans la même fenêtre : les deux gestionnaires socket paient une lecture
 * d'agrégation juste avant, et le transport REST appelle
 * `emitConversationActivityUpdate`, dont la lecture de participants est un
 * SUR-ENSEMBLE de celle-ci (`PREVIEW_PARTICIPANT_SELECT`). Les fondre serait
 * coupler deux canaux indépendants dont l'un est détaché — ce n'est pas le lot.
 *
 * ## Et une lecture qui tombe ne retire rien
 *
 * `loadLiveAudience` ne lève pas : elle rend `{ targets: [], complete: false }`,
 * et `conversationAudienceRooms` rend alors la room de conversation **SEULE** —
 * exactement le comportement d'avant ce lot, jamais « personne ». Le plafond de
 * lecture TRONQUE en le journalisant plutôt que de jeter, pour la même raison :
 * une audience de plus de 50 000 ne doit pas retomber sur une adresse plus
 * étroite que celle qu'elle avait.
 *
 * Une UNIQUE émission sur le tableau entier, parce que Socket.IO ne dédoublonne
 * par socket que PAR ÉMISSION.
 */
export async function reactionAudienceTarget(
  prisma: Pick<PrismaClient, 'participant' | 'userMessageDeletion'>,
  conversationId: string,
  options: { readonly about: string; readonly onError?: (error: unknown) => void },
): Promise<string | string[]> {
  const audience = await loadLiveAudience(prisma, conversationId, {
    about: options.about,
    onError: options.onError,
    scanLabel: 'reaction-broadcast',
  });
  return conversationAudienceRooms(conversationId, audience);
}
