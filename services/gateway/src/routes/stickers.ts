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
 *   - `DELETE /stickers/:id` la retire de la bibliothèque, une suppression LOGIQUE (`StickerLibrary`) ;
 *   - `GET    /stickers/:id` remet à un lecteur AUTORISÉ — le propriétaire, le lecteur d'un message qui le
 *     cite, l'audience d'une publication qui le cite — une adresse SIGNÉE, COURTE, liée à lui ; tout autre
 *     appelant reçoit le 404 d'un identifiant inconnu (`UserStickerReader`, G3b) ;
 *   - `POST   /stickers/legacy-identities` `{ identities }` traduit les identités HÉRITÉES des favoris et des
 *     récents d'un client en références (`legacyStickerIdentity.ts`, au plus 200 clés) ; la table des
 *     anciennes identités ne quitte jamais la passerelle ;
 *   - `GET    /stickers/file/:token` sert les octets de cette adresse, en rejouant la loi pour son lecteur,
 *     `Cache-Control: private` borné par l'échéance. Sans jeton de session : une `<img>` n'en envoie pas.
 *
 * L'identifiant est OPAQUE (`publicId`), celui qu'une `UserStickerRef` cite. `/me/stickers` reste la route
 * des clients d'avant la référence ; ses schémas et sa lecture du multipart sont partagés ici.
 *
 * Réservée aux comptes INSCRITS, comme `/me/stickers` : une bibliothèque se rattache à un `User.id`. Un seau
 * de débit PAR COMPTE pour chacune des deux écritures du client : la conversion d'une image fait travailler
 * la passerelle, et la résolution précède chaque envoi.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { errorResponseSchema, stickerRefResponseSchema } from '@meeshy/shared/types/api-schemas';
import {
  STICKER_LIMITS,
  STICKER_SOURCE_KEY_LIMITS,
  isStickerPublicId,
  readStickerSourceKey,
} from '@meeshy/shared/types/sticker-definition';
import path from 'node:path';
import { promises as fs } from 'node:fs';
import type { UnifiedAuthRequest } from '../middleware/auth';
import { StickerLibrary, type AddStickerOutcome } from '../services/stickers/StickerLibrary';
import { stickerLibraryAnnouncer } from '../services/stickers/stickerLibraryAnnounce';
import { StickerImageConverterUnavailableError } from '../services/stickers/stickerImage';
import { UserStickerCitations } from '../services/stickers/UserStickerCitations';
import { UserStickerReader, type StickerFileReader } from '../services/stickers/UserStickerReader';
import { mayReadUserSticker } from '../services/stickers/userStickerReadAccess';
import {
  LEGACY_IDENTITY_BATCH_MAX,
  translateLegacyIdentityKeys,
  type LegacyStickerIdentityDeps,
} from '../services/stickers/legacyStickerIdentity';
import { communityStickerPackRevisions, layeredStickerPackRevisions } from '../services/stickers/StickerPackRevisions';
import { startupPackIndex, startupStickerPackRevisions } from '../services/packs/PackIndex';
import type { StickerReader } from '../services/stickers/stickerFileSignature';
import { readSigningKeys } from '../services/attachments/readerFileSignature';
import { isAnonymousUser, type UnifiedAuthContext } from '../middleware/auth';
import { logError } from '../utils/logger';
import { enhancedLogger } from '../utils/logger-enhanced';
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

const logger = enhancedLogger.child({ module: 'StickerRoutes' });

/** Une source neuve fait convertir une image : trente par dix minutes et par compte, une rafale de collages comprise. */
export const STICKER_UPLOAD_RATE = { max: 30, timeWindow: '10 minutes' } as const;

/** Une résolution précède chaque envoi d'un sticker du clavier : une lecture d'index, généreuse, jamais illimitée. */
export const STICKER_RESOLVE_RATE = { max: 300, timeWindow: '1 minute' } as const;

/** Une remise d'adresse précède chaque affichage d'un sticker de bibliothèque : une lecture par bulle. */
export const STICKER_READ_RATE = { max: 600, timeWindow: '1 minute' } as const;

/** La migration UNIQUE des favoris et des récents d'un client : par lots de deux cents clés, jamais une boucle. */
export const STICKER_LEGACY_IDENTITY_RATE = { max: 30, timeWindow: '1 minute' } as const;

/** Les octets d'une adresse signée, sans compte : bornés par IP, SOUS le plafond global (300), car chaque requête rejoue la loi. */
export const STICKER_FILE_RATE = { max: 240, timeWindow: '1 minute' } as const;

const refusal = () => ({ success: false, error: 'Trop de demandes de stickers. Patientez avant de réessayer.', code: 'RATE_LIMITED', statusCode: 429 });

const perAccount = (bucket: string, rate: { readonly max: number; readonly timeWindow: string }) => ({
  ...rate,
  hook: 'preHandler' as const,
  skipOnError: false,
  keyGenerator: (request: FastifyRequest) => `stickers:${bucket}:${(request as UnifiedAuthRequest).authContext?.userId ?? `ip:${request.ip}`}`,
  errorResponseBuilder: refusal,
});

/**
 * Le seau d'une adresse SIGNÉE, qui n'a pas d'appelant nommé (#23143). Il DÉCLARE ses trois gardes, comme
 * `perAccount`, parce qu'une config de route qui se tait prend les paramètres GLOBAUX en silence
 * (`mergeParams` est un `Object.assign`) — et le cliquet `rate-limit-key-route-config-sweep` refuse ce silence.
 *
 * - `hook: 'onRequest'` : la clé est l'ADRESSE, donc rien n'attend `authContext` — ce seau compte au plus tôt,
 *   avant la lecture du jeton. C'est aussi la valeur héritée, donc l'ancienne forme est préservée au geste.
 * - `skipOnError: true` : fail-OPEN, à l'inverse de `perAccount`, et c'est la décision du site. Ce que ce débit
 *   borne est un VOLUME d'octets, pas une autorisation : la loi de lecture est rejouée à CHAQUE requête par
 *   `resolveFileRouteVerdict`, et le plafond global par adresse (300/min) reste posé. Un compteur en panne
 *   fermerait l'affichage de tous les stickers de toutes les bulles pour n'économiser aucune garde d'accès.
 */
const perIp = (bucket: string, rate: { readonly max: number; readonly timeWindow: string }) => ({
  ...rate,
  hook: 'onRequest' as const,
  skipOnError: true,
  keyGenerator: (request: FastifyRequest) => `stickers:${bucket}:ip:${request.ip}`,
  errorResponseBuilder: refusal,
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
  readonly reader?: UserStickerReader;
  readonly legacyIdentities?: LegacyStickerIdentityDeps;
};

const legacyIdentitiesBodySchema = {
  type: 'object',
  required: ['identities'],
  properties: {
    identities: {
      type: 'array',
      maxItems: LEGACY_IDENTITY_BATCH_MAX,
      items: { type: 'string' },
      description: 'Les clés des favoris et des récents d’un client : `emoji:<glyphe>`, `template:<gabarit>`, `mee:<id>`, `catalogue:cat.<dossier>.<nom>`, `library:<id de ligne>`',
    },
  },
} as const;

const legacyIdentitiesResponseSchema = {
  type: 'object',
  properties: {
    success: { type: 'boolean' },
    data: {
      type: 'object',
      required: ['refs'],
      properties: {
        refs: {
          type: 'array',
          description: 'Une référence par clé, dans leur ordre ; null pour une identité qui ne se traduit pas',
          items: { ...stickerRefResponseSchema, nullable: true },
        },
      },
    },
  },
} as const;

/** Les dépendances de production : les versions servies (registre puis base) et la bibliothèque du PROPRIÉTAIRE. */
const productionLegacyIdentities = (fastify: FastifyInstance, library: StickerLibrary): LegacyStickerIdentityDeps => ({
  revisions: layeredStickerPackRevisions({
    shelf: startupPackIndex(),
    official: startupStickerPackRevisions(),
    community: communityStickerPackRevisions({ prisma: fastify.prisma }),
  }),
  findOwnedStickers: (ownerId, rowIds) => library.ownedByRowIds(ownerId, rowIds),
});

const grantedResponseSchema = {
  type: 'object',
  properties: {
    success: { type: 'boolean' },
    data: {
      type: 'object',
      required: ['id', 'url', 'expiresAt', 'mimeType', 'width', 'height', 'animated'],
      properties: {
        id: { type: 'string', description: 'L’identifiant opaque' },
        url: { type: 'string', description: 'L’adresse signée, courte, liée à CE lecteur ; elle change par pas de 5 minutes — un client garde les octets sous la clé `id`, jamais sous l’adresse' },
        expiresAt: { type: 'string', format: 'date-time' },
        mimeType: { type: 'string' },
        width: { type: 'integer' },
        height: { type: 'integer' },
        animated: { type: 'boolean' },
      },
    },
  },
} as const;

const tokenParamsJsonSchema = {
  type: 'object',
  required: ['token'],
  properties: { token: { type: 'string', maxLength: 100 } },
} as const;

/** Le lecteur de l'appel : un compte inscrit, ou un invité de lien par sa participation. */
function stickerReaderOf(request: FastifyRequest): StickerReader | null {
  const authContext: UnifiedAuthContext | undefined = (request as UnifiedAuthRequest).authContext;
  if (!authContext?.isAuthenticated) return null;
  if (isAnonymousUser(authContext)) return authContext.participantId ? { kind: 'participant', participantId: authContext.participantId } : null;
  const userId = stickerOwnerId(request);
  return userId ? { kind: 'user', userId } : null;
}

/** Le disque des stickers, sans jamais sortir de sa racine : un chemin de base qui s'en échappe ne se lit pas. */
export function diskStickerFileReader(basePath: string): StickerFileReader {
  const root = path.resolve(basePath);
  return async (relativePath) => {
    const resolved = path.resolve(root, relativePath);
    if (!resolved.startsWith(`${root}${path.sep}`)) return null;
    return fs.readFile(resolved).catch(() => null);
  };
}

type ResolveRequest = FastifyRequest<{ Body: { sourceKey?: unknown } }>;
type LegacyIdentitiesRequest = FastifyRequest<{ Body: { identities?: unknown } }>;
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

  const reader =
    options.reader ??
    new UserStickerReader({
      prisma: fastify.prisma,
      law: (input) => mayReadUserSticker(fastify.prisma, new UserStickerCitations({ prisma: fastify.prisma }), input),
      keys: () => readSigningKeys(),
      readFile: diskStickerFileReader(process.env.UPLOAD_PATH || '/app/uploads'),
    });

  fastify.get(
    '/file/:token',
    {
      config: { rateLimit: perIp('file', STICKER_FILE_RATE) },
      schema: {
        description:
          'Les octets d’un sticker de bibliothèque par son adresse SIGNÉE (#23143) — le jeton lie le sticker, son lecteur et une ' +
          'échéance courte ; la loi de lecture est rejouée à chaque requête. `Cache-Control: private`. Tout refus est un 404.',
        tags: ['stickers'],
        summary: 'Get a library sticker file by signed address',
        params: tokenParamsJsonSchema,
        response: {
          200: { description: 'Les octets du sticker : image/webp, ou png / gif pour une ligne d’avant #23143', type: 'string', format: 'binary' },
          404: errorResponseSchema,
          429: errorResponseSchema,
          500: errorResponseSchema,
        },
      },
    },
    async (request: FastifyRequest<{ Params: { token: string } }>, reply: FastifyReply) => {
      try {
        const opening = await reader.open(request.params.token, new Date());
        if (opening.kind !== 'serve') return sendNotFound(reply, 'Sticker not found', { code: STICKER_ERROR_CODES.NOT_FOUND });
        return reply
          .header('Cache-Control', `private, max-age=${opening.maxAgeSeconds}`)
          .header('X-Content-Type-Options', 'nosniff')
          .type(opening.mimeType)
          .send(opening.bytes);
      } catch (error) {
        logError(fastify.log, '[GET /stickers/file/:token]', error);
        return sendInternalError(reply, 'Error reading sticker');
      }
    },
  );

  fastify.get(
    '/:id',
    {
      onRequest: [fastify.authenticate],
      config: { rateLimit: perAccount('read', STICKER_READ_RATE) },
      schema: {
        description:
          'Un sticker de bibliothèque, désigné par son identifiant opaque (#23143) — servi à son propriétaire, au lecteur d’un ' +
          'message qui le cite (règle des pièces jointes) et à l’audience d’une publication qui le cite ; à tout autre, le même ' +
          '404 qu’un inconnu. Rend une adresse SIGNÉE, courte, liée à l’appelant, jamais publique. Un sticker retiré par la ' +
          'modération n’est servi à personne.',
        tags: ['stickers'],
        summary: 'Read a library sticker',
        params: publicIdParamsJsonSchema,
        response: {
          200: grantedResponseSchema,
          400: errorResponseSchema,
          401: errorResponseSchema,
          404: errorResponseSchema,
          429: errorResponseSchema,
          500: errorResponseSchema,
          503: errorResponseSchema,
        },
      },
    },
    async (request: PublicIdRequest, reply: FastifyReply) => {
      const who = stickerReaderOf(request);
      if (!who) return sendNotFound(reply, 'Sticker not found', { code: STICKER_ERROR_CODES.NOT_FOUND });
      const { id } = request.params;
      if (!isStickerPublicId(id)) return sendBadRequest(reply, 'Invalid sticker id', { code: 'VALIDATION_ERROR' });
      try {
        const granted = await reader.grant(id, who, new Date());
        reply.header('Cache-Control', 'private, no-store');
        if (granted.kind === 'not-found') return sendNotFound(reply, 'Sticker not found', { code: STICKER_ERROR_CODES.NOT_FOUND });
        if (granted.kind === 'signing-unavailable') {
          return sendError(reply, 503, 'Sticker reading is unavailable', { code: STICKER_ERROR_CODES.SIGNING_UNAVAILABLE });
        }
        const { kind: _kind, expiresAt, ...served } = granted;
        return sendSuccess(reply, { ...served, expiresAt: expiresAt.toISOString() });
      } catch (error) {
        logError(fastify.log, '[GET /stickers/:id]', error);
        return sendInternalError(reply, 'Error reading sticker');
      }
    },
  );

  let legacyIdentities = options.legacyIdentities;

  fastify.post(
    '/legacy-identities',
    {
      onRequest: [fastify.authenticate],
      config: { rateLimit: perAccount('legacy-identities', STICKER_LEGACY_IDENTITY_RATE) },
      schema: {
        description:
          'Traduit les identités HÉRITÉES des favoris et des récents d’un client en références de sticker, à la version courante ' +
          '(#23142) : `mee.*` et `cat.*` par la table de la passerelle, `pack.<slug>.<clé>` par le manifeste courant, un glyphe en ' +
          'emoji, un sticker de bibliothèque vers son identifiant opaque pour son PROPRIÉTAIRE seulement. Au plus 200 clés ; ' +
          'une identité inconnue rend null, à sa place. Sert la migration UNIQUE des trois clients.',
        tags: ['stickers'],
        summary: 'Translate legacy sticker identities into references',
        body: legacyIdentitiesBodySchema,
        response: {
          200: legacyIdentitiesResponseSchema,
          400: errorResponseSchema,
          401: errorResponseSchema,
          429: errorResponseSchema,
          500: errorResponseSchema,
        },
      },
    },
    async (request: LegacyIdentitiesRequest, reply: FastifyReply) => {
      const keys = request.body?.identities;
      if (!Array.isArray(keys) || keys.length > LEGACY_IDENTITY_BATCH_MAX) {
        return sendBadRequest(reply, `At most ${LEGACY_IDENTITY_BATCH_MAX} identities`, { code: 'VALIDATION_ERROR' });
      }
      try {
        legacyIdentities ??= productionLegacyIdentities(fastify, library);
        const { refs, unknown } = await translateLegacyIdentityKeys(legacyIdentities, { ownerId: stickerOwnerId(request), keys });
        if (unknown > 0) logger.info('legacy sticker identities not translated', { requested: keys.length, unknown });
        reply.header('Cache-Control', 'private, no-store');
        return sendSuccess(reply, { refs });
      } catch (error) {
        logError(fastify.log, '[POST /stickers/legacy-identities]', error);
        return sendInternalError(reply, 'Error translating sticker identities');
      }
    },
  );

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
