import { hasPerReaderEphemeralDeadline } from '@meeshy/shared/utils/ephemeral-countdown';
import { PARTICIPATION_VIVANTE } from '../routes/conversations/utils/access-control';
import { loadPreviewReaderDeadlines } from './utils/previewReaderDeadlines';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { MESSAGE_ATTACHMENT_ORDER } from '../services/attachments/attachmentIncludes';
import { emitConversationUpdatedPerReader } from './conversationUpdatedPerReader';
import { withoutDeadShareLinks } from '../services/attachments/fileReaderAdmission';
import { participantUserRoomTargets } from './emitToConversationParticipants';
import {
  PREVIEW_MEDIA_ATTACHMENT_SELECT,
  PREVIEW_MEDIA_SENDER_SELECT,
  PREVIEW_PRISM_PARTICIPANT_SELECT,
  toIsoOrNull,
  type PreviewMediaAttachmentInput,
} from './utils/lastMessagePreviewPrism';
import {
  PREVIEW_ATTACHMENT_SUMMARY_LIMIT,
  resolveLastMessagePreviewGroup,
} from './utils/lastMessagePreviewGroup';
import { resolvePersonalPreviewOverrides } from './utils/personalPreviewOverride';
import { loadMaskedReaders } from './maskedReaders';
import { HISTORY_FLOOR_PARTICIPANT_SELECT, loadHistoryFloorsForOrFail } from '../services/historyFloor';
import type { ServerEmitIO } from './serverEmit';
import { withOrphanedSenderRepair } from '../services/messaging/withOrphanedSenderRepair';
import { loadViewOnceConsumptions, viewOnceConsumptionKey } from '../services/messaging/readViewOnceConsumption';
import { withoutCaptureNotices } from '../services/messaging/captureNoticeVisibility';
import { loadSealedQuoteAudience, quotedDeathFor } from './quotedEphemeralAudience';
import { AT_REST_MESSAGE_SELECT, revealAtRest } from '../services/messaging/serverAtRest';
import { gatewayKeyring } from '../services/messaging/atRestTranslationSource';

/**
 * Minimal Socket.IO surface used by this helper. Kept structural so the
 * function is trivially unit-testable and accepts both the production
 * `Server` and the REST-side `socketIOManager.getIO()` shape.
 *
 * Alias de `ServerEmitIO` depuis le cycle 104 : la forme est inchangée, le
 * couple `(événement, charge)` est désormais celui de `ServerToClientEvents`.
 * Le nom survit parce que sept fichiers l'importent — voir `serverEmit.ts`.
 */
export type PreviewEmitIO = ServerEmitIO;

/**
 * Exporté pour que les relais qui ne font que TRANSMETTRE ce prisma
 * (`broadcastMessageMutation`) le dérivent au lieu d'en redéclarer un `Pick`
 * jumeau — c'est cette duplication qui laissait la liste des modèles diverger
 * d'un côté sans que l'autre l'apprenne.
 */
export type PreviewPrisma = Pick<
  PrismaClient,
  'participant' | 'message' | 'userMessageDeletion' | 'userConversationPreferences' | 'conversationShareLink' | 'messageStatusEntry'
>;

/**
 * La projection de l'aperçu, partagée par le dernier message GLOBAL et par le
 * remplaçant que se voit servir un lecteur qui a masqué ce dernier — deux
 * requêtes qui doivent rendre la même forme, sans quoi le payload d'un lecteur
 * masquant perdrait des champs que celui de son voisin porte.
 *
 * Lot 3 : sans `metadata`, un dernier message géolocalisé n'affiche jamais sa
 * position dans ce fanout temps réel de l'aperçu.
 * `translations` / `originalLanguage` : le Prisme de la ligne de liste.
 * `isBlurred` / `isViewOnce` / `expiresAt` / `sender` / `attachments` /
 * `_count` (#3737) : le sous-groupe MÉDIA du même aperçu — voir
 * `resolvePreviewMediaFields`.
 */
const PREVIEW_MESSAGE_SELECT = {
  id: true,
  content: true,
  senderId: true,
  createdAt: true,
  metadata: true,
  translations: true,
  originalLanguage: true,
  isBlurred: true,
  isViewOnce: true,
  expiresAt: true,
  // #7451 — cf. `resolveLastMessageSummaryKind` : sans elle, un éphémère de
  // trente secondes s'affiche « actif » sept jours dans la liste.
  ephemeralDuration: true,
  // #7545 — la NATURE du message et la protection que le groupe d'aperçu lit
  // (`resolveLastMessagePreviewGroup`) : sans `isEncrypted`, un message
  // chiffré partait en clair ; sans les autres, la ligne ignorait qu'il
  // s'agissait d'un appel, d'un avis système ou d'un transfert.
  isEncrypted: true,
  messageType: true,
  messageSource: true,
  effectFlags: true,
  forwardedFromId: true,
  // #8686 — la chaîne citée : une réponse morte pour un lecteur lui part « expirée ».
  replyToId: true,
  sender: { select: PREVIEW_MEDIA_SENDER_SELECT },
  // Bornée, plus plafonnée à 1 : le résumé (« 3 photos · 1,4 Mo ») lit
  // TOUTES les pièces jointes ; le groupe n'en sert que la première en détail.
  attachments: { take: PREVIEW_ATTACHMENT_SUMMARY_LIMIT, select: PREVIEW_MEDIA_ATTACHMENT_SELECT, orderBy: MESSAGE_ATTACHMENT_ORDER },
  _count: { select: { attachments: true } },
  // #12822 — de quoi ouvrir le repos d'un message `server`/`hybrid` : sans
  // elles, la ligne recalculée passait à « Message chiffré » (`content: ''`).
  ...AT_REST_MESSAGE_SELECT,
} as const;

/**
 * La projection du participant, seul site du dépôt qui compose DEUX SSOT dont
 * chacune déclare son propre `user`.
 *
 * `id` n'est pas de la décoration : il NOMME la room personnelle d'un
 * participant sans ligne `User`. Ne sélectionner que `userId` n'ignorait pas
 * l'identité de repli, il ne la lisait jamais. `user` porte les préférences de
 * langue du lecteur — sans elles il n'y a pas de Prisme à résoudre — et son
 * rôle PLATEFORME, qui décide du PLANCHER d'historique (#3892) : le dernier
 * message global peut précéder l'arrivée de l'un d'eux.
 *
 * **`user` est réécrit à la MAIN, et c'est un piège armé.** Un spread naïf
 * (`{...A, ...B}`) ferait gagner le `user` de `HISTORY_FLOOR_PARTICIPANT_SELECT`
 * (`{ role }` seul) au prix des préférences de langue du Prisme. La fusion
 * explicite corrige cela — mais elle FIGE la liste : un champ ajouté demain à
 * l'un ou l'autre `select.user` n'arrivera pas ici, silencieusement, et
 * `tsc` ne verra que la moitié Prisme (`PreviewPrismParticipant` l'exige ;
 * `HistoryFloorJoin.user` est OPTIONNEL, donc sa perte ne compile pas moins
 * bien). C'est exactement le défaut que #3892 a trouvé sur ce site.
 *
 * D'où l'extraction : la constante est EXPORTÉE pour qu'un témoin puisse la
 * comparer champ par champ aux deux SSOT — même cliquet que
 * `shareLinkIncludeStructure` (`routes/links/utils/prisma-queries.ts`), l'autre
 * site qui redéclare son `user`, et le seul des deux que #3892 ait gardé.
 */
export const PREVIEW_PARTICIPANT_SELECT = {
  ...PREVIEW_PRISM_PARTICIPANT_SELECT,
  ...HISTORY_FLOOR_PARTICIPANT_SELECT,
  user: {
    select: {
      systemLanguage: true,
      regionalLanguage: true,
      customDestinationLanguage: true,
      deviceLocale: true,
      role: true,
    },
  },
} as const;

/** Ce qu'un dernier message — global ou propre à un lecteur — met sur le fil. */
type PreviewMessage = {
  id: string;
  content: string | null;
  senderId: string;
  createdAt: Date;
  metadata?: unknown;
  translations?: unknown;
  originalLanguage?: string | null;
  isBlurred?: boolean | null;
  isViewOnce?: boolean | null;
  expiresAt?: Date | string | null;
  ephemeralDuration?: number | null;
  isEncrypted?: boolean | null;
  messageType?: string | null;
  messageSource?: string | null;
  effectFlags?: number | null;
  forwardedFromId?: string | null;
  replyToId?: string | null;
  sender?: { displayName?: string | null; userId?: string | null; user?: { displayName?: string | null } | null } | null;
  attachments?: readonly PreviewMediaAttachmentInput[];
  _count?: { attachments?: number } | null;
};

/**
 * Restreint le fan-out d'un appelant qui ne parle PAS au nom d'une mutation du
 * contenu.
 *
 * Une édition ou une suppression change l'aperçu pour tout le monde : ces
 * appelants ne passent rien et gardent la diffusion complète. Une TRADUCTION qui
 * atterrit est l'autre cas — elle ne change la ligne que pour les lecteurs de
 * cette langue-là, et seulement tant que le message traduit est encore le
 * dernier. Sans ces deux bornes, chaque traduction re-diffuserait la ligne
 * entière à tous les participants, une fois par langue de la conversation, sur
 * le chemin le plus chaud du service.
 */
export interface PreviewUpdateScope {
  /**
   * Abandonne tout le fan-out si le dernier message recalculé n'est pas
   * celui-ci. Un message plus récent est arrivé entre-temps : son propre chemin
   * d'envoi a déjà servi l'aperçu, et celui qu'on tenait est devenu hors sujet.
   */
  readonly onlyIfLatestIs?: string;
  /**
   * N'émet qu'aux destinataires dont la carte résolue porte cette langue.
   * Comparaison insensible à la casse, comme partout ailleurs dans le Prisme.
   *
   * Le test porte sur la carte SORTIE (`lastMessageTranslations`), pas sur les
   * préférences en entrée : c'est elle qui décide, et elle applique déjà les
   * quatre exclusions de `buildLastMessagePreviewTranslations` (hors prisme,
   * langue d'origine, traduction chiffrée, texte inexploitable). Un lecteur dont
   * la carte ne bouge pas recevrait un payload identique à l'octet près.
   */
  readonly onlyIfPreviewCarriesLanguage?: string;
  /**
   * N'émet qu'à CE lecteur, et ne sonde le masquage personnel que pour lui.
   *
   * Les deux bornes ci-dessus tiennent l'INSTANT et la LANGUE ; celle-ci tient
   * l'AUDIENCE, pour la famille d'appelants dont le geste ne change la ligne de
   * liste que de son auteur : un masquage PERSONNEL (« supprimer pour moi »,
   * « effacer l'historique »). Le dernier message GLOBAL n'a pas bougé, donc
   * tous les autres participants recevraient un payload identique à l'octet
   * près — un événement chacun, par geste.
   *
   * Sélectionne par `Participant.userId`, donc un lecteur INSCRIT : les quatre
   * routes de masquage personnel sont montées `allowAnonymous: false`, et les
   * deux tables de masquage sont elles-mêmes scopées `userId`. Un participant
   * sans compte ne peut ni écrire dans l'une ni figurer ici.
   */
  readonly onlyForReaderUserId?: string;
  /**
   * Même borne d'AUDIENCE, par `Participant.id` : c'est l'identité que porte
   * une consommation de vue unique (`MessageStatusEntry.participantId`), et la
   * seule qu'ait un invité de lien partagé. Voir `emitViewOnceConsumedPreview`.
   */
  readonly onlyForReaderParticipantId?: string;
  /** Le message muté : qui l'a masqué ne reçoit rien (#26042), sa ligne n'a pas bougé. `onlyIfLatestIs` à défaut. */
  readonly about?: string;
}

/**
 * Ce que l'aperçu lit : les lecteurs visés et le dernier message. `null` quand
 * l'appelant ne voulait parler QUE d'un message qui n'est plus le dernier —
 * dit avant de lire les membres, qui peuvent être des milliers.
 */
async function readPreviewSources(
  prisma: PreviewPrisma,
  realPrisma: PrismaClient,
  conversationId: string,
  scope: PreviewUpdateScope | undefined,
) {
  const readLatest = () =>
    withOrphanedSenderRepair({ prisma: realPrisma, conversationIds: [conversationId] }, () =>
      prisma.message.findFirst({
        // #9630 — un avis de capture n'est jamais l'aperçu poussé.
        where: withoutCaptureNotices({ conversationId, deletedAt: null }),
        orderBy: { createdAt: 'desc' },
        select: PREVIEW_MESSAGE_SELECT,
      })
    ) as Promise<PreviewMessage | null>;

  const expected = scope?.onlyIfLatestIs;
  const checked = expected == null ? undefined : await readLatest();
  if (expected != null && checked?.id !== expected) return null;

  const [participants, storedLatest] = await Promise.all([
    prisma.participant.findMany({
      where: {
        conversationId,
        ...PARTICIPATION_VIVANTE,
        ...(scope?.onlyForReaderUserId == null ? {} : { userId: scope.onlyForReaderUserId }),
        ...(scope?.onlyForReaderParticipantId == null ? {} : { id: scope.onlyForReaderParticipantId }),
      },
      // `id` is not decoration: it NAMES the personal room of a participant
      // with no `User` row. Selecting `userId` alone did not ignore the
      // fallback identity, it never read it. `user` carries the reader's
      // language preferences — without them there is no Prisme to resolve.
      // Et ce qui décide du PLANCHER d'historique de chaque lecteur : le
      // dernier message global peut précéder l'arrivée de l'un d'eux.
      select: PREVIEW_PARTICIPANT_SELECT,
    }),
    checked === undefined ? readLatest() : checked,
  ]);
  return { participants, storedLatest };
}

/**
 * Fan a `conversation:updated` preview refresh to every active
 * participant's personal user room after a message edit or delete.
 *
 * `MESSAGE_EDITED` / `MESSAGE_DELETED` say that a BUBBLE changed; they never
 * say what the list ROW becomes. Since #19943 a deletion does reach the
 * personal rooms as well — so the participant sitting on the conversation-list
 * screen now learns that the message is gone, and still not that its row's
 * last-message preview changed: the preview is recomputed here and nowhere
 * else. Without this fan-out its row keeps rendering the pre-edit text or the
 * deleted message indefinitely (until a manual reopen triggers a
 * stale-while-revalidate refetch).
 *
 * Les deux canaux ne se remplacent donc pas : l'un porte un FAIT sur un
 * message, l'autre l'état RECALCULÉ de la ligne. Élargir l'audience du premier
 * ne rend pas le second superflu.
 *
 * `broadcastNewMessage` already fans `CONVERSATION_UPDATED` to user rooms
 * on send for exactly this reason; this mirrors it for edit/delete so the
 * three transports (WS + the two REST edit/delete routes) cannot drift.
 *
 * The current latest non-deleted message is recomputed here so the payload
 * is always self-consistent: editing or deleting a NON-latest message emits
 * the unchanged preview, which is an idempotent no-op on clients.
 *
 * Ce dernier message est GLOBAL, et il n'est pas celui de tout le monde :
 * `deletedAt` ne porte que le « supprimer pour tous ». Le masquage PERSONNEL
 * (`UserMessageDeletion`, `UserConversationPreferences.clearHistoryBefore`) vit
 * dans deux tables qu'aucun `deletedAt` ne croise, si bien que ce fan-out
 * repoussait dans la ligne de liste d'un lecteur le message qu'il venait d'en
 * retirer — pendant que `GET /conversations` le lui masquait correctement
 * (`resolveVisibleLastMessages`). `resolvePersonalPreviewOverrides` rend son
 * propre dernier message visible à chaque lecteur concerné, et à eux seuls.
 *
 * Every active participant is reached, accountless ones included — see
 * `participantUserRooms`. This paragraph used to say the opposite ("anonymous
 * participants are skipped, exactly as the send path does"), and it was
 * accurate on both counts: the send path skipped them too. A shared-link guest
 * sitting on the conversation list therefore kept rendering the pre-edit text
 * of a message, or a deleted one, until a manual reopen.
 *
 * Chaque destinataire reçoit SON payload : l'aperçu porte la carte de
 * traductions filtrée à son propre Prisme (`resolveLastMessagePreviewPrism`).
 * Sans ces deux champs, une édition laissait la ligne de liste afficher le
 * texte D'AVANT — le client PRÉFÈRE la traduction hydratée par
 * `GET /conversations` à `lastMessagePreview`, et le serveur périme
 * `Message.translations` dans la même écriture que l'édition sans jamais le
 * dire sur le fil. Le message garde le même id : le client ne peut pas
 * l'inférer.
 *
 * Le troisième appelant n'est pas une mutation humaine : une TRADUCTION qui
 * atterrit (`message:translation`) change la ligne de liste sans changer une
 * ligne de la base côté message. Le serveur écrit `Message.translations`, diffuse
 * la traduction dans la room de CONVERSATION — et s'arrêtait là. Un lecteur sur
 * l'écran de liste garde donc l'aperçu dans la langue de l'expéditeur : au
 * moment de l'envoi la traduction n'existait pas encore, et rien ne repasse
 * ensuite. Le Prisme s'applique « à TOUT le contenu, previews comprises » ;
 * c'était la seule surface où il dépendait de l'ORDRE d'arrivée. Cet appelant
 * passe un `scope` (voir `PreviewUpdateScope`) parce qu'il ne concerne ni tous
 * les destinataires ni tous les instants — contrairement à l'édition.
 *
 * Best-effort side channel — never throws. A failure here must not fail the
 * edit/delete that already succeeded; the optional `onError` hook lets
 * callers log it against the originating request.
 */
export async function emitConversationPreviewUpdate(
  prisma: PreviewPrisma,
  io: PreviewEmitIO | null | undefined,
  conversationId: string,
  updatedByUserId: string,
  onError?: (error: unknown) => void,
  scope?: PreviewUpdateScope,
): Promise<void> {
  if (!io) return;
  try {
    // `prisma` n'est ici qu'un `Pick<PrismaClient, …>` (testabilité) ; le
    // vrai client, dont la réparation a besoin, est ce que chaque appelant de
    // production lui passe réellement — d'où le cast, local à ce module
    // (même motif que `copyAttachments.ts`, #6516).
    const realPrisma = prisma as unknown as PrismaClient;
    const sources = await readPreviewSources(prisma, realPrisma, conversationId, scope);
    if (sources === null) return;
    const { participants, storedLatest } = sources;

    // #12822 — le clair AVANT le Prisme, comme `GET /conversations` : le
    // dernier message et chaque remplaçant personnel ci-dessous. Le chiffré et
    // ses métadonnées ne partent pas : le groupe d'aperçu ne les lit pas.
    const keyring = gatewayKeyring(realPrisma);
    const latest = storedLatest ? await revealAtRest(storedLatest, keyring) : null;

    // La borne du LECTEUR se pose ICI, avant la sonde et avant la boucle, parce
    // qu'elle vaut pour les deux : demander à la base si CHAQUE participant a
    // masqué cet aperçu, alors qu'un seul vient de le faire et qu'on sait
    // lequel, coûterait la question la plus large pour la réponse la plus
    // étroite. Vide ⇒ le lecteur nommé n'est plus participant actif : rien à
    // sonder, rien à émettre.
    const scoped = participants.filter(
      (p) =>
        (scope?.onlyForReaderUserId == null || p.userId === scope.onlyForReaderUserId) &&
        (scope?.onlyForReaderParticipantId == null || p.id === scope.onlyForReaderParticipantId),
    );
    if (scoped.length === 0) return;

    // #20897 — la PORTE avant la FENÊTRE. Cette charge porte le TEXTE du dernier
    // message vers une room PERSONNELLE, et cette lecture-ci n'interrogeait que
    // `PARTICIPATION_VIVANTE` : un porteur de lien MORT — échu, fermé, ligne
    // disparue, révocation en attente — recevait l'aperçu d'après édition comme
    // l'expéditeur. C'est la leçon 275 dans sa forme la plus proche : la chaîne
    // gardée est partie, et l'objet VOISIN l'a emportée, écrit dans la même
    // fonction quelques instructions sous les gardes que #20855 venait d'y poser.
    //
    // La loi est celle de #20896, appliquée par la porte que quatre autres sites
    // partagent — jamais une copie — et elle est PRÉCISE ici : le `select` de
    // l'aperçu porte déjà `shareLinkId`, `joinedAt` et le repli
    // `anonymousSession.shareLinkId` (via `HISTORY_FLOOR_PARTICIPANT_SELECT`),
    // donc une révocation en attente s'y compare à une date LUE, et non à
    // l'aveu qu'on ne l'a pas lue.
    //
    // AVANT le plancher, et l'ordre porte un sens : l'admission dit si ce
    // lecteur a encore une PORTE, le plancher quelle FENÊTRE il a derrière
    // elle. C'est l'ordre d'`attachmentReadVerdict`, et il évite de payer une
    // lecture de plancher par lecteur pour des lecteurs qu'on écarte ensuite.
    // Coût nul quand personne n'est entré par lien : la loi partagée ne lit
    // alors aucun lien (témoin dédié).
    const targets = await withoutDeadShareLinks(prisma, scoped, new Date());
    if (targets.length === 0) return;

    // Le dernier message GLOBAL n'est pas le dernier message de tout le monde :
    // `deletedAt` ne porte que le « supprimer pour tous », et le masquage
    // personnel vit dans deux autres tables. Sans cette carte, un lecteur qui
    // avait retiré ce message de sa propre vue se le voyait repousser dans sa
    // ligne de liste — voir `resolvePersonalPreviewOverrides`. Résolue APRÈS le
    // portillon `onlyIfLatestIs` : le chemin des traductions, le plus fréquenté
    // des trois, abandonne avant d'avoir rien sondé.
    //
    // Le plancher d'historique de chaque lecteur s'y ajoute : un participant
    // ajouté après coup, ou entré par un lien sans historique, ne doit pas voir
    // dans sa ligne de liste un message d'AVANT son arrivée. Lu ici, pas dans la
    // sonde : sa lecture est un contrôle d'accès, qui échoue par destinataire.
    //
    // Fail-closed PAR DESTINATAIRE, jamais en bloc : la lecture des liens
    // n'apprend rien sur un lecteur dont le plancher se rend sans elle (admin,
    // octroi par date, droit figé, aucune participation par lien). Abandonner
    // l'émission entière le privait d'un aperçu que la panne ne rendait pas
    // incertain — et lui SERVIR l'aperçu global sans son plancher aurait été
    // pire. Seul celui dont le LIEN décidait sort de l'émission.
    const { floors, unreadable } = await loadHistoryFloorsForOrFail(prisma, targets);
    const floorByParticipant = new Map(targets.map((p, index) => [p.id, floors[index]]));
    const served = targets.filter((_, index) => !unreadable.has(index));
    if (served.length === 0) return;

    const about = scope?.about ?? scope?.onlyIfLatestIs;
    const maskedAbout = about === undefined
      ? new Set<string>()
      : await loadMaskedReaders(prisma, about).catch((error: unknown) => { onError?.(error); return null; });
    const storedOverrides = await resolvePersonalPreviewOverrides<PreviewMessage>(prisma, {
      conversationId,
      latest,
      readers: served.map((p) => ({
        participantId: p.id,
        userId: p.userId,
        historyFloor: floorByParticipant.get(p.id) ?? null,
      })),
      select: PREVIEW_MESSAGE_SELECT,
    });
    const overrides = new Map(
      await Promise.all(
        [...(storedOverrides ?? [])].map(async ([participantId, own]) => [participantId, own ? await revealAtRest(own, keyring) : null] as const),
      ),
    );

    // La moitié du payload qui dépend du message, donc du LECTEUR dès qu'il en
    // a masqué un. `location` y appartient aussi, mais elle sort du groupe
    // d'aperçu (`resolveLastMessagePreviewGroup`), sous la même protection que
    // le texte : servir la position du message global à qui ne le voit pas
    // placerait une épingle sous un aperçu qui parle d'autre chose.
    const messagePayloadFor = (message: PreviewMessage | null) => {
      return {
        // Chaîne ISO — voir `toIsoOrNull`. `null` reste une VALEUR ici : c'est
        // ainsi que ce chemin dit « ce lecteur n'a plus aucun message visible ».
        lastMessageAt: toIsoOrNull(message?.createdAt),
        lastMessageId: message?.id ?? null,
        // `lastMessagePreview` n'est PAS ici : il sort de
        // `resolveLastMessagePreviewPrism` avec le reste de la paire, plafonné
        // comme elle.
        senderId: message?.senderId ?? null,
      };
    };

    const basePayload = {
      conversationId,
      // `updatedBy` is REQUIRED by ConversationUpdatedEventData — the User.id of
      // whoever triggered this edit/delete. Distinct from `senderId` (the
      // Participant.id of the current latest message's author): the actor and
      // the last-message author differ whenever a non-latest message is edited,
      // or the latest message is deleted leaving an earlier one on top. Mirrors
      // the send path in MeeshySocketIOManager, which always fills this field.
      updatedBy: { id: updatedByUserId },
      updatedAt: new Date().toISOString(),
      // Tout ce que CETTE unité émet est un recalcul depuis l'état courant de
      // la base — c'est sa définition même (`message.findFirst` juste au-dessus,
      // plus la sonde de masquage personnel). Un tel aperçu peut légitimement
      // RECULER dans le temps : supprimer le dernier message pour tous fait
      // redescendre la ligne sur le précédent, et un lecteur qui masque son
      // dernier message visible se voit servir un remplaçant plus ancien par
      // construction. La garde monotone des clients jette ce cas — elle ne peut
      // pas le distinguer d'une diffusion arrivée dans le désordre, qui recule
      // elle aussi. Ce drapeau est la seule chose qui les sépare, et seul
      // l'émetteur peut le dire.
      //
      // Les émetteurs message-driven (`MessageHandler`, `MeeshySocketIOManager`)
      // ne le posent PAS : ce sont exactement ceux que la garde protège.
      previewRecalculated: true,
    };

    // Un payload PAR destinataire : la carte d'aperçu est filtrée au prisme du
    // lecteur, donc deux participants de langues différentes n'ont pas la même.
    // La boucle par participant existait déjà — elle envoyait le même objet à
    // tout le monde.
    const wantedLanguage = scope?.onlyIfPreviewCarriesLanguage?.toLowerCase();

    // #7594 — la vue unique déjà OUVERTE, par lecteur : chaque destinataire
    // reçoit sa propre room, donc sa propre valeur. Une lecture pour tous.
    const ownMessageOf = (participantId: string) =>
      overrides.has(participantId) ? overrides.get(participantId) ?? null : latest;
    const consumed = await loadViewOnceConsumptions(
      prisma,
      served.flatMap((p) => {
        const own = ownMessageOf(p.id);
        return own?.isViewOnce ? [{ messageId: own.id, participantId: p.id }] : [];
      }),
      onError,
    );

    // #8686 — une réponse meurt, pour son lecteur, avec ce qu'elle cite (#8630) :
    // sa ligne part « expirée », comme `GET /conversations` la sert. Une lecture
    // par message cité distinct ; aucune pour une page sans réponse.
    const quoting = new Map(
      served.flatMap((p) => {
        const own = ownMessageOf(p.id);
        return own?.replyToId ? [[own.id, own.replyToId] as const] : [];
      }),
    );
    const quotedDeaths = new Map(
      await Promise.all(
        [...quoting].map(async ([messageId, replyToId]) => [messageId, await loadSealedQuoteAudience(prisma, { id: replyToId }, null)] as const),
      ),
    );

    // #18380 — un lecteur qui LÈVE ne coûte que ce lecteur. Les deux `continue`
    // deviennent un `null` rendu : le site unique les traite comme « rien à
    // envoyer à celui-ci », ce qu'ils ont toujours voulu dire.
    const readerDeadlines = await loadPreviewReaderDeadlines(
      prisma,
      served.flatMap((p) => {
        const own = ownMessageOf(p.id);
        return own ? [{ participantId: p.id, message: own }] : [];
      }),
      onError,
    );

    emitConversationUpdatedPerReader(
      io,
      participantUserRoomTargets(served),
      (participant) => {
        // Masque illisible, ou message muté qu'il a masqué : rien ne part vers ce compte.
        if (participant.userId !== null && (storedOverrides === null || maskedAbout === null || maskedAbout.has(participant.userId))) return null;
        // Un invité n'a pas de masque, mais il a un plancher : sonde tombée, l'aperçu global est précisément ce qu'il
        // n'a pas le droit de lire. Rien plutôt que l'interdit — sa ligne garde l'état que le REST lui a servi.
        const floor = floorByParticipant.get(participant.id) ?? null;
        const latestBelowFloor = floor !== null && latest !== null && latest.createdAt < floor;
        if (latestBelowFloor && !overrides.has(participant.id)) return null;

        // `has`, jamais `get() ?? latest` : une entrée qui vaut `null` dit « cette
        // personne n'a plus AUCUN message visible ici », ce qu'un repli sur
        // l'aperçu global rendrait exactement à l'envers.
        const own = ownMessageOf(participant.id);
        // #18556 — échéances illisibles : l'aperçu d'un éphémère par lecteur
        // ne part pas, sa ligne garde l'état que le REST lui a servi.
        if (readerDeadlines === null && own !== null && hasPerReaderEphemeralDeadline(own)) return null;
        const group = resolveLastMessagePreviewGroup(participant, own, new Date(), {
          viewOnceConsumed: own !== null && consumed.has(viewOnceConsumptionKey({ messageId: own.id, participantId: participant.id })),
          quotedDeathAt: own ? quotedDeathFor(quotedDeaths.get(own.id), participant) : null,
          servedExpiresAt: readerDeadlines?.get(participant.id) ?? null,
        });
        if (wantedLanguage != null && !carriesLanguage(group.lastMessageTranslations, wantedLanguage)) return null;
        return {
          ...basePayload,
          ...messagePayloadFor(own),
          ...group,
        };
      },
      (error) => onError?.(error),
    );
  } catch (error) {
    onError?.(error);
  }
}

export interface ViewOnceConsumedPreviewParams {
  readonly conversationId: string;
  /** Le message à vue unique que ce lecteur vient d'ouvrir. */
  readonly messageId: string;
  /** Le `Participant.id` du lecteur — celui de `recordViewOnceConsumption`. */
  readonly readerParticipantId: string;
  /** `updatedBy.id` : le `User.id` du lecteur, ou son `Participant.id` s'il n'a pas de compte. */
  readonly actorUserId: string;
}

/**
 * L'émission CIBLÉE qui suit une consommation de vue unique (#7594) : la ligne
 * de liste du SEUL lecteur qui vient d'ouvrir passe à « 👁 Ouvert »
 * (`lastMessageViewOnceConsumed: true`, relu dans la base).
 *
 * À appeler par `POST …/messages/:messageId/consume` APRÈS
 * `recordViewOnceConsumption`, quand elle rend `firstConsumption: true`. Rien
 * ne part si le message n'est plus le dernier de la conversation (la ligne ne
 * le décrit plus), ni vers les autres participants : pour eux rien n'a changé.
 * Best-effort comme `emitConversationPreviewUpdate` — ne lève jamais.
 */
export async function emitViewOnceConsumedPreview(
  prisma: PreviewPrisma,
  io: PreviewEmitIO | null | undefined,
  params: ViewOnceConsumedPreviewParams,
  onError?: (error: unknown) => void,
): Promise<void> {
  await emitConversationPreviewUpdate(prisma, io, params.conversationId, params.actorUserId, onError, {
    onlyIfLatestIs: params.messageId,
    onlyForReaderParticipantId: params.readerParticipantId,
  });
}

function carriesLanguage(map: Record<string, string> | null, wantedLowercase: string): boolean {
  if (!map) return false;
  return Object.keys(map).some((lang) => lang.toLowerCase() === wantedLowercase);
}
