import { SERVED_MESSAGE_LIFETIME_SELECT, withinMessageLifetime } from '@meeshy/shared/utils/message-lifetime';
import type { FastifyInstance } from 'fastify';
import { withServedEditAttribution, type EditAttributionReader } from '@meeshy/shared/utils/message-edit-attribution';
import { servedClientMessageId } from '../../services/messaging/clientMessageIdOwnership';
import { Prisma } from '@meeshy/shared/prisma/client';
import { attachmentSocketSelect, MESSAGE_ATTACHMENT_ORDER } from '../../services/attachments/attachmentIncludes';
import { messageSenderUserSelect } from '../conversations/utils/message-sender-select';
import { serializeAttachmentForSocket } from '../../socketio/serializeAttachmentForSocket';
import { signReaderAttachmentsIn } from '../../services/attachments/signedAttachmentUrls';
import { readerFileUrlSignerFromEnv, type ReaderFileUrlSigner } from '../../services/attachments/readerFileSignature';
import { transformTranslationsToArray, type MessageTranslationJSON } from '../../utils/translation-transformer';
import { messageAttachmentSchema, messageTranslationSchema, sharedPlaceResponseSchema } from '@meeshy/shared/types/api-schemas';
import { hoistLocationOnto } from '../../services/location/sharedPlace';
import { loadWithdrawnCitations, servePostReplyCitation } from '../../services/messaging/servedPostReply';
import { MESSAGE_PROTECTION_SELECT } from '../conversations/messages-list-query';
import { logger } from '../../utils/logger';
import { loadPersonalHistoryHidingByConversation, NO_PERSONAL_HIDING } from '../../services/personalHistoryFilter';
import { mayBeCaptureNotice, unservedCaptureNoticeIdsAmong } from '../../services/messaging/captureNoticeVisibility';
import type { CursorKey, SyncCursor } from './cursor';
import { encodeSyncCursor } from './cursor';
import type { SyncIdentity } from './identity';
import { resolveSyncMembership } from './membership';
import { trimToByteBudget, SYNC_MAX_PAGE_BYTES } from './budget';
import { makeSyncCollectionSchema, type SyncCollectionResult } from './schema-shared';
import { servedLinkMetadata } from '../../services/messaging/linkTrackingAuthor';
import { withNoticeUsernames } from '../../services/messaging/noticeUsernames';
import { withCallSummaryParticipantNames } from '../../services/calls/callSummaryParticipantNames';
import { selectForFields, restrictFields, isFieldServed, type ColumnPlan, type FieldSet } from '../../utils/sparse-fieldset';
import { loadReaderReactionsByMessage } from '../conversations/messages-reader-reactions';
import { withOrphanedSenderRepair } from '../../services/messaging/withOrphanedSenderRepair';
import { loadViewOnceReaderStates, projectViewOnceForReader } from '../../services/messaging/viewOnceAudience';
import { AT_REST_MESSAGE_SELECT, revealAtRestRows } from '../../services/messaging/serverAtRest';
import {
  keepAliveForReaderAcrossConversations,
  withInheritedExpiry,
} from '../../services/messaging/quoteCascade';
import { mapMessageProtectionFields } from '../conversations/messageProtectionProjection';
import type { EphemeralReaderResolution } from '../conversations/ephemeralReaderDeadlines';
import { gatewayKeyring } from '../../services/messaging/atRestTranslationSource';
import { withoutBornMaskedQuotes } from '../../services/messaging/bornMaskedLines';
import { withoutQuotesBelowFloor } from '../../services/messaging/quoteHistoryFloor';

/**
 * Collection `messages` de `/sync` — extrait tel quel de `routes/sync.ts`
 * (issue #4171, critère 5g). Seule l'appartenance + plancher d'historique a
 * bougé (déléguée à `resolveSyncMembership`, § `routes/sync/membership.ts`) ;
 * le reste — select rendable, sérialisation, budget d'octets, keyset,
 * masquage personnel — est INCHANGÉ.
 */

type DeletedRef = { id: string; conversationId: string; deletedAt: Date };

/**
 * Ce que le client DOIT recevoir pour pouvoir écrire une ligne rendable dans sa
 * base locale.
 *
 * Le select de `/sync` s'est longtemps limité à six champs (`id`,
 * `conversationId`, `senderId`, `content`, `createdAt`, `updatedAt`). Un client
 * qui appliquerait `added`/`modified` sur cette base écrirait des lignes qu'il
 * ne peut pas afficher : sans `translations` ni `originalLanguage`, la
 * résolution du Prisme Linguistique n'a RIEN à résoudre et le message
 * s'affiche dans la langue de l'expéditeur ; sans `attachments`, la bulle perd
 * sa pièce jointe ; sans `clientMessageId`, la réconciliation optimiste ne peut
 * pas apparier sa ligne et duplique la bulle.
 *
 * Cette liste est le contrat, et le témoin de forme l'oppose au select réel :
 * une projection amaigrie pour économiser de la bande passante doit d'abord
 * faire rougir un test plutôt que rendre le rattrapage inapplicable en silence.
 *
 * LE BLOC DE PROTECTION — les SIX champs de `MESSAGE_PROTECTION_SELECT`
 * (`routes/conversations/messages-list-query.ts:195`), et non trois d'entre
 * eux (travail `rich`, 2026-09-06 ; complété en revue le même jour). Sans
 * eux, un message rattrapé par `/sync` arrivait sans l'annonce de sa
 * protection — le client ne pouvait masquer ni son texte ni son lieu
 * (famille cycle 124 du § Prisme). Le bloc a une SOURCE UNIQUE depuis #4885,
 * qui l'a posée après avoir mesuré la même absence sur la recherche : « toute
 * route qui sert `Message.content` doit ce bloc, ou dire pourquoi non ».
 * `/sync` sert `content` : elle le doit ENTIER. En servir trois sixièmes
 * laisserait le trou que `api-schemas/message.ts:358-364` documente déjà —
 * un client qui lit le BITFIELD `effectFlags` plutôt que les trois colonnes
 * rend une ligne protégée comme une ligne ordinaire.
 *
 * `location` n'y figure PAS : ce n'est pas une colonne (elle DÉRIVE de
 * `metadata` par `hoistLocationOnto`, déjà dans cette liste).
 */
export const SYNC_MESSAGE_RENDERABLE_KEYS = [
  'id',
  'conversationId',
  'senderId',
  'content',
  'clientMessageId',
  'originalLanguage',
  'translations',
  'messageType',
  'metadata',
  'isEdited',
  'editedAt',
  'replyToId',
  'reactionSummary',
  'reactionCount',
  'attachments',
  'sender',
  'createdAt',
  'updatedAt',
  ...(Object.keys(MESSAGE_PROTECTION_SELECT) as (keyof typeof MESSAGE_PROTECTION_SELECT)[]),
  // #12822 — une ligne scellée au repos qu'aucune clé n'ouvre se DIT chiffrée.
  'isEncrypted',
  'encryptionMode',
] as const;

/**
 * Projection du stream `changed`. `Prisma.validator` fait échouer le BUILD sur
 * un nom de champ périmé, là où un objet nu échouerait à l'exécution.
 *
 * `attachments` et le bloc `user` de l'expéditeur reprennent les formes
 * canoniques du dépôt (`attachmentSocketSelect`, `messageSenderUserSelect`)
 * plutôt que d'en recopier une variante — c'est exactement la dérive que
 * `attachmentIncludes.ts` documente en tête de fichier.
 */
export const syncMessageSelect = Prisma.validator<Prisma.MessageSelect>()({
  id: true,
  conversationId: true,
  senderId: true,
  content: true,
  clientMessageId: true,
  originalLanguage: true,
  translations: true,
  messageType: true,
  messageSource: true,
  origin: true,
  metadata: true,
  isEdited: true,
  editedAt: true,
  // #11375 — l'auteur d'une modification faite par un modérateur : LU, jamais
  // servi brut — `serializeSyncMessage` le projette par lecteur.
  thirdPartyEditorId: true,
  thirdPartyEditorRole: true,
  replyToId: true,
  reactionSummary: true,
  reactionCount: true,
  validatedMentions: true,
  createdAt: true,
  updatedAt: true,
  // Le bloc de protection ENTIER, depuis sa source unique — jamais recopié
  // (#4885 : c'est la recopie à la main qui avait laissé la recherche servir
  // un message à vue unique comme un message ordinaire).
  ...MESSAGE_PROTECTION_SELECT,
  // #11269 — lue pour la projection par lecteur, jamais servie.
  viewOnceBurnedAt: true,
  // #11381, #12822 — le chiffré au repos est LU pour que la passerelle ouvre un
  // message `server`/`hybrid` et ses traductions (`revealAtRestRows`) ; il ne
  // sort pas (`syncMessageSchema` ne déclare ni `encryptedContent` ni
  // `encryptionMetadata`, et l'ouverture les vide). Sans lui, la bulle d'un
  // client rattrapé se vidait (`content: ''`).
  ...AT_REST_MESSAGE_SELECT,
  // #7014 — `attachmentSocketSelect`, jamais `attachmentMediaSelect` : cette
  // ligne part chez `serializeAttachmentForSocket` (plus bas dans ce fichier),
  // désormais FAIL-CLOSED sur l'absence de drapeau. Or `attachmentMediaSelect`
  // est délibérément SANS protection (« No consumption-tracking, no security
  // flags »), si bien que TOUTE pièce servie par le delta-sync ressortait
  // masquée — pour tout le monde, alors qu'aucune ne l'est. Un fail-closed
  // protège des fuites ; il ne protège pas de l'oubli d'alimenter la garde, et
  // transforme alors l'oubli en panne totale.
  attachments: { select: attachmentSocketSelect, orderBy: MESSAGE_ATTACHMENT_ORDER },
  sender: {
    select: {
      id: true,
      userId: true,
      displayName: true,
      avatar: true,
      type: true,
      role: true,
      language: true,
      user: { select: messageSenderUserSelect },
    },
  },
});

type SyncMessage = Prisma.MessageGetPayload<{ select: typeof syncMessageSelect }>;

/**
 * Ce que `?fields=messages.…` peut nommer (#4173).
 *
 * Le vocabulaire est FERMÉ et se lit MÉCANIQUEMENT depuis `syncMessageSelect` :
 * une clé ajoutée au select devient demandable le même jour, et aucune clé
 * demandable ne peut désigner une colonne que le select ne déclare pas — c'est
 * ce que `selectForFields` garantit en PROJETANT le littéral plutôt qu'en
 * recomposant un `select` neuf.
 */
export const SYNC_MESSAGE_SERVED_FIELDS = Object.keys(syncMessageSelect) as readonly string[];

/**
 * Les colonnes ÉPINGLÉES de `messages`, et ce que chacune tient.
 *
 * Aucune n'est là pour le confort du client : ce sont les quatre colonnes dont
 * la MÉCANIQUE de la page dépend, et qu'un `?fields=` ne peut donc pas retirer
 * sans casser le rattrapage lui-même.
 *
 * - `id` + `updatedAt` — la position keyset `(updatedAt, id)` d'où repart le
 *   curseur. Sans elles, `nextCursor` désignerait une position que la page n'a
 *   pas ; le rattrapage ne progresserait plus.
 * - `createdAt` — le partage `added` / `modified`, décidé ligne à ligne par
 *   comparaison au watermark. Une ligne sans elle tomberait toujours du même
 *   côté.
 * - `conversationId` — le masquage PERSONNEL (`clear-history`,
 *   `delete-for-me`) se résout par conversation. Une garde qui dépendrait d'un
 *   paramètre d'appelant n'en serait plus une : l'omettre lèverait le masquage.
 */
// `messageSource`, `messageType`, `expiresAt` : la marque d'un avis de capture
// (#9629), lue pour le CLASSER, jamais servie hors projection — sans elle, toute
// ligne projetée partirait au classement.
// #11269 — `viewOnceBurnedAt` aussi : la projection par lecteur retient tout
// d'une vue unique purgée, quelle que soit la projection demandée. Lue, jamais
// servie (`syncMessageSchema` ne la déclare pas).
// #16586 — `ephemeralDuration`, `effectFlags` et `replyToId` aussi, et pour la
// même raison que les deux précédentes : la COUPURE DE SERVICE par lecteur de
// l'éphémère (`keepAliveForReaderAcrossConversations`) décide si la ligne a le
// droit de partir, et elle doit pouvoir décider QUELLE QUE SOIT la projection
// demandée. Sans les deux premières, `hasPerReaderEphemeralDeadline` rend faux
// sur une ligne qui PORTE une flamme et la coupure ne s'applique pas ; sans
// `replyToId`, la coupure de CITATION (#8630) ne peut pas remonter la chaîne et
// une réponse survivrait à ce qu'elle cite. Lues pour la MÉCANIQUE, jamais
// servies hors projection (`servedPinnedFor` est inchangé).
// #19960 — `senderId` rejoint les ÉPINGLÉES parce qu'il est devenu MATIÈRE DE
// GARDE : `servedClientMessageId` compare l'expéditeur au lecteur. Sans lui,
// `?fields=messages.clientMessageId` — un jeton VALIDE du vocabulaire — le
// laissait `undefined`, et la comparaison rendait `null` À L'AUTEUR, sur sa
// propre clé : la garde échouait FERMÉE et désactivait en silence la seule
// chose pour laquelle le champ existe. `sparse-fieldset.ts` l'écrit comme une
// loi — « une garde de confidentialité ne doit jamais dépendre d'un paramètre
// d'appelant » — et c'est elle qu'on applique ici.
// #26334 — les trois colonnes de la DURÉE DE VIE aussi : l'échéance se sert PAR
// LECTEUR (`lifetimeDeadlineView`), et `?fields=messages.lifetimeEndsAt` seul
// sortait la colonne brute, qui dit à l'auteur quand l'autre a reçu.
const SYNC_MESSAGE_PINNED = [
  'id', 'conversationId', 'senderId', 'createdAt', 'updatedAt', 'messageSource', 'messageType', 'expiresAt',
  'viewOnceBurnedAt', 'ephemeralDuration', 'effectFlags', 'replyToId',
  ...(Object.keys(SERVED_MESSAGE_LIFETIME_SELECT) as (keyof typeof SERVED_MESSAGE_LIFETIME_SELECT)[]),
] as const;

/**
 * Les SIX colonnes de `MESSAGE_PROTECTION_SELECT`, relevées mécaniquement
 * depuis sa source unique — jamais recopiées (revue du travail `rich`,
 * 2026-09-06, défaut §3 : « `?fields=…content` sert `content` SANS le bloc de
 * protection »).
 */
const PROTECTION_KEYS = Object.keys(MESSAGE_PROTECTION_SELECT) as ReadonlyArray<
  keyof typeof syncMessageSelect & string
>;

/** #12822 — ce que l'ouverture au repos lit, quand `content` ou `translations` est servi. */
const AT_REST_KEYS = ['isEncrypted', 'encryptionMode', 'encryptedContent', 'encryptionMetadata'] as const;

/** Ce qui DIT, sur le fil, qu'une ligne servie reste scellée. */
const AT_REST_SERVED_KEYS = ['isEncrypted', 'encryptionMode'] as const;

/**
 * Le `select` que `?fields=messages.content` doit charger.
 *
 * `content` seul ne suffit pas à décider si la ligne peut être RENDUE : la
 * règle #4885 (« toute route qui sert `Message.content` doit le bloc de
 * protection ») porte sur ce que la route SERT, pas sur ce qu'un `?fields=`
 * nomme explicitement — un appelant qui demande `content` sans savoir que la
 * protection existe ne peut pas la nommer à sa place. Charger les six colonnes
 * dès que `content` est demandé est donc la SEULE lecture qui tient la règle :
 * l'alternative (répondre 400 à une projection qui omet la protection) reste
 * ouverte comme décision produit, jamais tranchée en silence ici.
 */
export const syncMessagePlan: ColumnPlan<typeof syncMessageSelect> = {
  full: syncMessageSelect,
  pinned: [...SYNC_MESSAGE_PINNED],
  columns: {
    content: ['content', ...PROTECTION_KEYS, ...AT_REST_KEYS],
    translations: ['translations', ...AT_REST_KEYS],
    // #9600 — une pièce servie se signe sur la nature de son message : sans le
    // bloc chargé, `?fields=messages.attachments` signerait toute pièce,
    // ordinaire comprise (fail-closed), et ses caches clients changeraient
    // d'adresse à chaque pas.
    attachments: ['attachments', ...PROTECTION_KEYS],
    // #10286 — la carte de liens suivis ne se sert que si l'expéditeur est un
    // compte inscrit : sans lui chargé, `servedLinkMetadata` la retiendrait
    // aussi aux messages des inscrits (fail-closed). Lu, pas servi.
    metadata: ['metadata', 'sender'],
  },
};

/**
 * Ce qui survit à la projection dans la ligne SERVIE.
 *
 * `id` et `conversationId` seulement — deux clés de ROUTAGE, sans lesquelles le
 * client ne sait ni quelle bulle il écrit ni dans quel fil. Les deux horloges
 * épinglées au `select` n'y figurent pas : elles servent la MÉCANIQUE de la
 * page (keyset, partage added/modified), pas le client, et les servir sans
 * qu'il les demande serait rendre la projection décorative sur les deux champs
 * les plus fréquents d'une ligne de rattrapage.
 */
const SYNC_MESSAGE_SERVED_PINNED = ['id', 'conversationId'] as const;

/**
 * Le bloc de protection accompagne `content`, à la SERVIE comme au `select`
 * (revue du travail `rich`, 2026-09-06, défaut §3). Sans cette seconde moitié,
 * `syncMessagePlan.columns` aurait chargé les six colonnes en base pour rien :
 * `restrictFields` les aurait aussitôt retirées de la réponse, puisqu'elles ne
 * figurent pas dans le `?fields=` demandé par l'appelant. Les deux passes du
 * même geste doivent donc s'accorder sur la MÊME condition — `content` est-il
 * servi ?
 */
function servedPinnedFor(fields: FieldSet): readonly string[] {
  const contentServi = fields === null || fields.has('content');
  return contentServi ? [...SYNC_MESSAGE_SERVED_PINNED, ...PROTECTION_KEYS, ...AT_REST_SERVED_KEYS] : SYNC_MESSAGE_SERVED_PINNED;
}

type SyncMessageReader = {
  readonly readerParticipantId: string | undefined;
  readonly signer: ReaderFileUrlSigner | null;
  readonly editReader: EditAttributionReader | undefined;
  readonly ephemeralReader: EphemeralReaderResolution | undefined;
  readonly readsDeadline: boolean;
};

/**
 * Ce que la ligne Prisma devient sur le fil.
 *
 * Deux champs du `select` ne portent PAS, en base, la forme que les clients
 * décodent — et aucun des deux n'est une particularité de `/sync` : ce sont les
 * deux transformations que tout transport de message applique déjà, ici
 * réemployées plutôt que recopiées.
 *
 * 1. **`translations` est une CARTE en base** (`Json?`, « map: langue →
 *    données ») et un TABLEAU dans le contrat. `transformTranslationsToArray`
 *    est le sérialiseur du dépôt pour ce passage — le même que la liste de
 *    messages, l'édition, la suppression et le chemin ZMQ.
 *
 * 2. **`attachments[].reactions` est la relation BRUTE** (`{emoji,
 *    participantId}`) que `attachmentMediaSelect` charge, quand le contrat de
 *    fil est `reactionSummary` + `currentUserReactions`.
 *    `serializeAttachmentForSocket` miroite exactement ce select et fait
 *    l'agrégation.
 *
 * `readerParticipantId` est l'id du lecteur DANS CETTE conversation, et pas un
 * id global : `Participant` est une ligne par conversation.
 */
function serializeSyncMessage(message: SyncMessage, reader: SyncMessageReader): Record<string, unknown> {
  const { readerParticipantId, signer, editReader, ephemeralReader, readsDeadline } = reader;
  // `translations` et `attachments` sont des colonnes PROJETABLES depuis
  // #4173 : une projection qui ne les nomme pas les laisse absentes de la
  // ligne. Les deux transformations ne s'appliquent donc qu'à ce qui est là —
  // et un champ absent reste ABSENT de la charge, jamais reconstruit en tableau
  // vide, qui affirmerait « ce message n'a ni traduction ni pièce jointe ».
  const brut = message as Partial<SyncMessage>;
  return {
    // #11375 — les colonnes de l'éditeur tiers ne partent jamais brutes ; lues
    // (profil par défaut), elles se servent PAR LECTEUR, sinon rien ne part.
    ...(brut.thirdPartyEditorId === undefined ? message : withServedEditAttribution(message, editReader)),
    // #16586 — `expiresAt` n'est PAS la colonne, pour un éphémère : elle porte
    // l'heure INTERNE de destruction (#7451), qui vaut le plafond de rétention
    // de sept jours tant que personne n'a reçu. Ce qui se sert est l'échéance
    // du LECTEUR, et la projection partagée est la seule à la savoir dire.
    // Appliquée AVANT `restrictFields` : une projection qui ne sert pas le bloc
    // de protection le retire ensuite, comme avant ce lot.
    //
    // #26334 — et TOUJOURS appliquée : l'échéance d'éphémère comme celle de la
    // durée de vie se nomment seules (`?fields=messages.expiresAt`), et une
    // colonne sautée par la projection partait brute. Tout ce qu'elle lit est épinglé.
    ...mapMessageProtectionFields(message, ephemeralReader, readsDeadline),
    ...(brut.translations === undefined
      ? {}
      : {
          translations: transformTranslationsToArray(
            message.id,
            brut.translations as unknown as Record<string, MessageTranslationJSON> | null,
          ),
        }),
    // #19960 — la clé d'idempotence appartient à son AUTEUR : servie à lui
    // seul, comme le chemin socket la retire des pairs
    // (`stripClientMessageId`, #16689). Le `...message` ci-dessus la portait
    // brute à tout abonné du delta.
    //
    // La clé absente du `select` reste ABSENTE — c'est une colonne projetable,
    // et la masquer en `null` affirmerait que le message n'en a pas. Sur le
    // profil par défaut elle est toujours chargée, donc un pair reçoit bien un
    // `null` EXPLICITE : cette branche ne sert que les projections éparses qui
    // ne la nomment pas.
    ...(brut.clientMessageId === undefined ? {} : {
      clientMessageId: servedClientMessageId({
        clientMessageId: brut.clientMessageId,
        senderParticipantId: brut.senderId,
        readerParticipantId,
      }),
    }),
    ...(brut.metadata === undefined ? {} : { metadata: servedLinkMetadata(brut.metadata, brut.sender) }),
    ...(brut.attachments === undefined
      ? {}
      : {
          // #9600 — l'adresse d'une pièce protégée est celle de CE lecteur.
          attachments: signReaderAttachmentsIn(
            brut.attachments.map((attachment) => serializeAttachmentForSocket(attachment, readerParticipantId)),
            { message: brut, readerParticipantId, signer },
          ),
        }),
  };
}

/**
 * Le message tel qu'il part — composé depuis les schémas canoniques du dépôt,
 * jamais depuis une variante recopiée. Les clés sont relevées mécaniquement
 * depuis `syncMessageSelect` ; seules les FEUILLES reprennent les schémas
 * partagés.
 */
const syncMessageSchema = {
  type: 'object',
  properties: {
    id: { type: 'string' },
    conversationId: { type: 'string' },
    senderId: { type: 'string', nullable: true },
    content: { type: 'string' },
    clientMessageId: { type: 'string', nullable: true },
    originalLanguage: { type: 'string' },
    translations: { type: 'array', items: messageTranslationSchema },
    messageType: { type: 'string' },
    messageSource: { type: 'string' },
    // #21294 — l'origine du texte ; non déclarée, fast-json-stringify la retirait.
    origin: { type: 'string', nullable: true },
    // `additionalProperties: true` — sans lui, fast-json-stringify vide le
    // contenu de l'objet en SILENCE (même piège que `messageSchema.metadata`).
    metadata: { type: 'object', nullable: true, additionalProperties: true },
    isEdited: { type: 'boolean' },
    editedAt: { type: 'string', format: 'date-time', nullable: true },
    editedById: { type: 'string', nullable: true },
    editedByRole: { type: 'string', nullable: true },
    replyToId: { type: 'string', nullable: true },
    reactionSummary: { type: 'object', nullable: true, additionalProperties: true },
    reactionCount: { type: 'integer' },
    // #7936 — MES emojis sur ce message, servis avec `reactionSummary` : sans
    // eux le delta dit « combien » sans « qui », et « ma réaction » se devine.
    currentUserReactions: { type: 'array', items: { type: 'string' } },
    validatedMentions: { type: 'array', items: { type: 'string' } },
    // Les SEPT champs de `MESSAGE_PROTECTION_SELECT`, aux types que le schéma
    // partagé leur donne (`api-schemas/message.ts`) : un champ chargé mais non
    // DÉCLARÉ est strippé en silence par fast-json-stringify — c'est exactement
    // ce que ce fichier documente déjà pour `metadata`, et ce que #4885 a mesuré
    // pour `effectFlags`.
    //
    // SEPT, et non six : ce commentaire COMPTAIT, et son compte était faux
    // (#16586). `ephemeralDuration` était chargé (`syncMessagePlan.columns.content`),
    // SERVI par `servedPinnedFor`, DÉCLARÉ nulle part — donc strippé à chaque
    // ligne. C'est le seul champ dont les trois clients dérivent leur décompte
    // local (#7451), et le témoin de `sync-sparse-fieldset.test.ts` affirmait sur
    // place qu'« un client qui reçoit une ligne sans elle ne sait pas que le
    // message décompte » : il assertait le `select`, jamais la valeur SERVIE.
    isViewOnce: { type: 'boolean' },
    maxViewOnceCount: { type: 'number', nullable: true },
    viewOnceCount: { type: 'number' },
    // #12822 — une ligne qu'aucune clé n'ouvre sort `content: ''` ET `isEncrypted: true` :
    // le client y dit « Message chiffré » au lieu de vider la bulle.
    isEncrypted: { type: 'boolean' },
    encryptionMode: { type: 'string', nullable: true },
    // #7578 — l'état PAR LECTEUR d'une vue unique (`projectViewOnceForReader`).
    consumedByMe: { type: 'boolean' },
    isFullyConsumed: { type: 'boolean' },
    isBlurred: { type: 'boolean' },
    effectFlags: { type: 'number' },
    expiresAt: { type: 'string', format: 'date-time', nullable: true },
    ephemeralDuration: { type: 'integer', nullable: true },
    lifetimeSeconds: { type: 'integer', nullable: true },
    lifetimeEndsAt: { type: 'string', format: 'date-time', nullable: true },
    location: {
      ...sharedPlaceResponseSchema,
      description: 'Lieu partagé — hissé depuis metadata.location par hoistLocationOnto, la même projection que messages-list',
    },
    attachments: { type: 'array', items: messageAttachmentSchema },
    sender: {
      type: 'object',
      nullable: true,
      properties: {
        id: { type: 'string' },
        userId: { type: 'string', nullable: true },
        displayName: { type: 'string', nullable: true },
        avatar: { type: 'string', nullable: true },
        type: { type: 'string' },
        role: { type: 'string', nullable: true },
        language: { type: 'string', nullable: true },
        user: {
          type: 'object',
          nullable: true,
          properties: {
            id: { type: 'string' },
            username: { type: 'string' },
            displayName: { type: 'string', nullable: true },
            avatar: { type: 'string', nullable: true },
          },
        },
      },
    },
    createdAt: { type: 'string', format: 'date-time' },
    updatedAt: { type: 'string', format: 'date-time' },
  },
} as const;

export const syncMessageCollectionSchema = makeSyncCollectionSchema(syncMessageSchema);

/**
 * Le stream des disparitions PERSONNELLES — `UserMessageDeletion`, c'est-à-dire
 * « supprimer pour moi ».
 *
 * Pourquoi un TROISIÈME stream et pas un `where` de plus. Le stream `changed`
 * applique déjà le masquage : un message masqué en est simplement RETIRÉ. Or un
 * retrait ne dit rien. Le client qui détient déjà la bulle ne re-lit pas la
 * fenêtre où elle n'apparaît plus ; il ne la re-lit jamais, et la bulle reste.
 *
 * Deux détails que le tri et la pagination rendent non négociables :
 *
 * - **La table interrogée n'est pas `Message`.** Un `delete-for-me` n'écrit QUE
 *   la ligne `UserMessageDeletion` ; `Message.updatedAt` ne bouge pas.
 * - **L'id SERVI et l'id du CURSEUR sont deux ids différents.** Le client
 *   indexe par message, donc la tombstone porte `messageId`. Le keyset, lui,
 *   ordonne les lignes de `UserMessageDeletion` et doit donc départager par
 *   l'id de CETTE table.
 */
async function syncHiddenTombstones(opts: {
  prisma: FastifyInstance['prisma'];
  userId: string;
  sinceDate: Date;
  conversationIds: readonly string[];
  cap: number;
  cursor?: CursorKey;
}): Promise<{ tombstones: DeletedRef[]; truncated: boolean; nextKey: CursorKey | undefined }> {
  const { prisma, userId, sinceDate, conversationIds, cap, cursor } = opts;

  try {
    const rows = await prisma.userMessageDeletion.findMany({
      where: {
        userId,
        message: { conversationId: { in: [...conversationIds] } },
        ...(cursor
          ? {
              OR: [
                { deletedAt: { gt: new Date(cursor.u) } },
                { deletedAt: new Date(cursor.u), id: { gt: cursor.i } },
              ],
            }
          : { deletedAt: { gt: sinceDate } }),
      },
      select: {
        id: true,
        deletedAt: true,
        messageId: true,
        message: { select: { conversationId: true } },
      },
      orderBy: [{ deletedAt: 'asc' }, { id: 'asc' }],
      take: cap + 1,
    });

    const truncated = rows.length > cap;
    const page = truncated ? rows.slice(0, cap) : rows;
    const last = page[page.length - 1];

    return {
      tombstones: page.map((row) => ({
        id: row.messageId,
        conversationId: row.message.conversationId,
        deletedAt: row.deletedAt,
      })),
      truncated,
      nextKey: last ? { u: last.deletedAt.toISOString(), i: last.id } : cursor,
    };
  } catch (error) {
    // Même posture que les tombstones de la liste de conversations : servir le
    // rattrapage reste le produit, en retirer une bulle est une courtoisie. On
    // ne fait donc PAS échouer `/sync` — on rend « je ne peux pas affirmer
    // l'exhaustivité » (`truncated`), et le curseur reste où il était pour que
    // la reprise ne saute rien.
    logger.warn('[sync] personal hiding tombstones unavailable, page announced truncated', {
      error: error instanceof Error ? error.message : String(error),
    });
    return { tombstones: [], truncated: true, nextKey: cursor };
  }
}

export async function syncMessages(opts: {
  prisma: FastifyInstance['prisma'];
  identity: SyncIdentity;
  sinceDate: Date;
  cap: number;
  scope?: string;
  cursor?: SyncCursor;
  /** `?fields=messages.…` déjà analysé — `null` ⇒ le profil par défaut, RENDABLE. */
  fields?: FieldSet;
  /** #11375 — le lecteur, juge de ce qu'il lit de l'auteur d'une modification. Absent ⇒ la mention seule. */
  editAttributionReader?: EditAttributionReader;
}): Promise<SyncCollectionResult<Record<string, unknown>>> {
  const { prisma, identity, sinceDate, cap, scope, cursor } = opts;
  const fields = opts.fields ?? null;

  // Appartenance + plancher d'historique : § `routes/sync/membership.ts`. Les
  // deux cas d'absence de couverture (aucune conversation du tout ; toutes
  // retirées faute de plancher lisible) se distinguent par `droppedCount`,
  // exactement comme avant l'extraction — voir son docblock.
  const membership = await resolveSyncMembership({ prisma, identity, scope });
  if (membership.conversationIds.length === 0) {
    return {
      added: [],
      modified: [],
      deleted: [],
      truncated: membership.droppedCount > 0,
      nextCursor: membership.droppedCount > 0 ? encodeSyncCursor(cursor ?? {}) : null,
    };
  }
  const { conversationIds, historyFloor, memberships } = membership;

  // CHANGED — non supprimés modifiés depuis `since`. Keyset `(updatedAt, id)` :
  // à la 1re page on part du floor `since` ; ensuite on reprend STRICTEMENT après
  // la position du cursor (le tiebreaker `id` évite trou/doublon sur updatedAt égal).
  // Le delta `changed` sélectionne `sender` par défaut (`selectForFields`
  // rend `syncMessageSelect` entier quand `?fields=` est absent) : un
  // expéditeur disparu dans n'importe laquelle des conversations de la
  // portée faisait rejeter TOUTE la page de synchro (#6516).
  const changedRows = await withOrphanedSenderRepair({ prisma, conversationIds }, () =>
    prisma.message.findMany({
      where: withinMessageLifetime({
        conversationId: { in: [...conversationIds] },
        deletedAt: null,
        ...historyFloor,
        ...(cursor?.c
          ? {
              OR: [
                { updatedAt: { gt: new Date(cursor.c.u) } },
                { updatedAt: new Date(cursor.c.u), id: { gt: cursor.c.i } },
              ],
            }
          : { updatedAt: { gt: sinceDate } }),
      }),
      select: selectForFields(syncMessagePlan, fields),
      orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }],
      take: cap + 1,
    })
  );
  const capTruncated = changedRows.length > cap;
  const cappedRows = capTruncated ? changedRows.slice(0, cap) : changedRows;

  // Le POIDS est le second critère d'arrêt de la page, et il s'applique ICI :
  // après le plafond de lignes (dont `cap + 1` est la sonde), avant le masquage
  // personnel.
  const budgeted = trimToByteBudget(cappedRows, SYNC_MAX_PAGE_BYTES);
  const changedPage = budgeted.page;
  const changedTruncated = capTruncated || budgeted.truncated;

  // Le masquage personnel s'applique APRÈS le keyset, jamais dedans.
  const hidingByConversation = await loadPersonalHistoryHidingByConversation(prisma, {
    userId: identity.kind === 'user' ? identity.userId : null,
    conversationIds,
  });
  const unhidden = hidingByConversation.size === 0
    ? changedPage
    : changedPage.filter((m) => {
        const hiding = hidingByConversation.get(m.conversationId);
        if (!hiding) return true;
        if (hiding.hiddenMessageIds.includes(m.id)) return false;
        return hiding.clearHistoryBefore === null || m.createdAt >= hiding.clearHistoryBefore;
      });

  // #9629 — un avis de capture ne se rattrape que chez qui lit le message qu'il
  // nomme. APRÈS le keyset, comme le masquage : le curseur ne recule pas.
  const membershipByConversation = new Map(membership.memberships.map((m) => [m.conversationId, m] as const));
  const unservedNotices = await unservedCaptureNoticeIdsAmong(prisma, {
    ids: unhidden.filter(mayBeCaptureNotice).map((m) => m.id),
    viewerOf: (conversationId) => {
      const member = membershipByConversation.get(conversationId);
      if (!member) return null;
      return {
        participantId: member.id,
        conversationRole: member.role ?? null,
        floor: membership.floors.get(conversationId) ?? null,
        hiding: hidingByConversation.get(conversationId) ?? NO_PERSONAL_HIDING,
      };
    },
  });
  const visible = unservedNotices.size === 0 ? unhidden : unhidden.filter((m) => !unservedNotices.has(m.id));

  // La sérialisation s'applique APRÈS le masquage et APRÈS le budget, sur les
  // seules lignes réellement LIVRÉES.
  const readerParticipantIdByConversation = new Map(
    memberships.map((m) => [m.conversationId, m.id] as const),
  );
  // #16586 — LES DEUX COUPURES DE SERVICE PAR LECTEUR DE L'ÉPHÉMÈRE : l'échu
  // pour CE lecteur (#7451, `D(u) + 1 h`) et la réponse à ce qui est mort pour
  // lui (#8630). APRÈS le keyset et le budget, comme le masquage personnel et
  // les avis de capture : la page peut donc être COURTE, et le curseur avance
  // sur la dernière ligne LUE — aucune ligne n'est sautée.
  //
  // La forme QUI TRAVERSE les conversations, jamais une clé unique :
  // `MessageStatusEntry` est indexé par `Participant.id`, lui-même scopé par
  // conversation, et cette page en mêle plusieurs. Une clé unique ferait
  // paraître « décompte pas démarré » — donc servi — tout message des AUTRES
  // conversations : la porte échouerait en montrant PLUS (#16583). La carte est
  // celle que le handler tient déjà de son appartenance ; rien n'est relu.
  const readerPage = await keepAliveForReaderAcrossConversations(
    prisma,
    visible,
    readerParticipantIdByConversation,
  );
  const alive = await withoutQuotesBelowFloor(prisma, await withoutBornMaskedQuotes(prisma, identity.kind === 'user' ? identity.userId : null, readerPage.alive), (m) => membership.floors.get(m.conversationId) ?? null);
  // La restriction s'applique APRÈS la sérialisation, et sur la MÊME liste qui
  // a gouverné le `select` : le `select` décide de ce qu'on LIT, celle-ci de ce
  // qu'on SERT. Les deux passes sont nécessaires — une colonne épinglée est lue
  // sans être forcément demandée, et seule cette seconde passe l'empêche
  // d'élargir la réponse au-delà de ce que l'appelant a nommé.
  //
  // Le hoist du lieu (`hoistLocationOnto`) s'applique ENSUITE, sur la ligne
  // déjà restreinte — jamais avant : `location` n'est pas une clé nommable (ce
  // n'est pas une colonne, elle DÉRIVE de `metadata`), donc un hoist plus tôt
  // survivrait à une restriction qui a justement retiré `metadata`. En le
  // posant après, `location` accompagne la `metadata` SERVIE — présente si et
  // seulement si `metadata` l'est (travail `rich`, 2026-09-06).
  const servedPinned = servedPinnedFor(fields);
  // #7578 — qui a déjà ouvert une vue unique n'en reçoit plus que l'état. Le
  // lecteur est sa ligne DANS la conversation du message.
  const viewOnceStates = await loadViewOnceReaderStates(
    prisma,
    alive,
    (conversationId) => readerParticipantIdByConversation.get(conversationId),
    (err) => logger.warn('view-once reader states failed — served closed', { err }),
  );
  // #7936 — MES réactions, UNE requête pour la page, seulement si les
  // réactions sont servies : elles accompagnent `reactionSummary`.
  const servesReactions = isFieldServed(fields, 'reactionSummary', servedPinned);
  const readerReactions = servesReactions
    ? await loadReaderReactionsByMessage(prisma, {
        messageIds: alive.map((m) => m.id),
        readerParticipantIds: [...new Set(readerParticipantIdByConversation.values())],
      })
    : null;
  const withReaderReactions = (m: SyncMessage, served: Record<string, unknown>): Record<string, unknown> =>
    readerReactions === null ? served : { ...served, currentUserReactions: readerReactions.get(m.id) ?? [] };
  // #7950 — la citation d'une story RETIRÉE par son auteur sort expurgée de
  // `metadata.postReplyTo` : UNE requête pour la page.
  const withdrawnCitations = await loadWithdrawnCitations(prisma, alive);
  const fileUrlSigner = readerFileUrlSignerFromEnv(new Date());
  const serialize = (m: SyncMessage): Record<string, unknown> =>
    projectViewOnceForReader(
      servePostReplyCitation(hoistLocationOnto(
        withReaderReactions(
          m,
          restrictFields(
            // #16586 — l'échéance SERVIE d'une réponse est la plus PROCHE de la
            // sienne et de celle de ce qu'elle cite : les clients la retirent
            // alors comme ils retirent un éphémère échu. N'allonge jamais une
            // vie, et passe par `restrictFields` comme le reste.
            withInheritedExpiry(
              serializeSyncMessage(m, {
                readerParticipantId: readerParticipantIdByConversation.get(m.conversationId),
                signer: fileUrlSigner,
                editReader: opts.editAttributionReader,
                ephemeralReader: readerPage.deadlines.get(m.id),
                readsDeadline: readerPage.readsDeadline(m),
              }) as Record<string, unknown> & { id: string },
              readerPage.inherited,
            ),
            fields,
            servedPinned,
          ),
        ),
      ), withdrawnCitations) as Record<string, unknown> & { id: string; isViewOnce?: boolean | null },
      viewOnceStates.get(m.id),
    );

  // added = créé après `since` ; modified = pré-existant mais modifié.
  // #11381, #12822 — un message `server`/`hybrid` et ses traductions sortent en
  // clair pour le membre, ou SCELLÉS ; jamais leur chiffré présenté comme du texte.
  // #16421 — une ligne d'arrivées écrite avant que le pseudo y voyage reçoit
  // celui du compte de chaque arrivant (une requête pour la page).
  const opened = await withCallSummaryParticipantNames(prisma, await withNoticeUsernames(prisma, await revealAtRestRows(alive, gatewayKeyring(prisma))));
  const added = opened.filter((m) => m.createdAt > sinceDate).map(serialize);
  const modified = opened.filter((m) => m.createdAt <= sinceDate).map(serialize);

  // DELETED — tombstones supprimés depuis `since`. Même keyset `(deletedAt, id)`
  // avec cap+1. Ce stream n'est PAS soumis au budget d'octets : sa ligne est
  // faite de trois scalaires de taille fixe, donc le plafond de LIGNES y est
  // déjà un plafond de poids.
  const deletedRows = await prisma.message.findMany({
    where: {
      conversationId: { in: [...conversationIds] },
      ...historyFloor,
      ...(cursor?.d
        ? {
            OR: [
              { deletedAt: { gt: new Date(cursor.d.u) } },
              { deletedAt: new Date(cursor.d.u), id: { gt: cursor.d.i } },
            ],
          }
        : { deletedAt: { gt: sinceDate } }),
    },
    select: { id: true, conversationId: true, deletedAt: true },
    orderBy: [{ deletedAt: 'asc' }, { id: 'asc' }],
    take: cap + 1,
  });
  const deletedTruncated = deletedRows.length > cap;
  const deletedPage = deletedTruncated ? deletedRows.slice(0, cap) : deletedRows;
  const globalTombstones: DeletedRef[] = deletedPage.map((d) => ({
    id: d.id,
    conversationId: d.conversationId,
    deletedAt: d.deletedAt as Date,
  }));

  // HIDDEN — disparitions PERSONNELLES. Servies dans le MÊME tableau que les
  // suppressions globales.
  const hidden = identity.kind === 'user'
    ? await syncHiddenTombstones({
        prisma,
        userId: identity.userId,
        sinceDate,
        conversationIds,
        cap,
        cursor: cursor?.h,
      })
    : { tombstones: [] as DeletedRef[], truncated: false, nextKey: cursor?.h };

  // Un message peut être masqué pour moi PUIS supprimé pour tous : il sort des
  // deux streams. Dédupliquer par message évite d'annoncer deux fois la même
  // disparition, la première rencontrée (la plus ancienne après tri) gagnant.
  const seenDeleted = new Set<string>();
  const deleted: DeletedRef[] = [...globalTombstones, ...hidden.tombstones]
    .sort((a, b) => a.deletedAt.getTime() - b.deletedAt.getTime() || a.id.localeCompare(b.id))
    .filter((ref) => {
      if (seenDeleted.has(ref.id)) return false;
      seenDeleted.add(ref.id);
      return true;
    });

  const truncated = changedTruncated || deletedTruncated || hidden.truncated || membership.droppedCount > 0;

  // Report par stream : on avance la clé si cette page a livré des items, sinon
  // on conserve la clé entrante.
  const lastChanged = changedPage[changedPage.length - 1];
  const lastDeleted = deletedPage[deletedPage.length - 1];
  const cKey: CursorKey | undefined = lastChanged
    ? { u: lastChanged.updatedAt.toISOString(), i: lastChanged.id }
    : cursor?.c;
  const dKey: CursorKey | undefined = lastDeleted
    ? { u: (lastDeleted.deletedAt as Date).toISOString(), i: lastDeleted.id }
    : cursor?.d;
  const nextKey: Record<string, CursorKey> = {};
  if (cKey) nextKey.c = cKey;
  if (dKey) nextKey.d = dKey;
  if (hidden.nextKey) nextKey.h = hidden.nextKey;
  const nextCursor = truncated ? encodeSyncCursor(nextKey) : null;

  return { added, modified, deleted, truncated, nextCursor };
}
