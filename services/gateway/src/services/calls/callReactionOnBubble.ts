import { messageLifetimeOpen } from '@meeshy/shared/utils/message-lifetime';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { callSummaryClientMessageId } from '@meeshy/shared/utils/call-summary';
import type { ReactionService } from '../ReactionService';
import { broadcastReactionMutation, type ReactionMutationManager } from '../../socketio/broadcastReactionMutation';
import { reactionUpdateEventBestEffort } from '../../socketio/reactionUpdateEventBestEffort.js';
import type { ActivityPrisma } from '../../socketio/emitConversationActivityUpdate';
import { isEndToEndMode } from '../conversations/encryptionRegime';
import { PARTICIPATION_VIVANTE } from '../../routes/conversations/utils/access-control';
import { participantKeyWhere } from '../../socketio/departed-member-participant-where';
import { logger } from '../../utils/logger';

/**
 * LA RÉACTION D'APPEL SUR LA BULLE DE L'APPEL (#19650, décision par défaut D4).
 *
 * Chaque emoji envoyé pendant l'appel (`call:reaction`) devient, en plus de son
 * relais à la room de l'appel, la réaction de son auteur sur la bulle
 * « Appel … en cours » de la conversation de l'appel : visible dans le fil,
 * persistante, sans pourriel. Ajout seul et idempotent (un emoji déjà posé par
 * l'auteur ne réécrit rien), plafonné comme toute réaction, diffusé par
 * `reaction:added` à la conversation, sans notification. Ignorée dans une
 * conversation chiffrée de bout en bout : la passerelle n'y range aucun emoji
 * en clair (#13142).
 */

export type CallReactionOnBubbleDeps = {
  readonly prisma: ActivityPrisma & Pick<PrismaClient, 'callSession' | 'message' | 'participant'>;
  readonly reactions: Pick<ReactionService, 'addReaction' | 'createUpdateEvent'>;
  /**
   * #20982 — LE TRANSPORT des trois audiences d'une réaction, et il est REQUIS.
   *
   * Ce champ remplace l'`io` nu que ce module portait, et le remplacement est le
   * lot : `io` ne pouvait servir qu'UNE audience sur trois, et c'est exactement
   * celle que ce site servait. Le manager satisfait ce port structurellement
   * (`getIO` + `enqueueOfflineReactionMutation`), comme pour les quatre routes
   * REST et le chemin d'agent — aucun site n'a à importer sa classe.
   *
   * Le CHAMP est requis — le compilateur nomme un site qui l'oublierait — et la
   * VALEUR peut manquer : 44 suites montent `CallEventsHandler` sans manager, et
   * le rendre requis jusqu'en bas coûte 260 erreurs TS2554 que le cliquet des
   * tests jamais chargés refuse (la mesure est écrite sur `setupCallEvents`).
   * Absent, `broadcastReactionMutation` rend la main sans rien diffuser : la
   * réaction est écrite, aucune audience n'est servie — jamais une audience
   * sur trois, qui est précisément l'état que ce lot corrige.
   */
  readonly reactionMutations: ReactionMutationManager | null | undefined;
};

/** `true` quand une réaction neuve a été posée et diffusée. */
export async function reflectCallReactionOnBubble(
  deps: CallReactionOnBubbleDeps,
  input: { readonly callId: string; readonly userId: string; readonly emoji: string }
): Promise<boolean> {
  const call = await deps.prisma.callSession.findUnique({
    where: { id: input.callId },
    select: { conversationId: true, conversation: { select: { encryptionMode: true } } },
  });
  if (!call || isEndToEndMode(call.conversation?.encryptionMode)) return false;
  const { conversationId } = call;

  const bubble = await deps.prisma.message.findFirst({
    where: { conversationId, clientMessageId: callSummaryClientMessageId(input.callId), deletedAt: null, AND: [messageLifetimeOpen()] },
    select: { id: true },
  });
  if (!bubble) return false;
  // #19676 — LE SIXIÈME TRANSPORT des réactions de message, et ce `where`
  // répondait FAUX à deux questions distinctes.
  //
  // **L'APPARTENANCE.** Le seul verrou en amont,
  // `resolveActiveCallParticipant`, ne pose que la question de la participation
  // à la SESSION D'APPEL (`!p.leftAt`) : jamais celle de l'appartenance à la
  // CONVERSATION. La loi est `PARTICIPATION_VIVANTE`, comme aux cinq portes de
  // #19525 et au point de convergence (#19604).
  //
  // L'état qu'elle refuse — `isActive: true, bannedAt ≠ null` — est produit par
  // du code VIVANT, et pas par celui qu'on croit : bannir un membre ACTIF écrit
  // `isActive: false` (`conversationBanState.ts`, seul écrivain de la colonne),
  // donc le filtre nu refusait déjà ce cas. Le producteur est une COURSE entre
  // une rentrée et un bannissement — `REJOIN_PARTICIPANT_STATE` rallume
  // `isActive` sans effacer `bannedAt`, délibérément, sur la foi que « les trois
  // portes refusent un banni en amont », ce qui ne tient pas dans la fenêtre
  // entre la décision `rejoin` et son écriture (#19688, qui tarit la source).
  //
  // **L'IDENTITÉ**, et c'est l'autre moitié : `input.userId` vient de
  // `resolveActiveCallParticipant`, dont le doc-comment dit que ce champ
  // retombe sur le `Participant.id` pour un INVITÉ DE LIEN (pas de ligne
  // `User` à viser). `where: { userId: <Participant.id> }` n'apparie donc rien,
  // et le symptôme est un `return false` SILENCIEUX : l'emoji d'un invité de
  // lien partait en direct à la room de l'appel et n'atterrissait jamais sur la
  // bulle du fil, quand celui de tout inscrit y atterrissait. La colonne se
  // choisit par `participantKeyWhere` (#10473), que ce module emploie déjà
  // vingt lignes plus haut (`socketio/call-participants.ts`).
  //
  // Les deux prédicats se composent par `AND` et JAMAIS par double spread :
  // chacun rend une clé `OR`, et le second écraserait le premier en silence
  // (`utils/prisma-unset.ts` le dit de `unsetOrNull`).
  const author = await deps.prisma.participant.findFirst({
    where: { conversationId, AND: [participantKeyWhere(input.userId), PARTICIPATION_VIVANTE] },
    select: { id: true },
  });
  if (!author) return false;

  const added = await deps.reactions
    .addReaction({ messageId: bubble.id, participantId: author.id, emoji: input.emoji, allowCallBubble: true })
    .catch((error: unknown) => {
      logger.debug('call-reaction: not placed on the call bubble', { callId: input.callId, error });
      return null;
    });
  if (!added || added.unchanged) return false;

  // #21086 — la loi PARTAGÉE : une agrégation illisible OMET son champ au lieu
  // d'emporter les trois audiences nommées juste en dessous. Ce site vit dans
  // un `try` d'appel : sans elle, la panne de lecture faisait perdre l'emoji
  // POUR TOUJOURS à qui était hors ligne, exactement ce que #20982 venait de
  // réparer un cran plus bas.
  const event = await reactionUpdateEventBestEffort({
    reactions: deps.reactions,
    messageId: bubble.id,
    emoji: input.emoji,
    action: 'add',
    participantId: author.id,
    conversationId,
    userId: input.userId,
    onError: (error) => logger.debug('call-reaction: aggregation read failed — serving the event without it', { callId: input.callId, error }),
  });
  // #20982 — LES TROIS AUDIENCES, par la source unique des transports.
  //
  // Ce site n'en servait qu'une : l'émission à la room. Il n'appelait ni la file
  // hors ligne ni la remontée de liste, et ses dépendances ne portaient même pas
  // de file. Conséquences, toutes deux mesurées : l'emoji posé pendant l'appel
  // était perdu POUR TOUJOURS pour qui était hors ligne à cet instant — rien ne
  // le rejouait à la reconnexion, parce qu'une entrée ABSENTE n'est pas un
  // report — et la conversation ne remontait dans aucune liste alors que son
  // rang en base venait de bouger (`ReactionService.addReaction` écrit
  // `lastReactionId`, `lastReactionAt` et `lastActivityAt`).
  //
  // Rien ne pouvait le voir : `unqueued-family-verdict-sweep` raisonne par
  // FAMILLE d'événement, et `reaction:added` EST une famille enfilée. Un
  // balayage par famille ne voit pas un SITE qui déserte sa famille — la
  // propriété gardée (« cette famille est enfilée ») est vraie et n'implique pas
  // celle qu'on croit lire (« chaque producteur de cette famille enfile »).
  // L'inventaire par SITE qui l'attrape est posé par ce lot
  // (`socketio/__tests__/reaction-emission-sites-ratchet-20982.test.ts`, qui
  // gèle QUI nomme ces deux constantes) ; sa généralisation aux autres
  // familles enfilées est #21012.
  await broadcastReactionMutation({
    manager: deps.reactionMutations,
    conversationId,
    actorParticipantId: author.id,
    eventType: 'reaction-added',
    messageId: bubble.id,
    emoji: input.emoji,
    payload: event,
    prisma: deps.prisma,
    updatedByUserId: input.userId,
    onError: (error) => logger.debug('call-reaction: bubble broadcast failed', { callId: input.callId, error }),
  });
  return true;
}
