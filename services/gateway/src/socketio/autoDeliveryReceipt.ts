/**
 * La remise automatique aux destinataires EN LIGNE, et son accusé.
 *
 * Extrait de `handlers/MessageHandler.ts` par #21006 — non par goût du
 * découpage, mais parce que le cliquet de taille l'a imposé : ce fichier est
 * hors budget depuis longtemps, et la règle 3 interdit qu'il GROSSISSE (« on
 * extrait d'abord, on ajoute ensuite », directive 2026-09-02). Le lot y
 * ajoutait une décision à écrire ; il en sort une responsabilité.
 *
 * ## Ce que cette unité fait, et dans quel ordre
 *
 * 1. elle lit l'audience VIVANTE de la conversation (`PARTICIPATION_VIVANTE`) ;
 * 2. elle retient les destinataires EN LIGNE, hors expéditeur ;
 * 3. elle GRAVE la remise pour chacun — sans condition, la préférence ne
 *    gouvernant que la diffusion ;
 * 4. elle choisit un acteur qui partage ses accusés ;
 * 5. elle délègue la DIFFUSION à `broadcastReadStatus`, en lui déclarant le
 *    message livré.
 *
 * L'ordre 3-avant-4 est la règle du dépôt, et elle est écrite sur place : la
 * préférence décide de la DIFFUSION, jamais de l'ENREGISTREMENT.
 *
 * ## Les deux helpers d'identité sont ici, et nulle part ailleurs
 *
 * `isSender` et `presenceKey` ne servaient qu'à cette unité (mesuré : quatre
 * sites, tous dans cette fonction). Ils déménagent avec elle plutôt que de
 * rester deux méthodes privées d'un handler qui ne les appelle plus — un helper
 * sans appelant dans son fichier est une invitation à le réécrire ailleurs.
 */

import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { sharesTrace } from '@meeshy/shared/utils/trace-visibility';
import { PARTICIPATION_VIVANTE } from '../routes/conversations/utils/access-control';
import type { SocketUser } from './utils/socket-helpers';
import type { MeeshyIOServer } from './typed-socket';
import type { MessageReadStatusService } from '../services/MessageReadStatusService';
import type { PrivacyPreferencesService } from '../services/PrivacyPreferencesService';
import { awaitsReceptionAt, startMessageLifetimes, type AwaitingLifetimeRow, type LifetimeTimerDb } from '../services/messaging/messageLifetime';
import { broadcastReadStatus } from './broadcastReadStatus';
import { enhancedLogger } from '../utils/logger-enhanced.js';

const handlerLogger = enhancedLogger.child({ module: 'AutoDeliveryReceipt' });

/**
 * Les collaborateurs que ce chemin touche, nommés un par un.
 *
 * Structural, et non `MessageHandlerDependencies` : cette unité n'a besoin ni du
 * service de messagerie, ni de la traduction, ni des notifications, et un
 * paramètre qui les demande oblige chaque témoin à les doubler — c'est-à-dire à
 * fabriquer huit collaborateurs que ce chemin ne touche pas.
 *
 * ⚠️ La première rédaction de ce commentaire ajoutait « …ce qui tenait l'ancienne
 * version hors de portée d'un témoin dédié ». **C'était faux** :
 * `src/__tests__/unit/handlers/MessageHandler.autoDeliver.test.ts` est son témoin
 * dédié depuis longtemps — 473 lignes, les rooms, la charge, les deux identités
 * et le chemin anonyme en entier — et il construisait bien tout le handler. Mon
 * relevé l'avait manqué : il finissait par `| head`, et sa sortie faisait
 * exactement dix lignes. Un argument de DI reste donc un argument de DI ; il ne
 * se promeut pas en explication historique sans avoir compté ce qui existe.
 */
export interface AutoDeliveryReceiptDeps {
  readonly io: MeeshyIOServer;
  readonly prisma: PrismaClient;
  readonly connectedUsers: Map<string, SocketUser>;
  readonly readStatusService: MessageReadStatusService;
  readonly privacyPreferencesService: PrivacyPreferencesService;
}

/** Ce que la remise lit d'un message : qui l'a écrit, et le minuteur qu'elle arme en directe (#26334). */
export type DeliveredMessage = { readonly id: string; readonly senderId: string | null }
  & Pick<AwaitingLifetimeRow, 'lifetimeSeconds' | 'lifetimeStartedAt' | 'lifetimeEndsAt'>;

/**
 * Sender-exclusion predicate robust to which identity `senderId` carries.
 * The WS `message:send` path forwards `MessagingService`'s response object
 * whose `senderId` is normalised to the sender's `User.id` (clients compare
 * against their own userId), whereas the REST/ZMQ path keeps `senderId` as
 * the raw `Participant.id`. Participant ids and user ids never collide, so
 * matching EITHER excludes the sender on both transports without ever
 * dropping a legitimate recipient. Anonymous senders (no `userId`) keep the
 * `Participant.id` representation and are matched by `p.id`.
 */
export function isSender(
  p: { id: string; userId: string | null },
  senderId: string | null | undefined
): boolean {
  return !!senderId && (p.id === senderId || p.userId === senderId);
}

/**
 * Clé sous laquelle `connectedUsers` indexe ce participant.
 *
 * `AuthHandler._registerUser` reçoit `user.id` pour un inscrit et
 * `participant.id` pour un anonyme — la seule identité qu'un anonyme
 * possède, n'ayant pas de ligne `User`. Une sonde de présence écrite
 * `!!p.userId && connectedUsers.has(p.userId)` ne peut donc JAMAIS être
 * vraie pour un anonyme : elle l'exclut par construction, pas par
 * circonstance.
 *
 * Ce n'est pas neutre pour l'expéditeur : `getLatestMessageSummary` compte
 * TOUT participant actif par `Participant.id` dans `totalMembers`. Un
 * anonyme présent au dénominateur et inatteignable au numérateur rend
 * « remis à tous » impossible pour la conversation entière — soit
 * exactement la forme de toute conversation ouverte par lien de partage.
 */
export function presenceKey(p: { id: string; userId: string | null }): string {
  return p.userId ?? p.id;
}

/**
 * Marque un message comme "delivered" pour chaque destinataire en ligne
 * (ayant une socket active) — sans exception, la préférence
 * `showReadReceipts` ne gouvernant que la DIFFUSION — puis émet, au nom d'un
 * destinataire qui partage bien ses accusés, UN seul `read-status:updated` consolidé
 * vers la conversation room et chaque user room afin que l'expéditeur
 * voie passer son indicateur à "delivered" sans devoir attendre une
 * action manuelle du destinataire.
 *
 * Public: source unique partagée par les TROIS transports d'envoi — le chemin
 * WS `message:send` (ci-dessus, `broadcastNewMessage`), le chemin REST/ZMQ
 * (`MeeshySocketIOManager._broadcastNewMessage`, qui délègue ici) et les deux
 * routes de lien de partage (via `broadcastLinkMessage`, qui passent par le
 * relais public du manager). Toutes partagent le même `io`/`connectedUsers`
 * et les mêmes services, donc le comportement est identique quel que soit le
 * transport (parité receipt).
 *
 * Le paramètre est structural et minimal — les seuls champs lus — et non
 * un `Message` Prisma : les routes de lien ne construisent pas d'entité
 * complète, et demander ce dont on n'a pas besoin est précisément ce qui
 * rendait cette unité inatteignable depuis une route. Même raison et même
 * forme que `PostSaveMessage` (`services/messaging/messagePostSaveEffects.ts`).
 */
export async function autoDeliverToOnlineRecipients(
deps: AutoDeliveryReceiptDeps,
message: DeliveredMessage,
conversationId: string
): Promise<void> {
  const senderId = message.senderId;
  if (!senderId) return;

  const participants = await deps.prisma.participant.findMany({
    where: { conversationId, ...PARTICIPATION_VIVANTE },
    select: { id: true, userId: true }
  });

  const onlineRecipients = participants.filter(
    (p) => !isSender(p, senderId) && deps.connectedUsers.has(presenceKey(p))
  );
  handlerLogger.debug('auto-deliver', { conversationId, messageId: message.id, participants: participants.length, onlineRecipients: onlineRecipients.length });
  if (onlineRecipients.length === 0) return;

  // Les préférences se lisent sous la MÊME clé que la présence : un anonyme
  // n'a pas d'id utilisateur à interroger, et `getPreferencesForUsers` le
  // sert par les défauts dès que `isAnonymous` est vrai. Le déclarer inscrit
  // enverrait un `Participant.id` à `fetchManyFromDatabase` comme s'il
  // s'agissait d'un `User.id` — une requête payée pour rien, dont le résultat
  // vide serait mis en cache sous un id qui n'est pas un utilisateur.
  const preferences = await deps.privacyPreferencesService.getPreferencesForUsers(
    onlineRecipients.map((r) => ({ id: presenceKey(r), isAnonymous: !r.userId }))
  );

  // La préférence décide de la DIFFUSION, jamais de l'ENREGISTREMENT. C'est la
  // règle que `broadcastReadStatus` porte en toutes lettres et que les trois
  // portes REST appliquent (`mark-as-received`, `delivery-receipt`,
  // `mark-read`) : « le curseur est avancé par l'appelant avant d'arriver
  // ici ». Filtrer AVANT l'écriture faisait dépendre l'ÉTAT du transport — le
  // même message, livré au même destinataire, laissait une trace par REST et
  // aucune par socket.
  //
  // Ce que ça coûtait : `showReadReceipts` est un réglage RÉVERSIBLE, et le
  // gate qui protège vraiment est à la LECTURE (`_loadReadReceiptOptOuts`
  // filtre l'opt-out sur les cinq sites qui servent un statut). Le jour où ce
  // destinataire ré-active la préférence, il cesse d'être filtré et son
  // arriéré ressort « jamais livré » : les coches de l'expéditeur régressent
  // de ✓✓ à ✓ sur tout l'historique reçu pendant l'opt-out, jusqu'à ce que le
  // destinataire rouvre chaque conversation. Rien de tout cela n'arrive sur la
  // moitié REST du même trafic.
  const results = await Promise.allSettled(
    onlineRecipients.map((r) =>
      deps.readStatusService.markMessagesAsReceived(r.id, conversationId, message.id)
    )
  );
  results.forEach((result, index) => {
    if (result.status === 'rejected') {
      handlerLogger.warn('auto-deliver markAsReceived failed', {
        participantId: onlineRecipients[index].id,
        error: result.reason
      });
    }
  });

  // #26334 — l'accusé ci-dessus vaut pour une PLAGE, qui n'arme aucune durée de
  // vie ; ce message-ci, lui, vient d'atteindre leurs appareils.
  const authorId = participants.find((p) => isSender(p, senderId))?.id ?? senderId;
  const at = new Date();
  await Promise.all(onlineRecipients.map(({ id: participantId }) =>
    startMessageLifetimes(deps.prisma, { conversationId, participantId, messages: [{ ...message, senderId: authorId }], at })));

  // L'acteur NOMMÉ par l'accusé doit, lui, partager les siens : diffuser au nom
  // d'un opt-out publierait précisément ce qu'il a demandé de taire. Le
  // `summary` qui l'accompagne applique déjà le même retrait côté service.
  const firstAckerIndex = results.findIndex(
    (result, index) =>
      result.status === 'fulfilled' &&
      sharesTrace(preferences.get(presenceKey(onlineRecipients[index])), 'read')
  );
  if (firstAckerIndex === -1) {
    handlerLogger.debug('auto-deliver receipt not broadcast', {
      conversationId,
      marked: results.filter((r) => r.status === 'fulfilled').length,
      onlineRecipients: onlineRecipients.length
    });
    return;
  }
  const firstAcker = onlineRecipients[firstAckerIndex];

  // #21006 — la DIFFUSION passe par l'unité partagée, et elle lui déclare le
  // message qu'elle vient de livrer.
  //
  // Ce site composait son accusé à la main, et son résumé venait de
  // `getLatestMessageSummary(conversationId)` — qui ne reçoit PAS
  // `message.id` et lit le DERNIER message non supprimé du fil. Deux messages
  // A puis B envoyés dans la même fenêtre : l'éventail de A gelait la remise
  // de A puis servait un résumé nommant B, et les clients appliquant le
  // résumé PAR message (`findCachedThreadMessage(…, summary.messageId)` côté
  // web), **la coche de A n'avançait jamais** par cet accusé. C'est le
  // symptôme de #20978 par une cause différente : là un agrégat pour un LOT,
  // ici un agrégat pour un AUTRE message.
  //
  // ## Pourquoi `messageIds` et non le repli agrégé que la table accorde
  //
  // La table de `ReadStatusBroadcastArgs.messageIds` donne à `received`
  // **sans** périmètre d'écriture le repli agrégé — et l'écriture ci-dessus
  // est bien la forme FENÊTRE, qui avance un curseur sur tout le préfixe. Son
  // motif est que « servir les seuls ids rapportés décrirait MOINS que ce que
  // l'appel a figé ». Vrai, et insuffisant ici : l'agrégat ne décrit pas
  // *moins*, il décrit **autre chose** — un message que cet appel n'a pas
  // livré. Entre « un message du préfixe, celui qui vient d'arriver » et « un
  // message hors du préfixe », c'est le premier qui sert le lecteur, et les
  // plus anciens du préfixe ont déjà reçu leur coche par leur propre
  // éventail. La déclaration est donc délibérément plus ÉTROITE que
  // l'écriture, et c'est écrit ici parce qu'un lecteur de la table y
  // attendrait l'inverse.
  //
  // ## Ce que ce site garde, et qui n'est pas un second verdict
  //
  // La lecture GROUPÉE de préférence ci-dessus répond à « qui peut être
  // NOMMÉ ? » — elle choisit l'acteur parmi N destinataires, et sans elle un
  // acteur en opt-out tairait un accusé qu'un autre destinataire aurait
  // autorisé. L'unité répond à « l'accusé de CET acteur peut-il partir ? ».
  // Deux questions, deux lectures, un seul VERROU — et la seconde est servie
  // par le cache partagé déjà chaud de la première (#21008).
  await broadcastReadStatus(
    {
      io: deps.io,
      prisma: deps.prisma,
      readStatusService: deps.readStatusService,
      privacyPreferencesService: deps.privacyPreferencesService
    },
    {
      conversationId,
      participantId: firstAcker.id,
      // La clé que la préférence interroge — `User.id` pour un inscrit, la
      // ligne `Participant` pour un participant sans compte. Le champ du
      // CONTRAT (`userId`, nul pour un sans-compte) est dérivé par l'unité,
      // pas recopié ici : c'est la règle des deux identités du `CLAUDE.md`.
      userId: presenceKey(firstAcker),
      isAnonymous: !firstAcker.userId,
      type: 'received',
      messageIds: [message.id],
      // L'audience que ce site a DÉJÀ lue sous `PARTICIPATION_VIVANTE` : la
      // faire relire ajouterait une requête sur le chemin de CHAQUE envoi de
      // message.
      participants
    }
  );
  handlerLogger.debug('auto-deliver read-status:updated emitted', { conversationId, messageId: message.id });
}

/**
 * Une ligne système RÉÉCRITE vient d'atteindre les appareils en ligne (#26334) :
 * en directe, elle attendait de nouveau, et sa durée de vie part de là. Rien
 * d'autre à accuser : sa première version l'a été. Un absent la recevra par une
 * page, qui l'arme aussi. Best-effort.
 */
export async function startRewrittenLineLifetime(
  deps: Pick<AutoDeliveryReceiptDeps, 'connectedUsers'> & { readonly prisma: LifetimeTimerDb },
  line: AwaitingLifetimeRow,
  conversationId: string
): Promise<void> {
  const at = new Date();
  if (!awaitsReceptionAt(at)(line)) return;
  try {
    const participants = await deps.prisma.participant.findMany({
      where: { conversationId, ...PARTICIPATION_VIVANTE },
      select: { id: true, userId: true }
    });
    const receivers = participants.filter((p) => !isSender(p, line.senderId) && deps.connectedUsers.has(presenceKey(p)));
    await Promise.all(receivers.map(({ id: participantId }) =>
      startMessageLifetimes(deps.prisma, { conversationId, participantId, messages: [line], at })));
  } catch (error) {
    handlerLogger.warn('rewritten line lifetime not started — the deadline set with it stands', { conversationId, messageId: line.id, error });
  }
}
