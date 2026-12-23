import { PARTICIPATION_VIVANTE } from '../routes/conversations/utils/access-control';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { resolveUserLanguagesOrdered } from '@meeshy/shared/utils/conversation-helpers';
import type { ConversationActiveCall } from '@meeshy/shared/types/conversation-preview';
import { listRankFromColumns } from '@meeshy/shared/utils/conversation-list-rank';
import { participantUserRoomTargets } from './emitToConversationParticipants';
import { emitConversationUpdatedPerReader } from './conversationUpdatedPerReader';
import { PREVIEW_PARTICIPANT_SELECT } from './emitConversationPreviewUpdate';
import { loadHistoryFloorsForOrFail } from '../services/historyFloor';
import { withoutDeadShareLinks } from '../services/attachments/fileReaderAdmission';
import { maskVerdictOf, scanMessageMasking } from '../services/personalMessageMasking';
import {
  LAST_REACTION_SELECT,
  resolveConversationLastReaction,
  type LastReactionRow,
} from '../routes/conversations/utils/last-reaction';
import { ACTIVE_CALL_SELECT, resolveActiveCall, type ActiveCallRow } from '../routes/conversations/utils/list-activity';
import type { ServerEmitIO } from './serverEmit';
import { loadMaskedReaders } from './maskedReaders';
import { loadClocksOfReaders, withOwnClock, type OwnClock } from '../services/conversations/ownClock';

// #20986 — `userMessageDeletion` et `userConversationPreferences` ont rejoint
// cette projection avec la garde du masquage personnel, et l'élargir est
// DÉLIBÉRÉ : c'est le compilateur qui fait la preuve qu'un appelant peut la
// servir. Un `Pick` plus étroit laissait la garde indisponible en aval sans
// qu'un seul témoin ne rougisse — la même mesure que celle écrite sur
// `OfflineParticipantQueueDeps.prisma`.
export type ActivityPrisma = Pick<
  PrismaClient,
  'conversation' | 'message' | 'reaction' | 'callSession' | 'participant' | 'conversationShareLink' | 'userMessageDeletion' | 'userConversationPreferences' | 'ownConversationClock'
>;

export interface ConversationActivityUpdate {
  readonly conversationId: string;
  /** `User.id` de qui a déclenché la mise à jour (réagi, appelé). */
  readonly updatedByUserId: string;
  /**
   * Rediffuser la dernière réaction, relue depuis `Conversation.lastReactionId`.
   * Porte aussi le rang (`listRankAt`) à chaque participant (#9026).
   */
  readonly reaction?: boolean;
  /** Rediffuser l'appel en cours, relu depuis `Conversation.activeCallId`. */
  readonly call?: boolean;
  /**
   * Rediffuser le rang de la ligne (`listRankAt`), relu depuis
   * `Conversation.lastMessageAt` / `lastActivityAt`, à chaque participant —
   * une activité hors message vient d'être enregistrée (#9026 : appel, épingle).
   */
  readonly rank?: boolean;
  /**
   * Le message que l'activité touche (#26042) : qui l'a masqué ne reçoit rien, ni extrait ni rang. Illisible ⇒ rien ne
   * part vers un compte. Absent = l'activité ne vise aucun message (un appel).
   */
  readonly about?: string;
  readonly onError?: (error: unknown) => void;
}

/**
 * Ce qui s'est passé DEPUIS le dernier message (#7545), poussé sur la liste de
 * conversations : `conversation:updated` porteur de `lastReaction` et/ou
 * `activeCall`, et de RIEN du groupe d'aperçu — ni `lastMessageId` ni
 * `lastMessageAt`.
 *
 * **La remontée d'une conversation par une activité est une règle SERVEUR**
 * (#9026, directive porteur du 2026-10-01, qui remplace la règle PAR LECTEUR de
 * #7592) : rang = max(`lastMessageAt`, `lastActivityAt`), le MÊME pour tous,
 * écrit une fois (`utils/conversation-list-rank.ts`). `GET /conversations` trie
 * dessus et le sert ; ici, CHAQUE participant reçoit `listRankAt` quand
 * l'événement parle d'une réaction (`reaction`) ou d'une activité (`rank`) —
 * sa ligne remonte en tête. Une mise à jour d'appel seule (`call`) ne porte
 * aucun rang : l'activité de l'appel arrive avec son message (début, fin).
 *
 * **Relu, jamais reçu** : l'état vient de la base (`lastReactionId`,
 * `activeCallId`) et non de l'appelant. Un retrait de réaction, un ajout
 * concurrent ou un appel qui se termine entre deux lectures convergent sur la
 * même dernière valeur, quel que soit l'ordre d'arrivée des appels.
 *
 * Par destinataire : l'extrait de la réaction est résolu par le Prisme de CHAQUE
 * lecteur et borné par SON plancher d'historique — un lecteur dont le plancher
 * est illisible ne reçoit pas la réaction (fail-closed), il reçoit l'appel.
 *
 * Best-effort : ne lève jamais, la mutation est déjà écrite.
 */
export async function emitConversationActivityUpdate(
  prisma: ActivityPrisma,
  io: ServerEmitIO | null | undefined,
  update: ConversationActivityUpdate,
): Promise<void> {
  const { conversationId, updatedByUserId, onError } = update;
  const sendsRank = update.reaction === true || update.rank === true;
  if (!io || (!sendsRank && !update.call)) return;
  try {
    const conversation = await prisma.conversation.findUnique({
      where: { id: conversationId },
      select: { lastReactionId: true, lastReactionAt: true, activeCallId: true, lastMessageAt: true, lastActivityAt: true },
    });
    if (!conversation) return;

    const [reactionRow, callRow, participants] = await Promise.all([
      update.reaction && conversation.lastReactionId
        ? prisma.reaction.findUnique({ where: { id: conversation.lastReactionId }, select: LAST_REACTION_SELECT })
        : null,
      update.call && conversation.activeCallId
        ? prisma.callSession.findUnique({ where: { id: conversation.activeCallId }, select: ACTIVE_CALL_SELECT })
        : null,
      prisma.participant.findMany({ where: { conversationId, ...PARTICIPATION_VIVANTE }, select: PREVIEW_PARTICIPANT_SELECT }),
    ]);
    // Un plancher d'historique illisible retient l'extrait de la réaction, jamais la remontée de la ligne. Le rang est
    // celui de tous, sauf chez qui a une horloge à lui (`ownClock.ts`).
    const userIds = participants.flatMap((p) => (p.userId ? [p.userId] : []));
    const [clocks, maskedAbout] = await Promise.all([
      sendsRank ? loadClocksOfReaders(prisma, conversationId, userIds) : new Map<string, OwnClock>(),
      update.about === undefined ? new Set<string>() : loadMaskedReaders(prisma, update.about).catch((error: unknown) => { onError?.(error); return null; }),
    ]);
    const seenBy = (userId: string | null) => withOwnClock(conversation, userId === null ? undefined : clocks.get(userId));

    // #20980 — la porte des liens de partage, AVANT le plancher, et l'ordre
    // porte le même sens que chez le jumeau (`emitConversationPreviewUpdate`) :
    // l'admission dit s'il reste une PORTE, le plancher quelle FENÊTRE il y a
    // derrière elle.
    //
    // Cette charge porte le TEXTE d'un message vers une room PERSONNELLE —
    // `lastReaction.excerpt` est `truncateMessagePreview(message.content)`, avec
    // sa langue d'origine et ses traductions — et cette lecture n'interrogeait
    // que `PARTICIPATION_VIVANTE`. Le jumeau porte la loi depuis #20897 ; ce
    // site ne la citait pas une seule fois, et on ne le trouvait pas en
    // cherchant « qui sert un APERÇU de message ? » : il sert un extrait de
    // RÉACTION, même charge, même room, autre mot (leçon 261).
    //
    // La porte retire le lecteur de TOUTE l'émission, pas seulement de son
    // extrait — comme chez le jumeau, qui abandonne quand son audience admise
    // est vide. Un lecteur dont le lien est mort n'est pas un lecteur de cette
    // conversation : son rang de liste et l'appel en cours sont de l'activité du
    // fil au même titre que l'extrait.
    //
    // Coût nul quand personne n'est entré par lien — la loi partagée ne lit
    // alors aucun lien (témoin dédié) — et la projection est DÉJÀ la bonne :
    // `PREVIEW_PARTICIPANT_SELECT` porte `shareLinkId`, `joinedAt` et
    // `anonymousSession.shareLinkId` par `HISTORY_FLOOR_PARTICIPANT_SELECT`,
    // donc une révocation en attente se compare ici à une date LUE et non à
    // l'aveu qu'on ne l'a pas lue.
    const admitted = await withoutDeadShareLinks(prisma, participants, new Date());
    if (admitted.length === 0) return;

    const { floors, unreadable } = update.reaction
      ? await loadHistoryFloorsForOrFail(prisma, admitted)
      : { floors: [], unreadable: new Set<number>() };
    const readerIndex = new Map(admitted.map((p, index) => [p.id, index]));

    // #20986 — le MASQUAGE PERSONNEL du message réagi, deuxième loi par lecteur
    // de cette émission et la seule qui manquait aux DEUX consommateurs de
    // `resolveConversationLastReaction`.
    //
    // Après le plancher, parce qu'elle n'a de sens que pour les lecteurs encore
    // admis — et sur le message RÉAGI, jamais sur le dernier du fil : l'extrait
    // porte celui que la réaction désigne, qui peut être n'importe lequel.
    //
    // Coût nul hors réaction (aucune lecture), et deux lectures indexées qui ne
    // rendent rien quand personne n'a rien masqué, soit l'écrasante majorité
    // des diffusions.
    const reacted = reactionRow as LastReactionRow | null;
    const masking = update.reaction && reacted
      ? await scanMessageMasking(prisma, {
          conversationId,
          message: reacted.message,
          userIds: admitted.flatMap((p) => (p.userId ? [p.userId] : [])),
        })
      : { hiddenFor: new Set<string>(), deletedFor: new Set<string>(), complete: true };
    const ownReactionIds = [...clocks.keys()].flatMap((userId) => {
      const { lastReactionId } = seenBy(userId);
      return update.reaction && lastReactionId && lastReactionId !== conversation.lastReactionId ? [lastReactionId] : [];
    });
    const ownReactions = new Map(await Promise.all(ownReactionIds.map(async (id) =>
      [id, await prisma.reaction.findUnique({ where: { id }, select: LAST_REACTION_SELECT }) as LastReactionRow | null] as const)));
    const activeCall: ConversationActiveCall | null = resolveActiveCall(callRow as ActiveCallRow | null);
    const updatedAt = new Date().toISOString();

    // #18380 — un lecteur qui LÈVE ne coûte que ce lecteur. Le `continue`
    // devient un `null` rendu : il a toujours voulu dire « rien à envoyer à
    // celui-ci ».
    emitConversationUpdatedPerReader(
      io,
      participantUserRoomTargets(admitted),
      (participant) => {
        // #26042 — une activité sur un message qu'il a masqué ne touche pas sa ligne : ni extrait, ni rang. Un masque
        // illisible se tait aussi : le rang seul dirait qu'il s'est passé quelque chose.
        if (participant.userId !== null && (maskedAbout === null || !masking.complete || maskedAbout.has(participant.userId) || masking.deletedFor.has(participant.userId))) return null;
        const row = seenBy(participant.userId);
        const listRankAt = sendsRank ? listRankFromColumns(row)?.toISOString() ?? null : undefined;
        const ownReaction = row.lastReactionId !== conversation.lastReactionId;
        const index = readerIndex.get(participant.id) ?? -1;
        const mayReadReaction = update.reaction === true && !unreadable.has(index);
        if (!mayReadReaction && !update.call && listRankAt === undefined) return null;
        const prefs = participant.user;
        const lastReaction = mayReadReaction
          ? resolveConversationLastReaction(ownReaction ? ownReactions.get(row.lastReactionId ?? '') ?? null : reacted, {
              viewerLanguages: prefs
                ? resolveUserLanguagesOrdered(prefs, { deviceLocale: prefs.deviceLocale ?? undefined })
                : [],
              historyFloor: floors[index] ?? null,
              // Un lecteur sans compte n'a aucune ligne dans les deux tables de
              // masquage : il ne masque rien, et c'est `visible`, jamais
              // `unknown` — la sonde le dit, ce site ne le devine pas.
              personalMask: ownReaction ? 'visible' : maskVerdictOf(masking, participant.userId !== null && masking.hiddenFor.has(participant.userId)),
            })
          : undefined;
        return {
          conversationId,
          updatedBy: { id: updatedByUserId },
          updatedAt,
          ...(lastReaction !== undefined ? { lastReaction } : {}),
          ...(listRankAt !== undefined ? { listRankAt } : {}),
          ...(update.call ? { activeCall } : {}),
        };
      },
      (error) => onError?.(error),
    );
  } catch (error) {
    onError?.(error);
  }
}
