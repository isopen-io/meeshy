import { messageLifetimeOpen } from '@meeshy/shared/utils/message-lifetime';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { enhancedLogger } from '../../utils/logger-enhanced';
import { unsetOrNull } from '../../utils/prisma-unset';
import {
  conversationMessageStatsService,
  statsAuthorKey,
} from '../ConversationMessageStatsService';
// La table MIME → compteur vient du module du PLI, jamais du service (#17076).
// Les témoins de cette unité DOUBLENT le service pour observer le décompte ;
// importée de là, la table traversait ce double, et un double qui l'omet rend
// `.map(undefined)` — une levée avalée par le `catch` du décompte, donc un
// compteur silencieusement jamais débité.
import { resolveAttachmentType } from '../conversations/messageStatsAggregate';
import { getSharedNotificationService } from '../notifications/notification-service-registry';
import {
  getSharedDeliveryQueue,
  type QueuedMessagePurger,
} from '../delivery-queue-registry';
import {
  retractMessageNotifications,
  type RetractedNotificationAnnouncer,
} from './retractMessageNotifications';

export type {
  RetractedNotification,
  RetractedNotificationAnnouncer,
} from './retractMessageNotifications';
import { withoutCaptureNotices } from './captureNoticeVisibility';
import { boundCaptureNoticesNaming } from './captureNoticeRetention';
import { eraseSharedTranslations } from './sharedTranslationErasure';
import { purgeTranslationCacheFor } from '../message-translation/translationCacheRegistry';
import { cutTogetherWhere } from '../together/togetherDeps';
import { togetherMediaOf } from '../together/togetherGate';
import { BORN_MASKED_SELECT, bornMaskOf, isBornMasked } from '../../socketio/maskedReaders';
import { rewindOwnLine } from '../conversations/ownClock';

const log = enhancedLogger.child({ module: 'messageRemovalEffects' });

/**
 * TOUT ce qu'un retrait de message doit écrire en base, en un seul endroit.
 *
 * Quatre écrivains basculent `deletedAt` sur un `Message` — le handler socket,
 * `DELETE /messages/:id`, `DELETE /conversations/:id/messages/:id`, et le
 * balayage des messages vides de `MaintenanceService`. Aucune unité ne les
 * reliait : chacun tenait de mémoire une liste d'effets, et les listes avaient
 * divergé. Le recalcul de `lastMessageAt` manquait à la route empruntée par iOS
 * et par la vue web ; la désactivation des liens de partage manquait aux
 * quatre ; le décompte des compteurs de conversation ne vivait, lui, que dans
 * cette même route iOS/web — et son PENDANT, le comptage à l'envoi, que dans le
 * handler socket, si bien qu'aucune des deux moitiés ne couvrait l'autre. Le
 * retrait des notifications que le message avait produites, lui, ne vivait
 * NULLE PART : elles gardent une copie de son extrait, et le rappel les
 * laissait affichées. L'effacement des traductions PARTAGÉES (#9899) n'y
 * vivait pas davantage : la table voisine de `Message.translations` gardait la
 * version scellée d'un message que chaque écrivain venait de vider.
 * C'est le jumeau d'`applyPostRemovalEffects`, pour la même raison et
 * après le même constat : un effet ajouté ici s'applique à tous les chemins.
 *
 * BEST-EFFORT, délibérément : quand ceci s'exécute, `deletedAt` est DÉJÀ
 * committé. Un lien récalcitrant ne doit jamais transformer une suppression
 * réussie en 500 — le message est retiré, c'est l'invariant qui compte pour la
 * personne qui a cliqué.
 */

/**
 * Le message retiré, tel que les quatre chemins peuvent le rendre.
 *
 * Tout ce que le DÉCOMPTE réclame est requis, délibérément : ces champs ne
 * peuvent pas être relus ici. Deux des trois routes suppriment les
 * `MessageAttachment` AVANT d'appeler cette unité, et les trois écrivent
 * `deletedAt` avant elle — une relecture rendrait une liste de pièces jointes
 * vide et un contenu déjà neutralisé. Ils doivent donc être CAPTURÉS à la
 * lecture d'admission, et un champ requis est la seule chose qui le garantisse
 * à un quatrième écrivain qui n'existe pas encore.
 */
export interface RemovedMessageRecord {
  id: string;
  conversationId: string;
  /** `Participant.id` de l'auteur. */
  senderId: string;
  /** `Participant.userId` — `null` pour un anonyme. Cf. `statsAuthorKey`. */
  senderUserId: string | null;
  /** `text` / `location` / … — seul porteur du compteur de lieux. */
  messageType: string | null;
  /** Les MIME des pièces jointes, capturés AVANT leur suppression. */
  attachmentMimeTypes: readonly string[];
  /** Le contenu AVANT le `translations: null` / `deletedAt` — il porte les `m+<token>`. */
  content?: string | null;
  /** `Json?` partagé ; seul `trackingLinks` est lu ici. */
  metadata?: unknown;
  /**
   * `Participant.id` de celui qui SUPPRIME, quand ce n'est pas l'auteur : ses
   * propres avis de capture du message gardent leurs 24 h (#9629).
   */
  removedByParticipantId?: string | null;
}

/**
 * Charset d'un token de partage (`generateShortToken`, plus les tokens
 * personnalisés acceptés par `createTrackingLink`). Sert deux fois : à ne
 * retenir que des tokens plausibles, et à garantir qu'aucun d'eux ne porte de
 * métacaractère avant d'entrer dans le `$regex` du préfiltre Mongo.
 */
const TOKEN_CHARSET = /^[A-Za-z0-9_-]{2,50}$/;

/** `m+<token>` tel que la réécriture des syntaxes explicites le laisse dans le contenu. */
export const SHORT_LINK_PATTERN = /m\+([A-Za-z0-9_-]{2,50})/gi;

/**
 * Les tokens qu'un contenu porte EN CLAIR (`[[url]]` et `<url>` réécrits en
 * `m+<token>` par `processExplicitLinks`).
 */
export function tokensInContent(content: string | null | undefined): string[] {
  if (!content) return [];
  SHORT_LINK_PATTERN.lastIndex = 0;
  return [...content.matchAll(SHORT_LINK_PATTERN)].map((match) => match[1]);
}

/**
 * Les tokens rangés dans `metadata.trackingLinks` — l'AUTRE représentation, et
 * la seule pour une URL brute, dont le contenu n'est justement jamais réécrit.
 * Les deux sont nécessaires : un message peut ne porter ses tokens que dans
 * l'une ou l'autre.
 */
function tokensInMetadata(metadata: unknown): string[] {
  if (metadata === null || typeof metadata !== 'object' || Array.isArray(metadata)) return [];
  const links = (metadata as Record<string, unknown>).trackingLinks;
  if (!Array.isArray(links)) return [];
  return links
    .map((link) =>
      link !== null && typeof link === 'object' ? (link as Record<string, unknown>).token : undefined
    )
    .filter((token): token is string => typeof token === 'string');
}

type LinkBearer = Pick<RemovedMessageRecord, 'id' | 'conversationId' | 'content' | 'metadata'>;

/** Les deux représentations réunies, dédupliquées, débarrassées de l'improbable. */
export function trackingTokensOfMessage(message: Pick<LinkBearer, 'content' | 'metadata'>): string[] {
  const all = [...tokensInContent(message.content), ...tokensInMetadata(message.metadata)];
  return [...new Set(all)].filter((token) => TOKEN_CHARSET.test(token));
}

/** Ce que le préfiltre Mongo rend, réduit à ce dont le décompte a besoin. */
interface SurvivorDocument {
  content?: unknown;
  metadata?: { trackingLinks?: Array<{ token?: unknown }> };
}

/**
 * Les tokens qu'un AUTRE message de la même conversation porte encore : vivant
 * (`live`), ou toute ligne qui garde son texte (`any`).
 *
 * C'est la question que `messageId` ne peut pas trancher — voir
 * `deactivateOrphanedTrackingLinks`. La requête Mongo n'est qu'un PRÉFILTRE
 * volontairement large (`m\+(t1|t2)` sans frontière de mot attrape aussi
 * `m+t1x`) : le décompte exact se fait en JS sur les documents rendus. Un
 * préfiltre trop large ne coûte que des lignes lues ; un préfiltre trop étroit
 * désactiverait un lien encore affiché, et c'est le seul sens dans lequel une
 * erreur ici est grave.
 */
async function tokensStillReferenced(
  prisma: PrismaClient,
  message: LinkBearer,
  tokens: string[],
  among: 'live' | 'any'
): Promise<Set<string>> {
  const survivors = (await prisma.message.findRaw({
    filter: {
      conversationId: { $oid: message.conversationId },
      ...(among === 'live' ? { deletedAt: null } : {}),
      _id: { $ne: { $oid: message.id } },
      $or: [
        { 'metadata.trackingLinks.token': { $in: tokens } },
        { content: { $regex: `m\\+(${tokens.join('|')})` } },
      ],
    },
    options: {
      projection: { content: 1, 'metadata.trackingLinks.token': 1 },
    },
  })) as unknown as SurvivorDocument[];

  const referenced = new Set<string>();
  for (const survivor of survivors) {
    const content = typeof survivor.content === 'string' ? survivor.content : null;
    for (const token of [...tokensInContent(content), ...tokensInMetadata(survivor.metadata)]) {
      referenced.add(token);
    }
  }
  return referenced;
}

/**
 * Les mêmes, pour un message ÉCHU (#26334), copies transférées comprises : une
 * copie garde le `m+<token>` de l'original dans une AUTRE conversation, et le
 * lien reste celui de la première. L'index dit qu'une copie existe, pas si elle
 * vit encore ; et une ligne échue du même lien a pu être transférée elle aussi.
 * Dans le doute le lien reste ouvert, seul sens où l'erreur ne se voit pas.
 */
async function tokensPossiblyCopied(prisma: PrismaClient, message: LinkBearer, tokens: string[]): Promise<Set<string>> {
  const copy = await prisma.message.findFirst({ where: { forwardedFromId: message.id }, select: { id: true } });
  return copy ? new Set(tokens) : tokensStillReferenced(prisma, message, tokens, 'any');
}

/**
 * Les `/l/<token>` que ce message emporte avec lui — et EUX SEULS.
 *
 * Le soft-delete ne bascule que `deletedAt` ; aucune cascade Prisma ne se
 * déclenche. Un message retiré gardait donc ses liens courts opérationnels, et
 * ils continuaient de compter des clics vers un contenu effacé.
 *
 * Mais `TrackingLink.messageId` NE DÉSIGNE PAS le propriétaire, et c'est tout
 * l'enjeu : `findExistingTrackingLink(url, { kind: 'conversation', … })` REND À
 * TOUT MESSAGE de la conversation le lien déjà minté pour la même URL. Une ligne est donc
 * PARTAGÉE, et `messageId` n'en retient qu'un seul message — le premier à
 * l'avoir réclamée par le chemin d'envoi (`updateTrackingLinksWithMessageId`
 * filtre sur `messageId: null`), le dernier par le chemin de partage
 * (`updateTrackingLinksMessageId` écrase sans garde). Désactiver
 * `where: { messageId }` couperait donc le lien que d'AUTRES messages toujours
 * affichés portent encore — et sur le chemin d'envoi, qui est le cas courant,
 * c'est exactement ce qui arriverait en supprimant le premier message d'une URL
 * citée deux fois.
 *
 * D'où les trois gardes, chacune fermant un faux positif distinct :
 *
 * 1. **`targetType: 'EXTERNAL'`** — un lien `POST`/`REEL`/`STORY`/`STATUS`
 *    appartient au contenu partagé, pas au message qui le relaie ; son retrait
 *    est déjà tenu par `applyPostRemovalEffects`. Supprimer le message qui
 *    partage un post ne doit pas casser le partage de ce post ailleurs.
 * 2. **`conversationId`** — un `m+<token>` recopié à la main depuis une autre
 *    conversation ne donne aucun droit sur le lien d'en face.
 * 3. **Plus aucun message vivant ne le porte** — la seule question qui décide
 *    vraiment, et celle à laquelle la colonne `messageId` ne répond pas.
 */
async function deactivateOrphanedTrackingLinks(
  prisma: PrismaClient,
  message: RemovedMessageRecord,
  { keepsContent = false }: { readonly keepsContent?: boolean }
): Promise<void> {
  const tokens = trackingTokensOfMessage(message);
  if (tokens.length === 0) return;

  const referenced = keepsContent
    ? await tokensPossiblyCopied(prisma, message, tokens)
    : await tokensStillReferenced(prisma, message, tokens, 'live');
  const orphaned = tokens.filter((token) => !referenced.has(token));
  if (orphaned.length === 0) return;

  await prisma.trackingLink.updateMany({
    where: {
      token: { in: orphaned },
      targetType: 'EXTERNAL',
      conversationId: message.conversationId,
      isActive: true,
    },
    data: { isActive: false },
  });
}

/**
 * #26336 — L'ADRESSE qu'un message écrivait survit à son texte : le suivi en
 * garde une copie par lien, avec qui l'a ouvert. Un message dont le contenu est
 * détruit emporte les liens qu'aucune autre ligne ne porte. Celui que son auteur
 * a nommé reste : c'est devenu un objet à lui, que cette personne gère.
 *
 * Une copie TRANSFÉRÉE garde le `m+<token>` dans une autre conversation, et rien
 * n'y mène depuis le lien. Il quitte donc celle-ci : ni cette passe ni la fin
 * d'un autre message d'ici ne le trouvera plus. Une adresse brute n'est pas
 * concernée, elle prend un lien à elle dans chaque conversation.
 */
export async function eraseOrphanedTrackingLinks(prisma: PrismaClient, message: LinkBearer): Promise<void> {
  const tokens = trackingTokensOfMessage(message);
  if (tokens.length === 0) return;
  const linksOfThisConversation = { targetType: 'EXTERNAL', conversationId: message.conversationId } as const;
  const travelling = tokensInContent(message.content);
  if (travelling.length > 0 && (await prisma.message.findFirst({ where: { forwardedFromId: message.id }, select: { id: true } }))) {
    await prisma.trackingLink.updateMany({
      where: { token: { in: travelling }, ...linksOfThisConversation },
      data: { conversationId: null, messageId: null },
    });
  }

  const referenced = await tokensStillReferenced(prisma, message, tokens, 'any');
  const orphaned = await prisma.trackingLink.findMany({
    where: { token: { in: tokens.filter((token) => !referenced.has(token)) }, ...linksOfThisConversation, ...unsetOrNull('name') },
    select: { id: true },
    take: tokens.length,
  });
  const ids = orphaned.map(({ id }) => id);
  if (ids.length === 0) return;
  await prisma.trackingLinkClick.deleteMany({ where: { trackingLinkId: { in: ids } } });
  await prisma.trackingLink.deleteMany({ where: { id: { in: ids } } });
}

/**
 * `lastMessageAt` ramené au dernier message VIVANT de la conversation.
 *
 * Sans ce recalcul, la liste des conversations reste triée sur l'horodatage
 * d'un message que plus personne ne peut voir. Deux des trois chemins de
 * suppression le faisaient déjà, mot pour mot ; celui qu'empruntent iOS et la
 * vue web ne le faisait pas.
 *
 * Écriture conditionnelle (CAS) : la garde `lastMessageAt` relit la valeur
 * juste avant d'écrire, et l'écriture n'a lieu que si personne ne l'a bougée
 * entretemps. Un `message:new` qui commit pendant ce calcul fait donc échouer
 * la garde plutôt que de faire RECULER le curseur sur le message supprimé.
 *
 * Exporté séparément parce que le balayage des messages vides
 * (`MaintenanceService`) retire en LOT : il n'a que cet effet-là à appliquer,
 * une fois par conversation touchée, et non une fois par message.
 */
export async function recomputeConversationLastMessageAt(
  prisma: PrismaClient,
  conversationId: string,
  /** Ne réécrit pas un rang déjà juste : l'écriture seule avancerait `updatedAt`, que l'autre lit (#26082). */
  options: { readonly onlyIfMoved?: boolean } = {},
): Promise<void> {
  const conversation = await prisma.conversation.findUnique({
    where: { id: conversationId },
    select: { lastMessageAt: true, createdAt: true },
  });
  if (!conversation) return;

  const { shared } = await latestLines(prisma, conversationId);
  const latest = shared ?? conversation.createdAt;
  if (options.onlyIfMoved && latest.getTime() === conversation.lastMessageAt?.getTime()) return;

  await prisma.conversation.updateMany({
    where: { id: conversationId, lastMessageAt: conversation.lastMessageAt },
    data: { lastMessageAt: latest },
  });
}

/**
 * La dernière ligne vivante que tous voient, et la dernière que `authorId` a au-dessus d'elle, née masquée (#26042). Le masque se lit
 * ligne à ligne, jamais dans le `where` : un filtre par relation lirait la conversation entière.
 * #9630 — l'horloge du fil ne se pose jamais sur un avis de capture.
 */
async function latestLines(prisma: PrismaClient, conversationId: string, { authorId, skip = 0 }: { readonly authorId?: string; readonly skip?: number } = {}): Promise<{ readonly shared?: Date; readonly masked?: Date }> {
  const line = await prisma.message.findFirst({
    where: withoutCaptureNotices({ conversationId, deletedAt: null, AND: [messageLifetimeOpen()] }),
    orderBy: { createdAt: 'desc' },
    select: { createdAt: true, senderId: true, ...BORN_MASKED_SELECT },
    ...(skip > 0 ? { skip } : {}),
  });
  if (!line || !isBornMasked(line)) return { shared: line?.createdAt };
  const below = await latestLines(prisma, conversationId, { authorId, skip: skip + 1 });
  return line.senderId === authorId ? { ...below, masked: line.createdAt } : below;
}

/**
 * Le retrait d'une ligne née masquée ne touche rien que l'autre lise : seule l'horloge de son auteur recule. Jamais
 * créée ici : sans horloge, il n'y a rien à reculer.
 */
async function rewindOwnClock(prisma: PrismaClient, { conversationId, senderId, senderUserId }: RemovedMessageRecord): Promise<void> {
  const { masked } = await latestLines(prisma, conversationId, { authorId: senderId });
  await rewindOwnLine(prisma, { userId: senderUserId, conversationId, lineAt: masked ?? null });
}

/**
 * `cause` : `deleted` (le défaut — un retrait voulu, par l'auteur, un
 * modérateur, une suppression de compte) emporte les avis de capture qui
 * nomment le message, sauf ceux de celui qui supprime ; `expired` (le balayage
 * des éphémères) les borne à vingt-quatre heures (#9629,
 * `boundCaptureNoticesNaming`).
 */
export async function applyMessageRemovalEffects(
  prisma: PrismaClient,
  message: RemovedMessageRecord,
  announcer: RetractedNotificationAnnouncer | undefined = getSharedNotificationService(),
  options: {
    readonly cause?: 'deleted' | 'expired';
    /**
     * #16706 — la file de rejeu hors ligne à purger. Résolue depuis le registre
     * par défaut ; le paramètre n'existe que pour les témoins, et c'est pour
     * cela qu'il est DANS les options et non une quatrième position : aucun
     * appelant de production ne le passe, donc aucun ne peut l'oublier.
     */
    readonly deliveryQueue?: QueuedMessagePurger;
    /**
     * #26334 — la fin de vie d'un message le TAIT sans le détruire : ses
     * traductions partagées restent, avec le reste de son contenu (#26336).
     */
    readonly keepsContent?: boolean;
  } = {}
): Promise<void> {
  // La copie EN MÉMOIRE de ses traductions (#16557). L'écrivain vient de vider
  // `Message.translations`, mais le cache du traducteur, servi avant la base et
  // sans TTL, gardait le texte traduit d'un message rappelé. Synchrone, ne lève
  // jamais : elle passe avant tout `await`.
  purgeTranslationCacheFor([message.id]);

  // Les traductions PARTAGÉES du message (#9899). Chaque écrivain de retrait vide
  // `Message.translations` ; la table voisine, elle, gardait la version scellée
  // du message — lisible, pour qui détenait la clé, aussi longtemps que la base
  // la gardait. Elle passe EN PREMIER parce que son retard se lit comme une
  // fuite de contenu, au même titre que les notifications ci-dessous, et
  // qu'elle ne lit que `message.id` : rien de ce qui suit ne peut l'invalider.
  // BEST-EFFORT à l'intérieur de l'unité même (`eraseSharedTranslations`) :
  // elle ne lève jamais, donc aucun `try` ici.
  if (!options.keepsContent) await eraseSharedTranslations(prisma, { messageIds: [message.id] });

  // #26334 — ses enveloppes chiffrées en attente, quelle que soit la cause : un
  // appareil éteint au moment du retrait les recevait à son retour, trente jours
  // durant. Le relais les tait déjà à la lecture ; ici elles cessent d'exister.
  try {
    await prisma.messageEnvelope.deleteMany({ where: { messageId: message.id } });
  } catch (err) {
    log.warn('message removal: envelope erasure failed', { messageId: message.id, err });
  }

  // La QUATRIÈME copie résiduelle du texte, et la seule qui vivait hors de
  // Mongo (#16706). Cette unité en balayait déjà trois — le cache du
  // traducteur juste au-dessus (#16557), la table des traductions partagées
  // (#9899), et `Message.translations` que chaque écrivain vide chez lui. La
  // file de rejeu hors ligne est leur JUMELLE, et elle avait la pire propriété
  // des quatre : `enqueueForOfflineParticipants` y écrit `payload: body`
  // VERBATIM, dans Redis, avec un TTL de 48 h et une persistance AOF. Un
  // message brûlé, rappelé ou échu laissait donc son clair sur disque alors que
  // `_burn` revendique « le contenu est détruit ».
  //
  // La question qui l'a trouvée est celle du cycle 85 : *cette entité a-t-elle
  // une jumelle ?* — posée non pas à une table voisine, mais à un SUBSTRAT
  // voisin. Les trois balayages existants nettoient Mongo et le tas du
  // processus ; aucun ne regardait Redis, parce qu'aucun n'y avait de chemin.
  //
  // Best-effort, et jamais `await`-bloquant pour l'appelant au sens du résultat :
  // la destruction en base a déjà eu lieu, et la garde de vivacité du drain
  // (#16685) tient la REMISE si la purge échoue. Les deux gardes sont
  // indépendantes par construction — l'une empêche de GARDER, l'autre de
  // REMETTRE.
  const deliveryQueue = options.deliveryQueue ?? getSharedDeliveryQueue();
  if (deliveryQueue) {
    try {
      await deliveryQueue.purgeMessage(message.id);
    } catch (error) {
      log.warn('offline delivery queue purge failed', { messageId: message.id, error });
    }
  }

  // Le décompte des compteurs de conversation. Il vivait recopié dans UNE
  // seule des quatre routes de suppression — celle qu'empruntent iOS et la vue
  // web — pendant que le comptage, lui, ne vivait que dans le handler socket.
  // Aucune des deux moitiés ne couvrait l'autre. Il passe EN PREMIER parce
  // qu'il est le seul des quatre effets à lire des champs que le message porte
  // déjà en mémoire : il ne peut être invalidé par rien de ce qui suit.
  const bornMask = await bornMaskOf(prisma, message.id);
  try {
    // #26042 — une ligne née masquée n'est jamais entrée dans les compteurs partagés. #26082 — sans savoir si celle-ci
    // l'était, on ne soustrait pas : on recompte les lignes qui restent, ce qui est juste dans les deux cas.
    if (bornMask === 'unreadable') await conversationMessageStatsService.recomputeIfTracked(prisma, message.conversationId);
    if (bornMask === 'clear') await conversationMessageStatsService.onMessageDeleted(
      prisma,
      message.conversationId,
      statsAuthorKey(message.senderId, message.senderUserId),
      message.content ?? '',
      message.attachmentMimeTypes.map(resolveAttachmentType),
      message.messageType || 'text'
    );
  } catch (err) {
    log.warn('message removal: stats decrement failed', { messageId: message.id, err });
  }

  // Le retrait des notifications passe AVANT les deux effets qui interrogent la
  // conversation : c'est le seul des quatre dont le retard se lit comme une
  // fuite — le contenu rappelé reste affiché tant qu'il n'a pas eu lieu. Il ne
  // dépend d'aucun des trois autres.
  try {
    await retractMessageNotifications(prisma, message.id, announcer);
  } catch (err) {
    log.warn('message removal: notification retraction failed', { messageId: message.id, err });
  }

  try {
    await deactivateOrphanedTrackingLinks(prisma, message, options);
  } catch (err) {
    // Échouer ICI laisse le lien ACTIF : c'est le sens sûr. Le couper à tort
    // casserait un message vivant, et rien ne le rouvrirait.
    log.warn('message removal: tracking link deactivation failed', { messageId: message.id, err });
  }

  try {
    if (bornMask !== 'masked') await recomputeConversationLastMessageAt(prisma, message.conversationId, { onlyIfMoved: bornMask === 'unreadable' });
    if (bornMask !== 'clear') await rewindOwnClock(prisma, message);
  } catch (err) {
    log.warn('message removal: lastMessageAt recompute failed', {
      messageId: message.id,
      conversationId: message.conversationId,
      err,
    });
  }
  try {
    await boundCaptureNoticesNaming(prisma, {
      conversationId: message.conversationId,
      capturedMessageId: message.id,
      now: new Date(),
      cause: options.cause ?? 'deleted',
      removedByParticipantId: message.removedByParticipantId ?? null,
    });
  } catch (err) {
    log.warn('message removal: capture notices not expired', { messageId: message.id, err });
  }

  // Une séance « ensemble » qui lisait une pièce de ce message s'arrête chez les deux
  // (#17022). Rejuger la conversation suffit : la porte refuse un message supprimé, et les
  // séances des autres pièces continuent. Ne rejette jamais.
  if (message.attachmentMimeTypes.some((mimeType) => togetherMediaOf(mimeType) !== null)) {
    await cutTogetherWhere({ conversationId: message.conversationId });
  }
}
