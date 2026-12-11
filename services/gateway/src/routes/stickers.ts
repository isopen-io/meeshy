/**
 * La bibliothèque de stickers PAR RÉFÉRENCE — `/api/v1/stickers` (#23143, #23150, décision #23141 § 5).
 *
 *   - `POST   /stickers/resolve` `{ sourceKey }` rend `{ id }`, ou `{ id: null }` : « cette source, l'ai-je
 *     déjà ? », sans un octet. Réservée au PROPRIÉTAIRE : la source d'un autre compte rend `null`, exactement
 *     comme une source inconnue — aucune déduplication entre comptes, aucune existence révélée ;
 *   - `POST   /stickers` (multipart : `file`, `sourceKey`, et `origin`, `name`, `description`, `semantics`
 *     facultatifs) range une source neuve, UNE fois : le portail des actifs la ramène en WebP de 512 sans
 *     métadonnée. 201 à la création, et quand la source revient après un retrait ; 200 quand elle était déjà
 *     rangée — rien n'est reconverti ni réécrit ;
 *   - `DELETE /stickers/:id` la retire de la bibliothèque, une suppression LOGIQUE (`StickerLibrary`).
 *
 * L'identifiant est OPAQUE (`publicId`), celui qu'une `UserStickerRef` cite. `/me/stickers` reste la route
 * des clients d'avant la référence ; ses schémas et sa lecture du multipart sont partagés ici.
 *
 * Réservée aux comptes INSCRITS, comme `/me/stickers` : une bibliothèque se rattache à un `User.id`. Un seau
 * de débit PAR COMPTE pour chacune des deux écritures du client : la conversion d'une image fait travailler
 * la passerelle, et la résolution précède chaque envoi.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { errorResponseSchema } from '@meeshy/shared/types/api-schemas';
import {
  STICKER_LIMITS,
  STICKER_SOURCE_KEY_LIMITS,
  isStickerPublicId,
  readStickerSourceKey,
} from '@meeshy/shared/types/sticker-definition';
import type { UnifiedAuthRequest } from '../middleware/auth';
import { StickerLibrary, type AddStickerOutcome } from '../services/stickers/StickerLibrary';
import { stickerLibraryAnnouncer } from '../services/stickers/stickerLibraryAnnounce';
import { StickerImageConverterUnavailableError } from '../services/stickers/stickerImage';
import { logError } from '../utils/logger';
import {
  sendBadRequest,
  sendConflict,
  sendError,
  sendForbidden,
  sendInternalError,
  sendNotFound,
  sendPayloadTooLarge,
  sendSuccess,
  sendUnsupportedMediaType,
} from '../utils/response.js';
import {
  STICKER_ERROR_CODES,
  diskStickerFileStore,
  readStickerUpload,
  stickerDefinitionJsonSchema,
  stickerOriginSchema,
  stickerOwnerId,
  stickerSemanticsField,
} from './me/stickers';

/** Une source neuve fait convertir une image : trente par dix minutes et par compte, une rafale de collages comprise. */
export const STICKER_UPLOAD_RATE = { max: 30, timeWindow: '10 minutes' } as const;

/** Une résolution précède chaque envoi d'un sticker du clavier : une lecture d'index, généreuse, jamais illimitée. */
export const STICKER_RESOLVE_RATE = { max: 300, timeWindow: '1 minute' } as const;

const perAccount = (bucket: string, rate: { readonly max: number; readonly timeWindow: string }) => ({
  ...rate,
  hook: 'preHandler' as const,
  skipOnError: false,
  keyGenerator: (request: FastifyRequest) => `stickers:${bucket}:${(request as UnifiedAuthRequest).authContext?.userId ?? `ip:${request.ip}`}`,
  errorResponseBuilder: () => ({ success: false, error: 'Trop de demandes de stickers. Patientez avant de réessayer.', code: 'RATE_LIMITED', statusCode: 429 }),
});

/** La plus longue des deux formes d'une clé de source : `genmoji:` et son identifiant. */
const MAX_SOURCE_KEY_LENGTH = 'genmoji:'.length + STICKER_SOURCE_KEY_LIMITS.maxGenmojiIdLength;

const resolveBodySchema = {
  type: 'object',
  required: ['sourceKey'],
  properties: {
    sourceKey: {
      type: 'string',
      maxLength: MAX_SOURCE_KEY_LENGTH,
      description: '`genmoji:<contentIdentifier>` pour un Genmoji, `sha256:<64 hexadécimaux minuscules>` des octets reçus pour tout le reste',
    },
  },
} as const;

const resolvedResponseSchema = {
  type: 'object',
  properties: {
    success: { type: 'boolean' },
    data: {
      type: 'object',
      required: ['id'],
      properties: { id: { type: 'string', nullable: true, description: 'L’identifiant opaque, ou null : source inconnue de CE compte' } },
    },
  },
} as const;

const addedResponseSchema = {
  type: 'object',
  properties: {
    success: { type: 'boolean' },
    data: {
      type: 'object',
      required: ['id', 'sticker'],
      properties: { id: { type: 'string', description: 'L’identifiant opaque' }, sticker: stickerDefinitionJsonSchema },
    },
  },
} as const;

const removedResponseSchema = {
  type: 'object',
  properties: {
    success: { type: 'boolean' },
    data: { type: 'object', properties: { id: { type: 'string' }, removed: { type: 'boolean' } } },
  },
} as const;

const publicIdParamsJsonSchema = {
  type: 'object',
  required: ['id'],
  properties: { id: { type: 'string', pattern: '^[0-9a-f]{32}$' } },
} as const;

const REGISTERED_USER_REQUIRED = { code: 'REGISTERED_USER_REQUIRED' } as const;

export type StickersRoutesOptions = {
  readonly library?: StickerLibrary;
};

type ResolveRequest = FastifyRequest<{ Body: { sourceKey?: unknown } }>;
type PublicIdRequest = FastifyRequest<{ Params: { id: string } }>;

function sendAdded(reply: FastifyReply, outcome: AddStickerOutcome) {
  switch (outcome.kind) {
    case 'created':
    case 'restored':
      return sendSuccess(reply, { id: outcome.id, sticker: outcome.sticker }, { statusCode: 201 });
    case 'existing':
      return sendSuccess(reply, { id: outcome.id, sticker: outcome.sticker });
    case 'library-full':
      return sendConflict(reply, `Sticker library is full (${STICKER_LIMITS.maxCount})`, { code: STICKER_ERROR_CODES.LIBRARY_FULL });
    case 'withdrawn':
      return sendConflict(reply, 'This sticker was withdrawn by moderation', { code: STICKER_ERROR_CODES.WITHDRAWN });
    case 'refused':
      if (outcome.reason === 'too-large') return sendPayloadTooLarge(reply, 'Image too large for a sticker', { code: STICKER_ERROR_CODES.TOO_LARGE });
      if (outcome.reason === 'not-convertible') {
        return sendError(reply, 422, 'This image cannot become a sticker', { code: STICKER_ERROR_CODES.NOT_CONVERTIBLE });
      }
      return sendUnsupportedMediaType(reply, 'Not an image that can become a sticker', { code: STICKER_ERROR_CODES.NOT_AN_IMAGE });
  }
}

export async function stickersRoutes(fastify: FastifyInstance, options: StickersRoutesOptions = {}) {
  const library =
    options.library ??
    new StickerLibrary({
      prisma: fastify.prisma,
      files: diskStickerFileStore(process.env.UPLOAD_PATH || '/app/uploads'),
      announce: stickerLibraryAnnouncer(fastify),
    });

  fastify.post(
    '/resolve',
    {
      onRequest: [fastify.authenticate],
      config: { rateLimit: perAccount('resolve', STICKER_RESOLVE_RATE) },
      schema: {
        description:
          'Cette source est-elle déjà dans MA bibliothèque ? (#23143) — `sourceKey` est l’identité calculée par le client avant toute conversion. ' +
          'Rend l’identifiant opaque, ou `null` : la source d’un autre compte rend `null`, comme une source inconnue.',
        tags: ['stickers'],
        summary: 'Resolve a sticker source',
        body: resolveBodySchema,
        response: {
          200: resolvedResponseSchema,
          400: errorResponseSchema,
          401: errorResponseSchema,
          403: errorResponseSchema,
          429: errorResponseSchema,
          500: errorResponseSchema,
        },
      },
    },
    async (request: ResolveRequest, reply: FastifyReply) => {
      const userId = stickerOwnerId(request);
      if (!userId) return sendForbidden(reply, 'Registered user required', REGISTERED_USER_REQUIRED);
      const sourceKey = readStickerSourceKey(request.body?.sourceKey);
      if (sourceKey === null) return sendBadRequest(reply, 'Invalid sticker source key', { code: 'VALIDATION_ERROR' });
      try {
        return sendSuccess(reply, { id: await library.resolve(userId, sourceKey) });
      } catch (error) {
        logError(fastify.log, '[POST /stickers/resolve]', error);
        return sendInternalError(reply, 'Error resolving sticker');
      }
    },
  );

  fastify.post(
    '/',
    {
      onRequest: [fastify.authenticate],
      config: { rateLimit: perAccount('upload', STICKER_UPLOAD_RATE) },
      schema: {
        description:
          'Range une source dans MA bibliothèque, une fois (#23143) — multipart `file` et `sourceKey`, champs `origin`, `name`, ' +
          '`description` (celle d’un Genmoji) et `semantics` facultatifs. Le portail des actifs ramène l’image en WebP de 512 px, sans ' +
          'métadonnée. 201 à la création, et quand la source revient après un retrait ; 200 quand elle était déjà rangée, sans reconversion.',
        tags: ['stickers'],
        summary: 'Add a sticker source',
        consumes: ['multipart/form-data'],
        response: {
          200: addedResponseSchema,
          201: addedResponseSchema,
          400: errorResponseSchema,
          401: errorResponseSchema,
          403: errorResponseSchema,
          409: errorResponseSchema,
          413: errorResponseSchema,
          415: errorResponseSchema,
          422: errorResponseSchema,
          429: errorResponseSchema,
          500: errorResponseSchema,
          503: errorResponseSchema,
        },
      },
    },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const userId = stickerOwnerId(request);
      if (!userId) return sendForbidden(reply, 'Registered user required', REGISTERED_USER_REQUIRED);
      if (!request.isMultipart()) return sendBadRequest(reply, 'Expected multipart/form-data', { code: 'VALIDATION_ERROR' });
      try {
        const upload = await readStickerUpload(request);
        if (upload === null) return sendBadRequest(reply, 'No image provided', { code: 'VALIDATION_ERROR' });
        const sourceKey = readStickerSourceKey(upload.fields['sourceKey']);
        if (sourceKey === null) return sendBadRequest(reply, 'Invalid sticker source key', { code: 'VALIDATION_ERROR' });
        const outcome = await library.add(userId, {
          bytes: upload.bytes,
          sourceKey,
          origin: stickerOriginSchema.parse(upload.fields['origin']),
          name: upload.fields['name'] ?? null,
          description: upload.fields['description'] ?? null,
          semantics: stickerSemanticsField(upload.fields['semantics']),
        });
        return sendAdded(reply, outcome);
      } catch (error) {
        if ((error as { code?: unknown }).code === 'FST_REQ_FILE_TOO_LARGE') {
          return sendPayloadTooLarge(reply, 'Image too large for a sticker', { code: STICKER_ERROR_CODES.TOO_LARGE });
        }
        if (error instanceof StickerImageConverterUnavailableError) {
          logError(fastify.log, '[POST /stickers] conversion indisponible', error);
          return sendError(reply, 503, 'Sticker conversion is unavailable', { code: STICKER_ERROR_CODES.CONVERTER_UNAVAILABLE });
        }
        logError(fastify.log, '[POST /stickers]', error);
        return sendInternalError(reply, 'Error adding sticker');
      }
    },
  );

  fastify.delete(
    '/:id',
    {
      onRequest: [fastify.authenticate],
      schema: {
        description:
          'Retire un sticker de MA bibliothèque, désigné par son identifiant opaque (#23143) — suppression LOGIQUE : il n’est plus ' +
          'listé ni résolu ; un message qui le cite garde son rendu. Le sticker d’un autre compte rend le même 404 qu’un inconnu.',
        tags: ['stickers'],
        summary: 'Remove a sticker',
        params: publicIdParamsJsonSchema,
        response: {
          200: removedResponseSchema,
          400: errorResponseSchema,
          401: errorResponseSchema,
          403: errorResponseSchema,
          404: errorResponseSchema,
          500: errorResponseSchema,
        },
      },
    },
    async (request: PublicIdRequest, reply: FastifyReply) => {
      const userId = stickerOwnerId(request);
      if (!userId) return sendForbidden(reply, 'Registered user required', REGISTERED_USER_REQUIRED);
      const { id } = request.params;
      if (!isStickerPublicId(id)) return sendBadRequest(reply, 'Invalid sticker id', { code: 'VALIDATION_ERROR' });
      try {
        if (!(await library.removeByPublicId(userId, id))) return sendNotFound(reply, 'Sticker not found', { code: STICKER_ERROR_CODES.NOT_FOUND });
        return sendSuccess(reply, { id, removed: true });
      } catch (error) {
        logError(fastify.log, '[DELETE /stickers/:id]', error);
        return sendInternalError(reply, 'Error removing sticker');
      }
    },
  );
}
