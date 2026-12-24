/**
 * Service de gestion des réactions emoji sur les messages
 *
 * Unified Participant model: all reactions use participantId
 */

import { isWithinMessageLifetime } from '@meeshy/shared/utils/message-lifetime';
import { PrismaClient, Reaction } from '@meeshy/shared/prisma/client';
import type {
  ReactionData,
  ReactionAggregation,
  ReactionBroadcastAggregation,
  ReactionSync,
  ReactionUpdateEvent
} from '@meeshy/shared/types';
import { sanitizeEmoji, isValidEmoji } from '@meeshy/shared/types/reaction';
import { reactionTargetKey } from '@meeshy/shared/utils/conversation-list-rank';
import {
  resolveParticipantAvatar,
  resolveParticipantDisplayName
} from '@meeshy/shared/utils/participant-helpers';
import { assertReactionAllowed } from '../utils/reaction-limit-guard.js';
import { PARTICIPATION_VIVANTE } from '../routes/conversations/utils/access-control.js';
import { isConversationClosed } from './messaging/conversationWriteAdmission.js';
import { assertValidObjectId } from '../utils/object-id.js';
import { notePairInteraction } from './relations/pairInteractionRecorder.js';
import { enhancedLogger } from '../utils/logger-enhanced.js';
import type { EngagementAxisKey } from '@meeshy/shared/types/engagement';
import { EngagementService, type EngagementActivityOptions } from './engagement/EngagementService.js';
import { recordConversationActivity } from './conversations/conversationActivity.js';
import { advanceOwnClock, forgetOwnReaction } from './conversations/ownClock';
import { BORN_MASKED_SELECT, isBornMasked } from '../socketio/maskedReaders';
import { conversationRefusesPlainSignal, E2eeSignalChannelRequiredError } from './e2ee/e2ee-signal-channel';

const logger = enhancedLogger.child({ module: 'ReactionService' });

/**
 * Le motif « le conteneur est terminé », sous forme de CONSTANTE et non de
 * littéral dispersé.
 *
 * `routes/reactions.ts` trie les erreurs de ce service par comparaison de
 * chaînes, et tout motif qu'il ne reconnaît pas retombe sur un **500**. Un refus
 * légitime annoncé comme une panne serveur ferait réessayer le client
 * indéfiniment — et un littéral recopié des deux côtés diverge au premier
 * reformulage. La constante rend la paire indissociable.
 */
export const CLOSED_CONVERSATION_REACTION_ERROR = 'Cannot react in a closed conversation';

export interface AddReactionOptions {
  messageId: string;
  participantId: string;
  emoji: string;
  /**
   * #19650 (D4) — une réaction envoyée PENDANT un appel se pose sur sa bulle
   * « Appel … en cours » (`metadata.kind === 'call-live'`), le seul message
   * système qui l'accepte, et seulement par ce chemin (`callReactionOnBubble.ts`).
   */
  allowCallBubble?: boolean;
}

const isLiveCallBubble = (metadata: unknown): boolean =>
  typeof metadata === 'object' && metadata !== null && (metadata as { kind?: unknown }).kind === 'call-live';

export interface RemoveReactionOptions {
  messageId: string;
  participantId: string;
  emoji: string;
}

export interface GetReactionsOptions {
  messageId: string;
  currentParticipantId?: string;
}

export interface AddReactionResult {
  reaction: ReactionData;
  /**
   * True when the participant already had exactly this emoji on this message,
   * so addReaction made no DB change. Callers MUST skip the REACTION_ADDED
   * broadcast and the author notification — nothing changed, and re-emitting
   * both spams every participant in the room and (once the anti-spam window
   * has elapsed) double-notifies the author for a single logical reaction.
   * Mirrors `removeReaction`'s `false` return, which every consumer already
   * respects to avoid a no-op REACTION_REMOVED broadcast.
   */
  unchanged: boolean;
}

/** Ce qu'une réaction posée demande à l'engagement, et rien de plus. */
export interface ReactionEngagementCredit {
  recordActivity(userId: string, axisKey: EngagementAxisKey, options?: EngagementActivityOptions): Promise<unknown>;
}

export class ReactionService {
  private validateMessageId(messageId: string): void {
    assertValidObjectId(messageId, 'message');
  }

  private readonly engagement: ReactionEngagementCredit | null;

  /**
   * `engagement` absent ⇒ le producteur partagé des compteurs ; `null` ⇒ aucun
   * crédit (un appelant qui ne veut pas d'effet d'engagement).
   */
  constructor(private readonly prisma: PrismaClient, engagement?: ReactionEngagementCredit | null) {
    this.engagement = engagement === undefined ? new EngagementService(prisma) : engagement;
  }

  async addReaction(options: AddReactionOptions): Promise<AddReactionResult | null> {
    const { messageId, participantId, emoji } = options;

    this.validateMessageId(messageId);

    const sanitized = sanitizeEmoji(emoji);
    if (!sanitized) {
      throw new Error('Invalid emoji format');
    }

    if (!participantId) {
      throw new Error('participantId must be provided');
    }

    const message = await this.prisma.message.findUnique({
      where: { id: messageId },
      include: {
        sender: { select: { userId: true } },
        ...BORN_MASKED_SELECT,
        conversation: {
          include: {
            // #19604 — la loi d'appartenance au POINT DE CONVERGENCE.
            //
            // Ce `where` alimente le SECOND verrou, dix lignes plus bas
            // (`participants.some(p => p.id === participantId)`), et ce service
            // est l'endroit où les transports de réaction se rejoignent. Il
            // épelait `isActive: true` NU, quand la loi du dépôt est
            // `PARTICIPATION_VIVANTE` — active ET `bannedAt` nul ou absent.
            //
            // **Pourquoi la loi la plus ÉTROITE ici.** Ce `where` dit qui a le
            // DROIT D'AGIR, pas qui doit être SERVI : son sens ne s'inverse
            // pas, à l'inverse d'une liste d'EXCLUSION, qui se construit sur le
            // sur-ensemble (#16690).
            //
            // **Ce que ça rend inoffensif.** #19525 a fermé CINQ portes en
            // amont, et son audit a prédit qu'« un sixième transport qui
            // résoudrait son participant à la main ne rougirait nulle part ».
            // Il est arrivé trois heures plus tard (`callReactionOnBubble.ts`,
            // #19650), le verrou d'appel ne posant que la question de la
            // session (#19676). La convergence est le seul endroit qui rende le
            // septième gratuit.
            //
            // **L'état refusé est produit par du code VIVANT**, et pas par
            // celui qu'on croit : bannir un membre ACTIF écrit `isActive: false`
            // (`conversationBanState.ts`, seul écrivain de la colonne), donc le
            // filtre nu refusait déjà ce cas. Le producteur est une COURSE entre
            // une rentrée et un bannissement — `REJOIN_PARTICIPANT_STATE`
            // rallume `isActive` sans effacer `bannedAt`, sur la foi que « les
            // trois portes refusent un banni en amont », ce qui ne tient pas
            // dans la fenêtre entre la décision `rejoin` et son écriture
            // (#19688, qui tarit la source).
            //
            // **Et le RETRAIT n'est pas touché par ce resserrement** :
            // `removeReaction` n'interroge AUCUNE ligne de participation (il
            // supprime par le triplet messageId/participantId/emoji), donc
            // l'arbitrage de #19603 — un banni peut-il reprendre une réaction
            // posée avant son bannissement ? — reste entier et se décide en
            // amont, aux portes de #19525. Le témoin de clôture
            // (`conversationClosedWriteVerbs.test.ts` § 3) ne voit pas cet axe.
            participants: { where: PARTICIPATION_VIVANTE }
          }
        }
      }
    });

    if (!message) {
      throw new Error('Message not found');
    }

    // A soft-deleted message (deletedAt set) still exists as a row, so !message
    // does not catch it — but it is no longer reactable. Every sibling write
    // path guards this identically (message edit/delete filter deletedAt: null);
    // reactions were the outlier. Without this, the reaction would persist and
    // the handler would broadcast REACTION_ADDED for a message clients have
    // already rendered as deleted.
    if (message.deletedAt) {
      throw new Error('Cannot react to a deleted message');
    }
    // #26334 — échu, il n'est plus servi : on ne réagit pas à ce que personne ne voit.
    if (!isWithinMessageLifetime(message, new Date())) throw new Error('Cannot react to a deleted message');

    if (message.messageType === 'system' && !(options.allowCallBubble && isLiveCallBubble(message.metadata))) {
      throw new Error('Cannot react to a system message');
    }

    // L'état TERMINAL du CONTENEUR — la garde qui manquait à une liste qui
    // couvrait déjà tout le reste.
    //
    // `packages/shared/prisma/schema.prisma` documente `Conversation.closedAt`
    // par « Conversation closed for all — **no one can write**, messages stay
    // readable ». Le cycle 31 a fait respecter cette phrase sur UN verbe,
    // *envoyer* (`conversationWriteAdmission`, câblé au point de convergence des
    // envois). Réagir est un verbe d'écriture comme un autre : il crée une
    // ligne, il diffuse `reaction:added`, il notifie l'auteur. Aucun des QUATRE
    // transports de réaction — socket `reaction:add`, `POST /conversations/:id/
    // messages/:mid/reactions`, `POST /reactions`, chemin agent — ne posait la
    // question, et tous la posent maintenant en un seul point puisque tous
    // convergent ici.
    //
    // **Ce que ça coûtait.** `GET /conversations` filtre `isActive: true` et les
    // clients retirent la conversation de leur cache sur `conversation:closed` :
    // la réaction partait donc vers une room que plus personne n'écoute, et sa
    // notification vers un fil introuvable dans la liste — exactement le
    // symptôme que le cycle 31 a corrigé pour l'envoi.
    //
    // **Coût de la garde : ZÉRO lecture.** L'`include` ci-dessus ramenait déjà
    // la conversation entière ; son état terminal était en main à chaque appel,
    // et personne ne le regardait. Les DEUX colonnes sont lues
    // (`isConversationClosed`) parce que `leave.ts` a posé pendant trente-sept
    // cycles `isActive: false` SEUL : ces lignes existent et rien ne les
    // rétro-remplit.
    //
    // Le RETRAIT reste ouvert, délibérément — voir `removeReaction`.
    if (isConversationClosed(message.conversation)) {
      throw new Error(CLOSED_CONVERSATION_REACTION_ERROR);
    }

    const isParticipant = message.conversation.participants.some(p => p.id === participantId);
    if (!isParticipant) {
      throw new Error('User is not a participant of this conversation');
    }

    // #13142 — dans une conversation chiffrée de bout en bout, la réaction part en
    // signal chiffré : la passerelle ne range jamais son emoji en clair. Les quatre
    // transports convergent ici, le refus aussi (409, code et phrase lisibles),
    // APRÈS le contrôle du membre : un étranger n'apprend pas le régime.
    if (conversationRefusesPlainSignal(message.conversation)) {
      throw new E2eeSignalChannelRequiredError();
    }

    const existingReaction = await this.prisma.reaction.findFirst({
      where: { messageId, participantId, emoji: sanitized }
    });
    if (existingReaction) {
      return { reaction: this.mapReactionToData(existingReaction), unchanged: true };
    }

    // Plafond des cinq réactions (2026-08-20) : la règle est déclarée UNE
    // SEULE FOIS dans `packages/shared/utils/reaction-limit.ts` — ici on ne
    // fait que compter et décider. Ce comptage n'a lieu QUE lorsqu'on sait
    // déjà (bloc ci-dessus) qu'il s'agit d'une création réelle : un `upsert`
    // qui ne ferait que confirmer un emoji déjà posé ne consomme aucune place,
    // donc ne doit jamais être bloqué par ce garde-fou, sous peine de rendre
    // impossible de reposer un emoji déjà présent une fois au plafond.
    const existingReactionCount = await this.prisma.reaction.count({
      where: { messageId, participantId }
    });
    // `assertReactionAllowed` jette `ConflictError` (jamais une `Error` nue) : les
    // routes REST qui exposent ce service (`routes/reactions.ts`,
    // `routes/conversations/messages-advanced.ts`) trient sur `instanceof
    // ConflictError` pour répondre 409 (refus légitime) plutôt que de laisser
    // leur catch générique retomber sur un 500.
    assertReactionAllowed(existingReactionCount);

    // Multi-réactions (2026-08-18) : la clé unique DB porte le TRIPLET
    // (messageId, participantId, emoji) — poser un second emoji EMPILE, il
    // ne remplace plus jamais. L'upsert reste atomique par triplet : deux
    // adds concurrents du MÊME emoji convergent sur le même document (le
    // perdant retombe en no-op), deux emojis différents créent chacun le
    // leur — c'est le modèle. Le toggle vit chez les clients : re-taper un
    // emoji déjà posé appelle removeReaction.
    const reaction = await this.prisma.reaction.upsert({
      where: { participant_reaction_unique: { messageId, participantId, emoji: sanitized } },
      update: {},
      create: { messageId, participantId, emoji: sanitized }
    });

    await this.updateMessageReactionSummary(messageId);
    const reactorUserId = message.conversation.participants.find((p) => p.id === participantId)?.userId ?? null;
    // #26042 — sur une ligne que l'autre ne voit pas, la réaction n'existe que chez son auteur.
    if (isBornMasked(message)) {
      await advanceOwnClock(this.prisma, { userId: reactorUserId, conversationId: message.conversationId, activityAt: reaction.createdAt, reactionAt: reaction.createdAt, reactionId: reaction.id });
      return { reaction: this.mapReactionToData(reaction), unchanged: false };
    }
    await this.recordLastReaction(message.conversationId, {
      id: reaction.id,
      createdAt: reaction.createdAt,
      targetKey: reactionTargetKey({
        targetSenderUserId: message.sender?.userId ?? null,
        targetSenderId: message.senderId ?? null,
      }),
    });
    // #9026 — une réaction posée est une ACTIVITÉ : la conversation remonte en
    // tête pour TOUS ses participants, au rechargement comme en direct (le
    // rang part avec `lastReaction`, `emitConversationActivityUpdate`).
    await recordConversationActivity({ prisma: this.prisma, conversationId: message.conversationId, at: reaction.createdAt });

    this.creditReactor(reactorUserId, message.conversationId);
    // Les cercles (#13932) : réagir au message de l'autre compte pour la paire.
    if (reactorUserId && message.sender?.userId) {
      notePairInteraction(this.prisma, { actorId: reactorUserId, otherId: message.sender.userId, nature: 'reaction', at: reaction.createdAt });
    }

    return { reaction: this.mapReactionToData(reaction), unchanged: false };
  }

  /**
   * L'axe « réaction » (#8906) — crédité au RÉACTEUR, une fois par réaction
   * réellement posée (jamais sur un `unchanged`, jamais au retrait), dans la
   * conversation du message : c'est elle qui plafonne le geste par jour, contre
   * le va-et-vient réagir / retirer / réagir. Ici plutôt qu'aux transports :
   * les quatre (socket, deux routes REST, agent) convergent sur `addReaction`.
   * Un participant ANONYME n'a pas de `User.id`, donc pas de compteur.
   * Hors du chemin de la réponse : un crédit en panne ne défait pas la réaction.
   */
  private creditReactor(reactorUserId: string | null, conversationId: string): void {
    const engagement = this.engagement;
    if (!engagement || !reactorUserId) return;
    void Promise.resolve()
      .then(() => engagement.recordActivity(reactorUserId, 'tool.reaction', { conversationId }))
      .catch((error: unknown) => {
        logger.warn('tool.reaction engagement credit failed', { conversationId, error });
      });
  }

  /**
   * La dernière réaction de la conversation (#7545) — la ligne de liste la lit
   * sans balayer les réactions. Son heure et la clé de l'auteur réagi voyagent
   * avec elle (#7592). Le RANG de la ligne ne les lit plus : il vit sur
   * `lastActivityAt` (#9026). L'écriture fait avancer `updatedAt`, donc la page
   * delta de chaque participant la ramène.
   * Best-effort : la réaction est déjà écrite, et une ligne de liste en retard
   * ne vaut pas de la faire échouer.
   */
  private async recordLastReaction(
    conversationId: string,
    reaction: { readonly id: string; readonly createdAt: Date; readonly targetKey: string | null },
  ): Promise<void> {
    try {
      await this.prisma.conversation.update({
        where: { id: conversationId },
        data: {
          lastReactionId: reaction.id,
          lastReactionAt: reaction.createdAt,
          lastReactionTargetKey: reaction.targetKey,
        },
      });
    } catch (error) {
      logger.warn('lastReactionId not recorded', { conversationId, error });
    }
  }

  /** Retirer LA dernière réaction l'efface ; en retirer une autre ne touche à rien. */
  private async forgetLastReaction(conversationId: string, reactionId: string): Promise<void> {
    try {
      await this.prisma.conversation.updateMany({
        where: { id: conversationId, lastReactionId: reactionId },
        data: { lastReactionId: null, lastReactionAt: null, lastReactionTargetKey: null },
      });
    } catch (error) {
      logger.warn('lastReactionId not cleared', { conversationId, error });
    }
  }

  /**
   * **Pas de garde de clôture ici, et c'est une DÉCISION.**
   *
   * `addReaction` refuse un fil terminé ; ce jumeau l'accepte. Un conteneur mort
   * n'admet plus de contenu NEUF, il continue d'admettre le RETRAIT de ce qu'il
   * porte déjà. La clôture étant IRRÉVERSIBLE — aucun écrivain du dépôt ne
   * rallume `Conversation.isActive` —, refuser la rétraction enfermerait
   * quelqu'un dans une réaction qu'il ne pourrait plus jamais reprendre.
   *
   * La règle vaut pour la famille entière : `admitMessageDelete` n'est pas gardé
   * non plus, pour la même raison. Le témoin qui gèle ce choix vit dans
   * `__tests__/unit/services/messaging/conversationClosedWriteVerbs.test.ts` § 3 —
   * s'il rougit, c'est qu'on a étendu la garde au retrait, ce qui demande un
   * arbitrage produit et non un correctif.
   */
  async removeReaction(options: RemoveReactionOptions): Promise<boolean> {
    const { messageId, participantId, emoji } = options;

    this.validateMessageId(messageId);

    const sanitized = sanitizeEmoji(emoji);
    if (!sanitized) {
      throw new Error('Invalid emoji format');
    }

    const target = await this.prisma.reaction.findFirst({
      where: { messageId, participantId, emoji: sanitized },
      select: { id: true, participant: { select: { userId: true } }, message: { select: { conversationId: true, ...BORN_MASKED_SELECT } } }
    });

    const result = await this.prisma.reaction.deleteMany({
      where: {
        messageId,
        participantId,
        emoji: sanitized
      }
    });

    if (result.count > 0) {
      await this.updateMessageReactionSummary(messageId);
      const conversationId = target?.message?.conversationId;
      if (target && conversationId) {
        await (isBornMasked(target.message)
          ? forgetOwnReaction(this.prisma, { userId: target.participant?.userId, conversationId, reactionId: target.id })
          : this.forgetLastReaction(conversationId, target.id));
      }
    }

    return result.count > 0;
  }

  async getMessageReactions(options: GetReactionsOptions): Promise<ReactionSync> {
    const { messageId, currentParticipantId } = options;

    this.validateMessageId(messageId);

    const reactions = await this.prisma.reaction.findMany({
      where: { messageId },
      orderBy: { createdAt: 'asc' }
    });

    const aggregationMap = new Map<string, ReactionAggregation>();

    reactions.forEach(reaction => {
      const existing = aggregationMap.get(reaction.emoji);

      if (existing) {
        const participantIds = [...existing.participantIds];
        participantIds.push(reaction.participantId);

        let hasCurrentUser = existing.hasCurrentUser;
        if (currentParticipantId && reaction.participantId === currentParticipantId) {
          hasCurrentUser = true;
        }

        aggregationMap.set(reaction.emoji, {
          emoji: reaction.emoji,
          count: existing.count + 1,
          participantIds,
          hasCurrentUser
        });
      } else {
        const hasCurrentUser = !!(currentParticipantId && reaction.participantId === currentParticipantId);

        aggregationMap.set(reaction.emoji, {
          emoji: reaction.emoji,
          count: 1,
          participantIds: [reaction.participantId],
          hasCurrentUser
        });
      }
    });

    const aggregations = Array.from(aggregationMap.values());

    const allParticipantIds = new Set<string>();
    aggregations.forEach(a => a.participantIds.forEach((pid: string) => allParticipantIds.add(pid)));

    const participants = allParticipantIds.size > 0
      ? await this.prisma.participant.findMany({
          where: { id: { in: Array.from(allParticipantIds) } },
          select: {
            id: true,
            displayName: true,
            avatar: true,
            userId: true,
            user: { select: { displayName: true, avatar: true } }
          }
        })
      : [];

    const participantMap = new Map(participants.map(p => [p.id, p]));

    const enrichedReactions = aggregations.map(agg => ({
      ...agg,
      users: agg.participantIds.map((pid: string) => {
        const participant = participantMap.get(pid);
        const reaction = reactions.find(r => r.emoji === agg.emoji && r.participantId === pid);
        return {
          participantId: pid,
          // #19996 — le `User.id`, SERVI. Le `select` ci-dessus le charge depuis
          // toujours ; cette projection ne le posait pas, et le schéma de la
          // route ne déclarait QUE `userId` : le sérialiseur supprimait donc le
          // `participantId` servi sans fabriquer le `userId` déclaré, et aucune
          // identité ne partait. iOS et Android déclarant `userId` non
          // optionnel, la réponse entière échouait à se décoder chez eux.
          //
          // `?? null` et jamais `?? pid` : `Participant.userId` est nul pour un
          // invité de lien, et un champ nommé `userId` déclare un `User.id`
          // (§ « authContext.userId n'est PAS toujours un User.id » du
          // `CLAUDE.md` de la passerelle). L'invité est identifié par son
          // `participantId`, qui sort toujours.
          userId: participant?.userId ?? null,
          username: resolveParticipantDisplayName(participant) ?? 'Anonymous',
          avatar: resolveParticipantAvatar(participant),
          createdAt: reaction?.createdAt?.toISOString() ?? new Date().toISOString()
        };
      })
    }));

    const userReactions = reactions
      .filter(r => currentParticipantId && r.participantId === currentParticipantId)
      .map(r => r.emoji);

    return {
      messageId,
      reactions: enrichedReactions,
      totalCount: reactions.length,
      userReactions: Array.from(new Set(userReactions))
    };
  }

  /**
   * L'état ABSOLU d'un emoji sur un message : ce qui est vrai pour tout le monde.
   *
   * C'est la seule forme qu'une DIFFUSION peut porter — elle n'a pas de lecteur,
   * donc pas de « moi » à résoudre. La résolution par-lecteur est un étage
   * au-dessus (`getEmojiAggregation`), et elle n'est appelable que là où l'on
   * sait à qui l'on répond.
   */
  async getBroadcastAggregation(
    messageId: string,
    emoji: string
  ): Promise<ReactionBroadcastAggregation> {
    this.validateMessageId(messageId);

    const sanitized = sanitizeEmoji(emoji);
    if (!sanitized) {
      throw new Error('Invalid emoji format');
    }

    const reactions = await this.prisma.reaction.findMany({
      where: {
        messageId,
        emoji: sanitized
      }
    });

    return {
      emoji: sanitized,
      count: reactions.length,
      participantIds: reactions.map(r => r.participantId)
    };
  }

  /**
   * L'agrégation absolue, RÉSOLUE pour un lecteur nommé.
   *
   * Chemin REST uniquement : `currentParticipantId` y est le lecteur de la
   * requête, ce qui donne à `hasCurrentUser` un sens. Ne pas rappeler cette
   * méthode pour construire une charge diffusée — l'id qu'on aurait à lui passer
   * serait celui de l'ACTEUR, et sa réponse partirait à toute la room.
   */
  async getEmojiAggregation(
    messageId: string,
    emoji: string,
    currentParticipantId?: string
  ): Promise<ReactionAggregation> {
    const aggregation = await this.getBroadcastAggregation(messageId, emoji);

    return {
      ...aggregation,
      hasCurrentUser: aggregation.participantIds.some(
        participantId => !!currentParticipantId && participantId === currentParticipantId
      )
    };
  }

  async getParticipantReactions(participantId: string): Promise<ReactionData[]> {
    const reactions = await this.prisma.reaction.findMany({
      where: { participantId },
      orderBy: { createdAt: 'desc' },
      take: 100
    });

    return reactions.map(r => this.mapReactionToData(r));
  }

  // A user has a distinct Participant.id per conversation, and reactions are
  // keyed by Participant.id — never by User.id (they are ObjectIds from
  // different collections and never collide). Resolving the user's reactions
  // therefore requires expanding userId → their participant ids first, then
  // filtering reactions across all of them. Passing a User.id straight into
  // `getParticipantReactions` (the previous route behaviour) matched zero rows.
  async getUserReactions(userId: string): Promise<ReactionData[]> {
    const participants = await this.prisma.participant.findMany({
      where: { userId },
      select: { id: true }
    });

    const participantIds = participants.map(p => p.id);
    if (participantIds.length === 0) {
      return [];
    }

    const reactions = await this.prisma.reaction.findMany({
      where: { participantId: { in: participantIds } },
      orderBy: { createdAt: 'desc' },
      take: 100
    });

    return reactions.map(r => this.mapReactionToData(r));
  }

  async hasParticipantReacted(
    messageId: string,
    emoji: string,
    participantId: string
  ): Promise<boolean> {
    const sanitized = sanitizeEmoji(emoji);
    if (!sanitized) return false;

    const reaction = await this.prisma.reaction.findFirst({
      where: {
        messageId,
        emoji: sanitized,
        participantId
      }
    });

    return reaction !== null;
  }

  async deleteMessageReactions(messageId: string): Promise<number> {
    const result = await this.prisma.reaction.deleteMany({
      where: { messageId }
    });

    if (result.count > 0) {
      await this.prisma.message.update({
        where: { id: messageId },
        data: {
          reactionSummary: {},
          reactionCount: 0
        }
      });
    }

    return result.count;
  }

  async createUpdateEvent(
    messageId: string,
    emoji: string,
    action: 'add' | 'remove',
    participantId: string,
    conversationId: string,
    userId: string
  ): Promise<ReactionUpdateEvent> {
    // `getBroadcastAggregation`, PAS `getEmojiAggregation(…, participantId)` :
    // cet événement part vers toute la room. Résoudre « moi » ici ne pouvait le
    // résoudre que pour l'ACTEUR, et le résultat était de surcroît sans
    // information — l'agrégat étant relu APRÈS la mutation, il valait `true`
    // sur tout `add` et `false` sur tout `remove`, soit `action` réécrit une
    // couche plus bas. Chaque destinataire dérive le sien de `userId`.
    const aggregation = await this.getBroadcastAggregation(messageId, emoji);

    return {
      messageId,
      conversationId,
      participantId,
      userId,
      emoji,
      action,
      aggregation,
      timestamp: new Date()
    };
  }

  private async updateMessageReactionSummary(messageId: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const message = await tx.message.findUnique({
        where: { id: messageId },
        select: { id: true }
      });

      if (!message) return;

      // Ventilation par emoji ET total recalculés depuis la table `Reaction`
      // (source de vérité), au lieu d'appliquer un delta add/remove sur une carte
      // dénormalisée. La lecture du "previousReaction" dans addReaction se fait hors
      // transaction, donc deux addReaction concurrents pour le même participant avec
      // des emojis différents peuvent tous deux la croire absente et incrémenter
      // chacun leur propre delta — laissant un emoji fantôme dans reactionSummary
      // sans ligne `Reaction` derrière. Recalculer depuis groupBy est auto-réparant,
      // quel que soit l'état après la course.
      const grouped = await tx.reaction.groupBy({
        by: ['emoji'],
        where: { messageId },
        _count: { emoji: true }
      });

      const reactionSummary = grouped.reduce<Record<string, number>>((summary, group) => {
        summary[group.emoji] = group._count.emoji;
        return summary;
      }, {});
      const total = grouped.reduce((sum, group) => sum + group._count.emoji, 0);

      await tx.message.update({
        where: { id: messageId },
        data: { reactionSummary, reactionCount: total }
      });
    });
  }

  private mapReactionToData(reaction: Reaction): ReactionData {
    return {
      id: reaction.id,
      messageId: reaction.messageId,
      participantId: reaction.participantId,
      emoji: reaction.emoji,
      createdAt: reaction.createdAt,
      updatedAt: reaction.updatedAt
    };
  }

  validateAddReactionOptions(options: AddReactionOptions): void {
    if (!options.messageId) {
      throw new Error('messageId is required');
    }

    if (!options.participantId) {
      throw new Error('participantId must be provided');
    }

    if (!options.emoji) {
      throw new Error('emoji is required');
    }

    if (!isValidEmoji(options.emoji)) {
      throw new Error('Invalid emoji format');
    }
  }

  validateRemoveReactionOptions(options: RemoveReactionOptions): void {
    if (!options.messageId) {
      throw new Error('messageId is required');
    }

    if (!options.participantId) {
      throw new Error('participantId must be provided');
    }

    if (!options.emoji) {
      throw new Error('emoji is required');
    }

    if (!isValidEmoji(options.emoji)) {
      throw new Error('Invalid emoji format');
    }
  }
}

export const createReactionService = (prisma: PrismaClient) => {
  return new ReactionService(prisma);
};
