import { z } from 'zod';
import { CLIENT_MESSAGE_ID_REGEX } from '@meeshy/shared/utils/client-message-id';
import { MAX_ATTACHMENTS_PER_MESSAGE } from '@meeshy/shared/types/attachment';
import { EMOJI_MAX_LENGTH } from '@meeshy/shared/types/reaction';
import { utf16Bounded } from '@meeshy/shared/utils/validation-primitives';
import { CommonSchemas } from '@meeshy/shared/utils/validation';
import type {
  MessageSendData,
  MessageSendWithAttachmentsData,
} from '@meeshy/shared/types/socketio-events';
import {
  ENCRYPTION_ENVELOPE_SHAPE,
  noSilentDowngrade,
  libsignalSendComplete,
  LIBSIGNAL_SEND_ISSUE,
  NO_SILENT_DOWNGRADE_ISSUE,
} from './encryption-envelope.js';
import { MENTIONED_USER_IDS_SHAPE } from './mention-list.js';
import { EPHEMERAL_DURATION_SHAPE } from './ephemeral-duration';
import { liveDeviceFieldsSchema } from './live-device-state';
import { OBJECT_ID_REGEX } from '@meeshy/shared/utils/object-id';
import { MAX_CONTENT_BYTES } from './content-limits.js';
import { FORWARDED_ATTACHMENT_IDS_SHAPE } from './forwarded-attachments.js';
import { SEND_ORIGIN_SHAPE } from './send-provenance.js';
import { clientMessageTypeSchema } from './client-message-type.js';

const mongoId = z
  .string()
  .regex(OBJECT_ID_REGEX, 'Invalid MongoDB ObjectId format');

// #9909 — la pièce NOMMÉE d'une citation, la même que `POST /messages`.
// Déclarée ici sans quoi `z.object` la strippe en silence ; son lien au
// message cité est ADMIS au point de convergence des trois transports
// (`MessagingService.handleMessage` → `admitAttachmentReply`), jamais ici.
const attachmentReplyToSchema = z.object({ attachmentId: mongoId });

const clientMessageIdSchema = z
  .string()
  .regex(CLIENT_MESSAGE_ID_REGEX, 'Invalid clientMessageId format (expected cid_<uuid v4 lowercase>)');

// Safety ceiling for message content — `MAX_CONTENT_BYTES` (`./content-limits.js`),
// partagé avec le transport REST d'édition (`UpdateMessageBodySchema`) pour que
// TOUS les chemins d'écriture de contenu appliquent la même borne.

// Maximum attachment IDs per message — imported from `@meeshy/shared` so the
// schema, `MessageValidator` and the REST body schema partagent UNE valeur.
// Enforced at schema level to reject bulk-fake-attachment DoS before DB lookups start.
// (This comment used to claim it mirrored MessageValidator "(regular conversations: 100)";
// the validator actually capped at 10, so the two gates disagreed by an order of magnitude.)

export const SocketMessageSendSchema = z.object({
  conversationId: z.string().min(1).max(255),
  content: z.string().max(MAX_CONTENT_BYTES),
  originalLanguage: z.string().optional(),
  messageType: clientMessageTypeSchema.optional(),
  replyToId: mongoId.optional(),
  attachmentReplyTo: attachmentReplyToSchema.optional(),
  storyReplyToId: mongoId.optional(),
  clientMessageId: clientMessageIdSchema,
  // Forward references — validated as ObjectIds so malformed strings are
  // rejected at the schema boundary before reaching the DB query in
  // broadcastNewMessage (which would otherwise throw P2023 on a bad id).
  forwardedFromId: mongoId.optional(),
  forwardedFromConversationId: mongoId.optional(),
  // #9914 — la pièce (ou le sous-ensemble) de la source à recopier.
  ...FORWARDED_ATTACHMENT_IDS_SHAPE,
  ...SEND_ORIGIN_SHAPE,
  // TROISIÈME PORTE de l'exemption de contenu vide (`MessageValidator`
  // :55-69) : une diffusion à plusieurs destinataires copie ses pièces jointes
  // CÔTÉ SERVEUR (`copyAttachments.ts`) et n'envoie donc ni texte ni
  // `attachmentIds`. Sans cette déclaration, `z.object` STRIPPE le champ en
  // silence et le validateur, privé de son motif d'exemption, rejette l'envoi
  // en CONTENT_EMPTY — alors que le refine Zod de la route REST le laisse
  // passer. Validé en ObjectId comme les références de transfert ci-dessus :
  // `copyAttachments` l'utilise dans une requête Prisma, qui jetterait P2023
  // sur une chaîne malformée.
  copyAttachmentsFromMessageId: mongoId.optional(),
  // Effets de message — parité avec la route REST POST /messages.
  // `MessageProcessor.saveMessage` recompose le bitfield `effectFlags`
  // depuis `isBlurred` / `expiresAt` / `isViewOnce`.
  isBlurred: z.boolean().optional(),
  expiresAt: z.string().optional(),
  ...EPHEMERAL_DURATION_SHAPE,
  effectFlags: z.number().int().optional(),
  isViewOnce: z.boolean().optional(),
  maxViewOnceCount: z.number().int().optional(),
  // Lieu partagé — champ dédié, JAMAIS un `metadata` brut (cf.
  // services/location/sharedPlace.ts). Forme non contrainte ici : la
  // validation stricte des coordonnées / longueurs vit dans
  // `parseSharedPlace`, appelé côté `MessageProcessor.saveMessage`.
  location: z.unknown().optional(),
  // #24830 — carte d'un partage en direct, à côté de `location`. Validée par
  // `admitMessageLiveLocation` côté `MessageProcessor.saveMessage`.
  liveLocation: z.unknown().optional(),
  // Sticker (#4823) — même doctrine que `location` : champ dédié, forme
  // validée par `parseMessageSticker` côté `MessageProcessor.saveMessage`.
  // Non déclaré ici, `z.object` le stripperait en silence — et iOS ne verrait
  // jamais la décoration animée, seulement le PNG de repli.
  sticker: z.unknown().optional(),
  // Liste EXPLICITE de mentionnés — déclarée dans `mention-list.ts`, la MÊME
  // que celle de `POST /messages`. Elle était strippée ici, et le repli par
  // extraction des `@` du contenu ne la remplace que tant que le contenu porte
  // le texte : en `e2ee` il vaut `[Encrypted]`. Voir l'unité pour le récit.
  ...MENTIONED_USER_IDS_SHAPE,
  // Enveloppe de chiffrement — déclarée dans `encryption-envelope.ts`, la MÊME
  // que celle de `POST /messages`. Ces champs n'étaient déclarés NULLE PART
  // ici : `z.object` les strippait donc en silence, et le chiffré n'atteignait
  // jamais la base sur le chemin d'envoi PRIMAIRE. Voir l'unité pour le récit
  // complet du défaut.
  ...ENCRYPTION_ENVELOPE_SHAPE,
}).refine(noSilentDowngrade, NO_SILENT_DOWNGRADE_ISSUE).refine(libsignalSendComplete, LIBSIGNAL_SEND_ISSUE);

export type SocketMessageSendData = z.infer<typeof SocketMessageSendSchema>;

export const SocketMessageSendWithAttachmentsSchema = z.object({
  conversationId: z.string().min(1).max(255),
  content: z.string().max(MAX_CONTENT_BYTES),
  originalLanguage: z.string().optional(),
  attachmentIds: z.array(mongoId).min(1).max(MAX_ATTACHMENTS_PER_MESSAGE),
  replyToId: mongoId.optional(),
  attachmentReplyTo: attachmentReplyToSchema.optional(),
  storyReplyToId: mongoId.optional(),
  clientMessageId: clientMessageIdSchema,
  // Forward references — validated as ObjectIds (mirrors SocketMessageSendSchema).
  forwardedFromId: mongoId.optional(),
  forwardedFromConversationId: mongoId.optional(),
  // #9914 — la pièce (ou le sous-ensemble) de la source à recopier.
  ...FORWARDED_ATTACHMENT_IDS_SHAPE,
  ...SEND_ORIGIN_SHAPE,
  // Effets de message — parité avec SocketMessageSendSchema (path texte) et la
  // route REST POST /messages. Sans ces champs, `z.object` strip un
  // `isViewOnce` / `isBlurred` / `expiresAt` envoyé avec une photo sur le path
  // PRINCIPAL d'envoi de pièces jointes, dégradant silencieusement le média en
  // attachement normal non éphémère (une photo « view-once » reste rouvrable
  // indéfiniment). `MessageProcessor.saveMessage` recompose le bitfield
  // `effectFlags` depuis ces champs bruts.
  isBlurred: z.boolean().optional(),
  expiresAt: z.string().optional(),
  ...EPHEMERAL_DURATION_SHAPE,
  effectFlags: z.number().int().optional(),
  isViewOnce: z.boolean().optional(),
  maxViewOnceCount: z.number().int().optional(),
  // Lieu partagé — même contrat que SocketMessageSendSchema ci-dessus.
  location: z.unknown().optional(),
  liveLocation: z.unknown().optional(),
  // Sticker — même contrat que SocketMessageSendSchema ci-dessus. C'est CE
  // chemin qui porte le sticker nominal (PNG rendu + descripteur).
  sticker: z.unknown().optional(),
  // Liste explicite de mentionnés — même unité que le path texte ci-dessus. Un
  // message porteur d'une pièce jointe nomme quelqu'un exactement comme un
  // message de texte, et ce path-ci est celui de TOUT l'audio : sa légende est
  // souvent le seul texte du message.
  ...MENTIONED_USER_IDS_SHAPE,
  // Enveloppe de chiffrement — même unité que le path texte ci-dessus. Ce
  // schéma-ci ne la portait pas davantage : une pièce jointe envoyée dans une
  // conversation chiffrée perdait son chiffré exactement de la même façon.
  ...ENCRYPTION_ENVELOPE_SHAPE,
}).refine(noSilentDowngrade, NO_SILENT_DOWNGRADE_ISSUE).refine(libsignalSendComplete, LIBSIGNAL_SEND_ISSUE);

export type SocketMessageSendWithAttachmentsData = z.infer<typeof SocketMessageSendWithAttachmentsSchema>;

export const SocketTranslationRequestSchema = z.object({
  messageId: mongoId,
  // Borne alignée sur la SSOT `CommonSchemas.language` (`.max(6)`) : un code
  // ISO 639-3 régionalisé (`bas-CM`) fait 6 caractères. Le `.max(5)` était un
  // piège armé identique à celui des routes REST de traduction.
  targetLanguage: z.string().min(2).max(6),
});

export type SocketTranslationRequestData = z.infer<typeof SocketTranslationRequestSchema>;

export const SocketConversationJoinSchema = z.object({
  conversationId: z.string().min(1).max(255),
});

export type SocketConversationJoinData = z.infer<typeof SocketConversationJoinSchema>;

export const SocketConversationLeaveSchema = z.object({
  conversationId: z.string().min(1).max(255),
});

export type SocketConversationLeaveData = z.infer<typeof SocketConversationLeaveSchema>;

// ─── Live location sharing (location:live-start / …-update / …-stop) ─────────
// La douzième et dernière famille socket portée sur la frontière Zod partagée.
// Les bornes de coordonnées et de durée expriment en Zod PUR ce que gardaient
// `_validateCoordinates` + la garde manuscrite de durée ; les messages métier
// remontent via `validateSocketEvent` sous le préfixe unifié `'Validation
// failed: …'`, donc le détail sémantique se préserve.
const LOCATION_COORD_MSG = 'Invalid coordinates';
const LOCATION_DURATION_MSG = 'Invalid duration (must be 1-480 minutes)';

const latitudeSchema = z
  .number({ error: LOCATION_COORD_MSG })
  .min(-90, LOCATION_COORD_MSG)
  .max(90, LOCATION_COORD_MSG);

const longitudeSchema = z
  .number({ error: LOCATION_COORD_MSG })
  .min(-180, LOCATION_COORD_MSG)
  .max(180, LOCATION_COORD_MSG);

export const SocketLocationLiveStartSchema = z.object({
  conversationId: z.string().min(1).max(255),
  latitude: latitudeSchema,
  longitude: longitudeSchema,
  // `.gt(0)` (et non `.min(1)`) préserve la plage EXACTE de la garde manuscrite
  // (`durationMinutes <= 0` rejeté, une durée non entière acceptée), max 8 h.
  durationMinutes: z
    .number({ error: LOCATION_DURATION_MSG })
    .gt(0, LOCATION_DURATION_MSG)
    .max(480, LOCATION_DURATION_MSG),
  // #23812 — l'état du téléphone, jugé champ par champ : il ne refuse jamais la position.
  device: liveDeviceFieldsSchema.optional(),
});

export type SocketLocationLiveStartData = z.infer<typeof SocketLocationLiveStartSchema>;

export const SocketLocationLiveUpdateSchema = z.object({
  conversationId: z.string().min(1).max(255),
  latitude: latitudeSchema,
  longitude: longitudeSchema,
  // Télémétrie optionnelle relayée telle quelle (comme avant la frontière) ;
  // gardée seulement comme nombre, sans borne — c'est ce que faisait le handler.
  altitude: z.number().optional(),
  accuracy: z.number().optional(),
  speed: z.number().optional(),
  heading: z.number().optional(),
  device: liveDeviceFieldsSchema.optional(),
});

export type SocketLocationLiveUpdateData = z.infer<typeof SocketLocationLiveUpdateSchema>;

export const SocketLocationLiveStopSchema = z.object({
  conversationId: z.string().min(1).max(255),
});

export type SocketLocationLiveStopData = z.infer<typeof SocketLocationLiveStopSchema>;

/**
 * #20987 — `conversationId` était un `z.string()` NU, le SEUL de ce fichier :
 * son voisin `SocketViewingSchema` borne déjà `.min(1).max(128)` la même
 * donnée. Donc `''` passait, et une chaîne de la taille d'une trame engine.io
 * (1 Mo par défaut) aussi — à chaque paquet `typing:start` comme
 * `typing:stop`, depuis toute socket authentifiée.
 *
 * La borne est celle du voisin, pas une troisième : une troisième borne pour un
 * `conversationId` serait une troisième affirmation à tenir.
 */
export const SocketTypingSchema = z.object({
  conversationId: z.string().min(1).max(128),
  userId: z.string().optional(),
});

export type SocketTypingData = z.infer<typeof SocketTypingSchema>;

export const SocketViewingSchema = z.object({
  conversationId: z.string().min(1).max(128),
});

export type SocketViewingData = z.infer<typeof SocketViewingSchema>;

export const SocketViewingActivitySchema = SocketViewingSchema.extend({
  focus: z.boolean().optional(),
});

export const SocketReactionAddSchema = z.object({
  messageId: mongoId,
  emoji: utf16Bounded(z.string(), { min: 1, max: EMOJI_MAX_LENGTH }),
  conversationId: z.string().optional(),
});

export type SocketReactionAddData = z.infer<typeof SocketReactionAddSchema>;

export const SocketReactionRemoveSchema = z.object({
  messageId: mongoId,
  emoji: utf16Bounded(z.string(), { min: 1, max: EMOJI_MAX_LENGTH }),
  conversationId: z.string().optional(),
});

export type SocketReactionRemoveData = z.infer<typeof SocketReactionRemoveSchema>;

export const SocketCommentReactionAddSchema = z.object({
  commentId: mongoId,
  postId: mongoId,
  emoji: utf16Bounded(z.string(), { min: 1, max: EMOJI_MAX_LENGTH }),
});

export type SocketCommentReactionAddData = z.infer<typeof SocketCommentReactionAddSchema>;

export const SocketCommentReactionRemoveSchema = z.object({
  commentId: mongoId,
  postId: mongoId,
  emoji: utf16Bounded(z.string(), { min: 1, max: EMOJI_MAX_LENGTH }),
});

export type SocketCommentReactionRemoveData = z.infer<typeof SocketCommentReactionRemoveSchema>;

export const SocketCommentReactionRequestSyncSchema = z.object({
  commentId: mongoId,
});

export type SocketCommentReactionRequestSyncData = z.infer<
  typeof SocketCommentReactionRequestSyncSchema
>;

export const SocketPostRoomActionSchema = z.object({
  postId: mongoId,
});

export type SocketPostRoomActionData = z.infer<typeof SocketPostRoomActionSchema>;

export const SocketPostReactionAddSchema = z.object({
  postId: mongoId,
  emoji: utf16Bounded(z.string(), { min: 1, max: EMOJI_MAX_LENGTH }),
});

export type SocketPostReactionAddData = z.infer<typeof SocketPostReactionAddSchema>;

export const SocketPostReactionRemoveSchema = z.object({
  postId: mongoId,
  emoji: utf16Bounded(z.string(), { min: 1, max: EMOJI_MAX_LENGTH }),
});

export type SocketPostReactionRemoveData = z.infer<typeof SocketPostReactionRemoveSchema>;

export const SocketPostReactionRequestSyncSchema = z.object({
  postId: mongoId,
});

export type SocketPostReactionRequestSyncData = z.infer<typeof SocketPostReactionRequestSyncSchema>;

export const SocketAttachmentReactionAddSchema = z.object({
  attachmentId: mongoId,
  messageId: mongoId,
  emoji: utf16Bounded(z.string(), { min: 1, max: EMOJI_MAX_LENGTH }),
});

export type SocketAttachmentReactionAddData = z.infer<typeof SocketAttachmentReactionAddSchema>;

export const SocketAttachmentReactionRemoveSchema = z.object({
  attachmentId: mongoId,
  messageId: mongoId,
  emoji: utf16Bounded(z.string(), { min: 1, max: EMOJI_MAX_LENGTH }),
});

export type SocketAttachmentReactionRemoveData = z.infer<typeof SocketAttachmentReactionRemoveSchema>;

// Empty content is intentionally permitted: the message may carry attachments
// (photo/audio/file) whose caption is being cleared. The attachment-aware
// emptiness check lives in MessageHandler.handleMessageEdit (and the REST
// PUT /messages/:messageId path), which rejects empty content only when the
// message has no attachments. Enforcing `.min(1)` here would make that branch
// unreachable and silently break caption removal. Mirrors
// SocketMessageSendWithAttachmentsSchema, which also allows empty content.
export const SocketMessageEditSchema = z.object({
  messageId: mongoId,
  content: z.string().max(MAX_CONTENT_BYTES),
  // La langue du texte modifié, même borne que la route REST ; absente, rien n'est affirmé.
  originalLanguage: CommonSchemas.language.optional(),
});

export type SocketMessageEditData = z.infer<typeof SocketMessageEditSchema>;

export const SocketMessageDeleteSchema = z.object({
  messageId: mongoId,
  reason: z.unknown().optional(),
});

export type SocketMessageDeleteData = z.infer<typeof SocketMessageDeleteSchema>;

export const SocketAuthenticateSchema = z.object({
  userId: z.string().optional(),
  sessionToken: z.string().optional(),
  language: z.string().optional(),
  token: z.string().optional(),
});

export type SocketAuthenticateData = z.infer<typeof SocketAuthenticateSchema>;

// ─── Le cliquet de la porte d'ENVOI ────────────────────────────────────────
//
// Un envoi de message est décrit DEUX fois : par le CONTRAT que les trois
// clients compilent (`MessageSendData` / `MessageSendWithAttachmentsData`,
// `@meeshy/shared`) et par le SCHÉMA qui décide, à l'exécution, de ce que la
// passerelle accepte. Rien ne les confrontait, et les deux moitiés du fil ne
// disaient pas la même chose :
//
// - un champ que le SCHÉMA ignore est STRIPPÉ en silence (`z.object`). Un
//   client qui l'émet croit l'avoir envoyé ; il n'atteint jamais la base. C'est
//   ainsi que l'enveloppe de chiffrement entière — `encryptedContent`,
//   `encryptionMetadata` — se perdait sur le chemin d'envoi PRIMAIRE, laissant
//   les messages d'une conversation chiffrée persistés en clair (ou réduits au
//   littéral `[Encrypted]` en mode e2ee) ;
// - un champ que le CONTRAT ignore est INEXPRIMABLE. Dix champs que la
//   passerelle accepte et honore — les effets de message (`isViewOnce`,
//   `isBlurred`, `expiresAt`), le lieu partagé, le transfert, la réponse à une
//   story — n'existaient pour aucun client typé. Ils ne voyageaient que parce
//   que le web compose sa charge en `Record<string, unknown>`.
//
// Le cliquet est une ÉGALITÉ de jeux de clés, dans les DEUX sens : chacune des
// deux dérives ci-dessus en fait tomber la moitié correspondante, et aucune ne
// subsume l'autre. Il vit dans un fichier de PRODUCTION, jamais dans un
// `__tests__` — `tsconfig.json` les exclut, et un cliquet que le compilateur
// n'atteint pas n'est jamais rouge.
//
// Quand il tombe : le champ neuf s'ajoute des DEUX côtés. Il n'y a pas de champ
// légitime à ne déclarer que d'un seul — c'est exactement l'état que ce cliquet
// existe pour rendre impossible.

type Assert<T extends true> = T;
type KeysEqual<A, B> = [keyof A] extends [keyof B]
  ? [keyof B] extends [keyof A]
    ? true
    : false
  : false;

export type SendDoorRatchet = [
  Assert<KeysEqual<SocketMessageSendData, MessageSendData>>,
  Assert<KeysEqual<SocketMessageSendWithAttachmentsData, MessageSendWithAttachmentsData>>,
];
