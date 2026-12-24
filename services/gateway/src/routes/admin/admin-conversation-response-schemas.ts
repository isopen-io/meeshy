/**
 * Les schémas de RÉPONSE des trois écritures souveraines sur une conversation
 * (`conversation-settings-sovereign.ts`, #7999).
 *
 * Chaque objet nomme ses `properties` : sous `fast-json-stringify`, un schéma
 * absent laisse partir tout ce que le gestionnaire remet — y compris ce que
 * personne n'a voulu exposer. Les champs déclarés ici sont ceux que
 * `serveConversationMetadata` PRODUIT ; un champ ajouté là sans être déclaré ici
 * disparaît au sérialiseur, et les témoins d'`app.inject()` le voient.
 */
import { errorResponseSchema } from '@meeshy/shared/types/api-schemas';
import { OBJECT_ID_PATTERN } from '@meeshy/shared/utils/object-id';
import { sharedBackgroundJsonSchema } from '../../services/appearance/sharedBackground';

const chaine = { type: 'string' } as const;
const chaineNulle = { type: 'string', nullable: true } as const;
const dateNulle = { type: 'string', format: 'date-time', nullable: true } as const;
const booleen = { type: 'boolean' } as const;
const booleenNul = { type: 'boolean', nullable: true } as const;
const nombre = { type: 'number' } as const;

const enveloppe = (data: Record<string, unknown>) => ({
  type: 'object',
  properties: { success: booleen, message: chaine, data },
});

/**
 * `:userId` est un ObjectId, refusé en 400 AVANT tout gestionnaire : un
 * identifiant malformé n'atteint ni Prisma (qui lèverait, rendant un 500), ni
 * la garde de hiérarchie (qui le lirait comme une cible introuvable).
 */
export const userIdParams = {
  type: 'object',
  required: ['userId'],
  properties: { userId: { type: 'string', pattern: OBJECT_ID_PATTERN } },
} as const;

/**
 * `:conversationId` au même régime : sur MongoDB, un identifiant malformé fait
 * lever `findUnique` (P2023), que le gestionnaire rendrait en 500 — un 400 dit
 * la vérité, et n'ouvre ni requête ni ligne d'audit.
 */
export const conversationIdParams = {
  type: 'object',
  required: ['conversationId'],
  properties: { conversationId: { type: 'string', pattern: OBJECT_ID_PATTERN } },
} as const;

export const adminErrorResponses = {
  400: errorResponseSchema,
  401: errorResponseSchema,
  403: errorResponseSchema,
  404: errorResponseSchema,
  500: errorResponseSchema,
};

const reglages = {
  type: 'object',
  properties: {
    defaultWriteRole: chaineNulle,
    isAnnouncementChannel: booleenNul,
    slowModeSeconds: { type: 'number', nullable: true },
    messageLifetimeSeconds: { type: 'integer', nullable: true },
    sharedBackground: sharedBackgroundJsonSchema,
    autoTranslateEnabled: booleenNul,
    encryptionMode: chaineNulle,
  },
} as const;

/** Ce que `serveConversationMetadata` rend — la ligne SANS participants. */
export const conversationMetadataSchema = {
  type: 'object',
  properties: {
    id: chaine,
    identifier: chaineNulle,
    title: chaineNulle,
    description: chaineNulle,
    type: chaineNulle,
    avatar: chaineNulle,
    banner: chaineNulle,
    isActive: booleenNul,
    closedAt: dateNulle,
    communityId: chaineNulle,
    createdAt: dateNulle,
    updatedAt: dateNulle,
    lastMessageAt: dateNulle,
    memberCount: nombre,
    messageCount: { type: 'number', nullable: true },
    settings: reglages,
  },
} as const;

export const conversationConfigurationSuccess = enveloppe(conversationMetadataSchema);

export const conversationMemberRoleSuccess = enveloppe({
  type: 'object',
  properties: { conversationId: chaine, userId: chaine, participantId: chaine, role: chaine },
});

export const conversationMemberRemovalSuccess = enveloppe({
  type: 'object',
  properties: { conversationId: chaine, userId: chaine, participantId: chaine, removed: booleen },
});
