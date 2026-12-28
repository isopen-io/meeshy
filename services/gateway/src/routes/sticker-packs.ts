/**
 * Les PACKS de stickers — `/sticker-packs` (#9141).
 *
 *   - `GET    /sticker-packs`                    la boutique : intégrés puis publiés, avec l'état d'installation ;
 *   - `GET    /sticker-packs/installed`          les packs installés et leurs stickers (la feuille de stickers) ;
 *   - `GET    /sticker-packs/submissions`        les propositions de l'appelant, avec le mot du modérateur ;
 *   - `POST   /sticker-packs/submissions`        proposer un pack — multipart : champ `manifest` (JSON),
 *                                                 un fichier par sticker, nommé comme son `asset`, et le
 *                                                 JSON du film d'un sticker animé, nommé comme son `film` ;
 *   - `GET    /sticker-packs/pending`            la file de modération (`canModerateContent`) ;
 *   - `GET    /sticker-packs/:slug`              un pack et ses stickers ;
 *   - `PUT    /sticker-packs/:slug/install`      l'installer ; `DELETE` le retirer ;
 *   - `POST   /sticker-packs/:slug/review`       le publier ou le refuser (`canModerateContent`) ; approuver
 *                                                 publie la version suivante du slug (#23143) ;
 *   - `GET    /sticker-packs/:slug/revisions/:rev` le manifeste IMMUABLE d'une version (#23143), public ;
 *   - `GET    /sticker-packs/installed/revisions` les paires (slug, version) des packs installés (#23143) ;
 *   - `GET    /sticker-packs/aliases`            la table d'alias des stickers (#23999), publique.
 *
 * Le format et sa validation vivent dans `packages/shared/types/sticker-pack.ts`,
 * la loi dans `services/stickers/StickerPacks.ts` ; cette route n'en fait que la
 * traduction HTTP. Réservée aux comptes INSCRITS.
 *
 * Depuis LP0 (#10148), la boutique, les installés, le détail et l'installation
 * sont produits par la fabrique commune à tous les domaines de packs
 * (`registerPackRoutes`, `./pack-routes.ts`) ; seules les propositions et la
 * modération restent propres aux stickers. Formes, codes, chemins, en-têtes et
 * schémas sont identiques à l'octet (`sticker-packs-frozen-responses.test.ts`).
 *
 * Les VERSIONS des packs (#23143, #23144) passent par deux routes NOUVELLES, qui
 * ne changent aucune des réponses ci-dessus : un sticker est la référence d'un
 * item d'une version immuable (`{ pack, rev, key }`), et un client télécharge
 * une fois le manifeste de chaque version qu'il rencontre. Le manifeste est
 * PUBLIC, comme les fichiers du magasin qu'il nomme : le lire n'apprend rien de
 * qui le lit, et un cache partagé le sert à tous.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { errorResponseSchema } from '@meeshy/shared/types/api-schemas';
import { isReservedPackSlug, type PackDefault } from '@meeshy/shared/types/content-pack';
import { STICKER_LIMITS } from '@meeshy/shared/types/sticker-definition';
import { STICKER_PACK_LIMITS } from '@meeshy/shared/types/sticker-pack';

import type { UnifiedAuthRequest } from '../middleware/auth';
import { requirePermission } from '../middleware/authorize';
import { startupPackIndex, startupStickerPackRevisions, type PackIndex } from '../services/packs/PackIndex';
import { diskStickerPackAssetStore, diskStickerPackFileReader } from '../services/packs/stickerPackAssets';
import { StickerPacks } from '../services/stickers/StickerPacks';
import {
  communityStickerPackRevisions,
  installedStickerPackRevisions,
  layeredStickerPackRevisions,
  type StickerPackRevisions,
} from '../services/stickers/StickerPackRevisions';
import { STICKER_PACK_SUBMISSION_BUDGET } from '../services/stickers/stickerPackBudget';
import { startupStickerPackAliases, type ServedStickerPackAliases } from '../services/stickers/stickerPackAliases';
import { computeETag, ifNoneMatchMatches, sendWithValidator } from '../utils/etag';
import { logError } from '../utils/logger';
import {
  sendBadRequest,
  sendConflict,
  sendForbidden,
  sendInternalError,
  sendNotFound,
  sendPayloadTooLarge,
  sendSuccess,
  sendUnsupportedMediaType,
} from '../utils/response.js';
import { diskStickerFileStore } from './me/stickers';
import {
  PACK_ERRORS as ERRORS,
  packEnvelope as envelope,
  packInstallationBroadcaster,
  packPublisherJsonSchema,
  packRouteGuard,
  type PackRouteGuard,
  sendPublicationRefused,
  packSlugParamsJsonSchema as slugParamsJsonSchema,
  registerPackRoutes,
  type PackSlugRequest as SlugRequest,
} from './pack-routes';

export const STICKER_PACK_ERROR_CODES = {
  INVALID: 'STICKER_PACK_INVALID',
  ASSET_REFUSED: 'STICKER_PACK_ASSET_REFUSED',
  FILM_REFUSED: 'STICKER_PACK_FILM_REFUSED',
  FILMS_CLOSED: 'STICKER_PACK_FILMS_CLOSED',
  COMBINATIONS_CLOSED: 'STICKER_PACK_COMBINATIONS_CLOSED',
  SLUG_TAKEN: 'STICKER_PACK_SLUG_TAKEN',
  TOO_MANY_PENDING: 'STICKER_PACK_TOO_MANY_PENDING',
  TOO_LARGE: 'STICKER_PACK_TOO_LARGE',
  NOT_FOUND: 'STICKER_PACK_NOT_FOUND',
  REVISION_NOT_FOUND: 'STICKER_PACK_REVISION_NOT_FOUND',
  PUBLICATION_REFUSED: 'STICKER_PACK_PUBLICATION_REFUSED',
  SELF_REVIEW: 'STICKER_PACK_SELF_REVIEW',
} as const;

/**
 * Les fichiers d'une proposition : une image par sticker, et au plus un film à côté d'elle (#22860). Ce
 * nombre suit le plafond d'un pack ; le travail qu'une proposition coûte n'en dépend pas, son budget le
 * borne (`STICKER_PACK_SUBMISSION_BUDGET`, #23144).
 */
const MAX_SUBMISSION_FILES = STICKER_PACK_LIMITS.maxItems * 2;

/**
 * Les parties d'une proposition : ses fichiers et son manifeste. @fastify/multipart en admet 1 000 par
 * défaut, et un pack plein de 1 000 stickers ne passait pas (#23144).
 */
const MAX_SUBMISSION_PARTS = MAX_SUBMISSION_FILES + 1;

const TOO_LARGE_MULTIPART_CODES: ReadonlySet<unknown> = new Set(['FST_REQ_FILE_TOO_LARGE', 'FST_FILES_LIMIT', 'FST_PARTS_LIMIT']);

/**
 * Proposer un pack fait travailler la passerelle : chaque image est ré-encodée,
 * chaque film lu, jugé et réécrit. Dix propositions par dix minutes et par
 * compte laissent corriger un refus et reproposer, pas occuper la passerelle.
 */
export const STICKER_PACK_SUBMISSION_RATE = { max: 10, timeWindow: '10 minutes' } as const;

const submissionRateLimit = {
  ...STICKER_PACK_SUBMISSION_RATE,
  hook: 'preHandler' as const,
  skipOnError: false,
  keyGenerator: (request: FastifyRequest) => `sticker-packs:submit:${(request as UnifiedAuthRequest).authContext?.userId ?? `ip:${request.ip}`}`,
  errorResponseBuilder: () => ({ success: false, error: 'Trop de packs proposés. Patientez avant de réessayer.', code: 'RATE_LIMITED', statusCode: 429 }),
};

const zoneJsonSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    slot: { type: 'string' },
    label: { type: 'string' },
    box: {
      type: 'object',
      additionalProperties: false,
      properties: { x: { type: 'integer' }, y: { type: 'integer' }, width: { type: 'integer' }, height: { type: 'integer' } },
    },
    defaultText: { type: 'string' },
    maxLength: { type: 'integer' },
    maxLines: { type: 'integer' },
    minFontSize: { type: 'integer' },
    maxFontSize: { type: 'integer' },
    color: { type: 'string' },
    weight: { type: 'string' },
    align: { type: 'string' },
  },
} as const;

/** Un fichier dans le magasin adressé, `GET /api/v1/pack-assets/<src>` (#10188) — additif, absent tant que l'empreinte n'est pas gravée. */
const assetRefJsonSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['src', 'sha256', 'bytes'],
  properties: { src: { type: 'string' }, sha256: { type: 'string' }, bytes: { type: 'integer' } },
} as const;

/** Le film d'un sticker animé (#22860) — additif : un client qui ne le lit pas affiche l'image, comme avant. */
const filmJsonSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['fileUrl', 'sha256', 'bytes', 'frames', 'loopFrom'],
  properties: {
    fileUrl: { type: 'string', description: 'Le `.lottie`, servi par GET /attachments/file/* — lisible dès la proposition' },
    src: { type: 'string', description: 'Le même fichier dans GET /api/v1/pack-assets/<src>, une fois le pack publié' },
    sha256: { type: 'string' },
    bytes: { type: 'integer' },
    frames: { type: 'integer', description: 'La durée du film, en images à 30 par seconde' },
    loopFrom: { type: 'integer', description: 'L’image où la boucle commence : 0, ou la fin de l’entrée d’une fusion' },
  },
} as const;

export const stickerPackItemJsonSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    key: { type: 'string' },
    title: { type: 'string' },
    emoji: { type: 'string' },
    kind: { type: 'string', enum: ['static', 'cinematic', 'instant'] },
    mimeType: { type: 'string' },
    fileUrl: { type: 'string', description: 'Chemin servi par GET /attachments/file/* — l’ancien chemin, gardé pour les clients publiés (#9223)' },
    asset: { ...assetRefJsonSchema, description: 'Le même fichier, servi par GET /api/v1/pack-assets/<src> (#10188)' },
    width: { type: 'integer' },
    height: { type: 'integer' },
    zones: { type: 'array', items: zoneJsonSchema },
    film: filmJsonSchema,
  },
} as const;

const itemJsonSchema = stickerPackItemJsonSchema;

/** Une combinaison d'un pack sous sa forme publiée (#22861) : clé `<slug>.<nom>`, trois stickers nommés par leur gabarit. */
export const stickerCombinationProperties = {
  key: { type: 'string', description: '`<slug du pack>.<nom>`' },
  a: { type: 'string', description: 'Le gabarit de la moitié qui ouvre, `pack.<slug>.<clé>`' },
  b: { type: 'string', description: 'Le gabarit de la moitié qui complète' },
  fusion: { type: 'string', description: 'Le gabarit du sticker entier que leur réunion affiche' },
} as const;

const combinationJsonSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['key', 'a', 'b', 'fusion'],
  properties: stickerCombinationProperties,
} as const;

const summaryProperties = {
  slug: { type: 'string' },
  name: { type: 'string' },
  description: { type: 'string' },
  author: { type: 'string' },
  publisher: packPublisherJsonSchema,
  builtin: { type: 'boolean' },
  status: { type: 'string', enum: ['pending', 'approved', 'rejected'] },
  itemCount: { type: 'integer' },
  kinds: { type: 'array', items: { type: 'string' } },
  coverUrl: { type: 'string', nullable: true },
  cover: { ...assetRefJsonSchema, description: 'La couverture, servie par GET /api/v1/pack-assets/<src> (#10188)' },
  installed: { type: 'boolean' },
  installCount: { type: 'integer' },
} as const;

const summaryJsonSchema = { type: 'object', additionalProperties: false, properties: summaryProperties } as const;
const detailJsonSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    ...summaryProperties,
    items: { type: 'array', items: itemJsonSchema },
    combinations: { type: 'array', description: 'Les combinaisons que le pack déclare (#22861) — additif, absent quand il n’en déclare aucune', items: combinationJsonSchema },
    reviewNote: { type: 'string', nullable: true },
  },
} as const;


const invalidPackJsonSchema = {
  type: 'object',
  properties: {
    success: { type: 'boolean' },
    error: { type: 'string' },
    message: { type: 'string' },
    code: { type: 'string' },
    problems: { type: 'array', items: { type: 'object', properties: { path: { type: 'string' }, code: { type: 'string' } } } },
    reason: {
      type: 'string',
      description:
        'STICKER_PACK_PUBLICATION_REFUSED (#23143) : pourquoi l’approbation n’a rien publié — reserved-slug, slug-owned, ' +
        'asset-missing, asset-refused, asset-collision, manifest-invalid ; la proposition reste en attente',
    },
    key: { type: 'string', description: 'STICKER_PACK_FILM_REFUSED, STICKER_PACK_PUBLICATION_REFUSED : le sticker dont le fichier est refusé' },
    refusals: {
      type: 'array',
      description: 'STICKER_PACK_FILM_REFUSED, STICKER_PACK_PUBLICATION_REFUSED : ce que la loi du format, ou le portail des actifs, refuse dans ce fichier, et où',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['reason', 'path'],
        properties: {
          reason: { type: 'string' },
          path: { type: 'string' },
          found: { type: ['number', 'string'], description: 'Ce qui a été lu : une mesure, ou le mot que le format ne connaît pas' },
          limit: { type: 'number' },
        },
      },
    },
  },
} as const;


const submissionRulesJsonSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['films', 'combinations'],
  properties: { films: { type: 'boolean' }, combinations: { type: 'boolean' } },
} as const;

const reviewBodySchema = z.object({
  decision: z.enum(['approve', 'reject']),
  note: z.string().max(STICKER_PACK_LIMITS.maxReviewNoteLength).optional(),
});

export type StickerPacksRoutesOptions = {
  readonly packs?: StickerPacks;
  /** Le registre des packs officiels (#23143) ; avec `revisions`, qui en sert les versions. Ceux du démarrage par défaut. */
  readonly index?: PackIndex;
  readonly revisions?: StickerPackRevisions;
  /** La table d'alias des stickers (#23999) ; celle du dépôt par défaut. */
  readonly aliases?: ServedStickerPackAliases;
};

/** La table d'alias change avec un déploiement : une heure en cache, revalidée par son empreinte. */
export const STICKER_PACK_ALIASES_CACHE_CONTROL = 'public, max-age=3600';

/** Une version ne change jamais : un an en cache, partagé, sans jamais revalider. */
export const STICKER_PACK_REVISIONS_CACHE_CONTROL = 'public, max-age=31536000, immutable';

/** Par adresse et par minute : une feuille ouverte à froid demande un manifeste par pack installé — généreux, jamais illimité. */
export const STICKER_PACK_REVISIONS_RATE_LIMIT_MAX = 600;

const revisionRateLimit = {
  max: STICKER_PACK_REVISIONS_RATE_LIMIT_MAX,
  timeWindow: '1 minute',
  hook: 'onRequest' as const,
  skipOnError: true,
  keyGenerator: (request: FastifyRequest) => `sticker-pack-revisions:ip:${request.ip}`,
  errorResponseBuilder: () => ({
    success: false,
    statusCode: 429,
    error: 'RATE_LIMIT_EXCEEDED',
    code: 'RATE_LIMIT_EXCEEDED',
    message: 'Too many sticker pack revision requests. Please try again later.',
  }),
};

/** La version : un entier sans zéro de tête, de 1 à 2³¹−1 au plus (`STICKER_REF_LIMITS.maxRev`) — une seule adresse par version. */
const revisionParamsJsonSchema = {
  type: 'object',
  required: ['slug', 'rev'],
  properties: {
    slug: slugParamsJsonSchema.properties.slug,
    rev: { type: 'string', pattern: '^[1-9][0-9]{0,9}$' },
  },
} as const;

type RevisionRequest = FastifyRequest<{ Params: { slug: string; rev: string } }>;

const installedRevisionsJsonSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['revisions'],
  properties: {
    revisions: {
      type: 'array',
      description: 'Dans l’ordre de la feuille de stickers',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['slug', 'rev'],
        properties: { slug: { type: 'string' }, rev: { type: 'integer', description: 'La version courante du pack installé' } },
      },
    },
  },
} as const;

const notModifiedJsonSchema = { description: 'Non modifié — l’empreinte correspond', type: 'null' } as const;

/** Le registre officiel et ses versions, résolus à la première requête qui les lit : jamais au montage des routes. */
type RevisionSources = { readonly index: PackIndex; readonly revisions: StickerPackRevisions };

function registerInstalledRevisionsRoute(
  fastify: FastifyInstance,
  deps: { readonly packs: StickerPacks; readonly guarded: PackRouteGuard; readonly sources: () => RevisionSources },
) {
  const { packs, guarded, sources } = deps;
  fastify.get(
    '/installed/revisions',
    {
      onRequest: [fastify.authenticate],
      schema: {
        description:
          'Les versions des packs de stickers installés par l’appelant (#23143) : une paire (slug, version courante) par ' +
          'pack installé qui sert une version, dans l’ordre de sa feuille. Un client télécharge le manifeste de chaque ' +
          'paire qu’il n’a pas (`GET /sticker-packs/:slug/revisions/:rev`), une fois pour toutes. Servie avec son empreinte ' +
          '(`ETag` fort) : 304 sans corps à qui la présente dans `If-None-Match`, tant que les paires ne changent pas.',
        tags: ['stickers'],
        summary: 'List the revisions of my installed sticker packs',
        response: { 200: envelope(installedRevisionsJsonSchema), 304: notModifiedJsonSchema, ...ERRORS },
      },
    },
    guarded('[GET /sticker-packs/installed/revisions]', async (request, reply, viewer) => {
      const { index, revisions } = sources();
      const installed = {
        installedSlugs: (userId: string, registry: readonly PackDefault[]) => packs.catalog.installedSlugs(userId, registry),
        shelf: index,
        revisions,
      };
      const served = { revisions: await installedStickerPackRevisions(installed, viewer.userId) };
      if (sendWithValidator(request, reply, computeETag(served)) === 'not-modified') return reply;
      return sendSuccess(reply, served);
    }),
  );
}

const aliasesJsonSchema = {
  type: 'object',
  properties: {
    version: { type: 'integer' },
    publisher: { type: 'string' },
    packs: {
      type: 'object',
      description: 'Un ancien slug → son dossier et les packs qui l’ont remplacé, dans l’ordre de l’étagère',
      additionalProperties: { type: 'object', properties: { dir: { type: 'string' }, successors: { type: 'array', items: { type: 'string' } } } },
    },
    items: { type: 'object', description: 'Un ancien id de catalogue (`<dossier>.<nom>`) → `<pack>/<clé>`', additionalProperties: { type: 'string' } },
  },
} as const;

function registerAliasesRoute(fastify: FastifyInstance, aliases: () => ServedStickerPackAliases) {
  fastify.get(
    '/aliases',
    {
      config: { rateLimit: revisionRateLimit },
      schema: {
        description:
          'La table d’alias des stickers (#23999) : le découpage thématique du 2026-12-15 a renommé les packs et les ' +
          'clés du catalogue (`créateur.pack.clé`). `packs` : un ancien slug → son dossier et les packs qui l’ont ' +
          'remplacé ; `items` : un ancien id de catalogue (`<dossier>.<nom>`) → `<pack>/<clé>`. Les clients y résolvent un ' +
          'favori, un récent ou un gabarit d’hier ; une version de manifeste reste immuable et servie, l’alias ne sert qu’à ' +
          'ce qui désigne un sticker sans version. Publique, la même pour tous ; ETag fort égal au SHA-256 du fichier du ' +
          'dépôt, 304 sans corps à qui le présente dans `If-None-Match`.',
        tags: ['stickers'],
        summary: 'Get the sticker alias table',
        response: { 200: envelope(aliasesJsonSchema), 304: notModifiedJsonSchema, 429: errorResponseSchema, 500: errorResponseSchema },
      },
    },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const served = aliases();
      const etag = `"${served.sha256}"`;
      reply.header('ETag', etag);
      reply.header('Cache-Control', STICKER_PACK_ALIASES_CACHE_CONTROL);
      if (ifNoneMatchMatches(request.headers['if-none-match'], etag)) return reply.code(304).send();
      return sendSuccess(reply, served.table);
    },
  );
}

function registerRevisionManifestRoute(fastify: FastifyInstance, sources: () => RevisionSources) {
  fastify.get(
    '/:slug/revisions/:rev',
    {
      config: { rateLimit: revisionRateLimit },
      schema: {
        description:
          'Le manifeste IMMUABLE de la version `rev` du pack `slug` (#23143, #23144) : ses items, leurs variantes par ' +
          'langue et format (`.lottie`, `.webp`, servis par GET /api/v1/pack-assets/<sha16>.<format>), leurs mots-clés. ' +
          'Les octets que le magasin garde, à l’octet, vérifiés contre leur empreinte ; public, comme les fichiers qu’il ' +
          'nomme, et pour un pack payant aussi : le destinataire d’un message dessine le sticker qu’il cite sans posséder ' +
          'son pack, la possession se juge à l’envoi d’une référence, jamais à sa lecture. ' +
          '`public, max-age=31536000, immutable` et ETag fort égal à leur SHA-256, 304 sans corps à qui le ' +
          'présente dans `If-None-Match`. Une version quittée reste servie tant qu’un message peut la citer. 404 ' +
          'STICKER_PACK_REVISION_NOT_FOUND pour toute autre version, et pour un slug réservé (`user`, `emoji`, `klipy`, un ' +
          'segment d’adresse). Seau de débit propre, par adresse.',
        tags: ['stickers'],
        summary: 'Get the manifest of a sticker pack revision',
        params: revisionParamsJsonSchema,
        response: {
          200: { description: 'Les octets du manifeste, tels que le magasin les garde (JSON)', type: 'string', format: 'binary' },
          304: notModifiedJsonSchema,
          400: errorResponseSchema,
          404: errorResponseSchema,
          429: errorResponseSchema,
          500: errorResponseSchema,
        },
      },
    },
    async (request: RevisionRequest, reply: FastifyReply) => {
      const { slug, rev } = request.params;
      try {
        const file = isReservedPackSlug('sticker', slug, {}) ? null : await sources().revisions.revision(slug, Number(rev));
        if (file === null) return sendNotFound(reply, 'Sticker pack revision not found', { code: STICKER_PACK_ERROR_CODES.REVISION_NOT_FOUND });
        const etag = `"${file.sha256}"`;
        reply.header('ETag', etag);
        reply.header('Cache-Control', STICKER_PACK_REVISIONS_CACHE_CONTROL);
        reply.header('X-Content-Type-Options', 'nosniff');
        if (ifNoneMatchMatches(request.headers['if-none-match'], etag)) return reply.code(304).send();
        return reply.type('application/json; charset=utf-8').send(file.bytes);
      } catch (error) {
        logError(fastify.log, '[GET /sticker-packs/:slug/revisions/:rev]', error);
        return sendInternalError(reply, 'Error reading a sticker pack revision');
      }
    },
  );
}

type Submission = { readonly manifest: unknown; readonly assets: ReadonlyMap<string, Buffer> } | 'too-large' | 'no-manifest';

async function readSubmission(request: FastifyRequest): Promise<Submission> {
  const assets = new Map<string, Buffer>();
  let manifest: string | undefined;
  let total = 0;
  const limits = { files: MAX_SUBMISSION_FILES, parts: MAX_SUBMISSION_PARTS, fileSize: STICKER_LIMITS.maxSourceBytes + 1 };
  for await (const part of request.parts({ limits })) {
    if (part.type === 'file') {
      const bytes = await part.toBuffer();
      total += bytes.length;
      if (total > STICKER_PACK_SUBMISSION_BUDGET.receivedBytes) return 'too-large';
      assets.set(part.filename, bytes);
    } else if (part.fieldname === 'manifest' && typeof part.value === 'string') {
      manifest = part.value;
    }
  }
  if (manifest === undefined) return 'no-manifest';
  try {
    return { manifest: JSON.parse(manifest) as unknown, assets };
  } catch {
    return 'no-manifest';
  }
}

/**
 * Les versions servies : celles du registre officiel, PUIS celles que les packs de tiers ont publiées en
 * base (#23143), sous la même interface.
 */
const defaultRevisionSources = (fastify: FastifyInstance, index: PackIndex): StickerPackRevisions =>
  layeredStickerPackRevisions({ shelf: index, official: startupStickerPackRevisions(), community: communityStickerPackRevisions({ prisma: fastify.prisma }) });

export async function stickerPacksRoutes(fastify: FastifyInstance, options: StickerPacksRoutesOptions = {}) {
  let versions: RevisionSources | undefined;
  const sources = () => {
    if (versions === undefined) {
      const index = options.index ?? startupPackIndex();
      versions = { index, revisions: options.revisions ?? defaultRevisionSources(fastify, index) };
    }
    return versions;
  };
  const uploads = process.env.UPLOAD_PATH || '/app/uploads';
  const packs =
    options.packs ??
    new StickerPacks({
      prisma: fastify.prisma,
      files: diskStickerFileStore(uploads),
      broadcast: packInstallationBroadcaster(fastify),
      publication: { files: diskStickerPackFileReader(uploads), store: diskStickerPackAssetStore(uploads), official: () => sources().index },
      official: () => sources().index,
    });
  const requireModerator = requirePermission('canModerateContent');

  const guarded = packRouteGuard(fastify, {
    internalErrorMessage: 'Error handling sticker packs',
    onError: (error: unknown, reply: FastifyReply) => {
      if (TOO_LARGE_MULTIPART_CODES.has((error as { code?: unknown }).code)) {
        return sendPayloadTooLarge(reply, 'Sticker pack too large', { code: STICKER_PACK_ERROR_CODES.TOO_LARGE });
      }
      return undefined;
    },
  });

  registerPackRoutes(fastify, {
    catalog: packs.catalog,
    guard: guarded,
    basePath: '/sticker-packs',
    tags: ['stickers'],
    summaryJsonSchema,
    detailJsonSchema,
    notFound: { message: 'Sticker pack not found', code: STICKER_PACK_ERROR_CODES.NOT_FOUND },
    notRemovable: { message: 'This pack is included and cannot be removed', code: 'PACK_NOT_REMOVABLE' },
    texts: {
      list: {
        description: 'La boutique des packs de stickers (#9141) : les packs intégrés (Mee, Meo, Mee & Meo) puis les packs publiés, avec leur état d’installation.',
        summary: 'List sticker packs',
      },
      installed: {
        description: 'Les packs installés par l’appelant et leurs stickers (#9141) — un onglet par pack dans la feuille de stickers. Un pack intégré n’a pas de stickers servis : le client les dessine.',
        summary: 'List my installed sticker packs',
      },
      detail: {
        description: 'Un pack de stickers et ses stickers (#9141). Un pack non publié n’est servi qu’à son auteur et aux modérateurs.',
        summary: 'Get a sticker pack',
      },
      install: {
        description: 'Installe un pack de stickers publié (#9141), ou un pack officiel versionné, au geste de l’utilisateur (#23246).',
        summary: 'Install a sticker pack',
      },
      uninstall: { description: 'Retire un pack de stickers — intégré ou officiel retirable compris (#9141, #23246).', summary: 'Uninstall a sticker pack' },
    },
  });

  fastify.get(
    '/submissions',
    {
      onRequest: [fastify.authenticate],
      schema: {
        description: 'Les packs proposés par l’appelant, du plus récent au plus ancien, avec leur état et le mot du modérateur (#9141).',
        tags: ['stickers'],
        summary: 'List my sticker pack submissions',
        response: { 200: envelope({ type: 'array', items: detailJsonSchema }), ...ERRORS },
      },
    },
    guarded('[GET /sticker-packs/submissions]', async (_request, reply, viewer) => sendSuccess(reply, await packs.submissions(viewer.userId))),
  );

  fastify.get(
    '/submissions/rules',
    {
      onRequest: [fastify.authenticate],
      schema: {
        description:
          'Ce que le dépôt d’un pack admet aujourd’hui (#22860) : `films` et `combinations` disent si leur dépôt est ouvert. ' +
          'L’outil de dépôt le lit avant d’offrir de joindre un film ou de déclarer une combinaison. Jamais gardée en cache.',
        tags: ['stickers'],
        summary: 'Read what a sticker pack submission may carry',
        response: { 200: envelope(submissionRulesJsonSchema), ...ERRORS },
      },
    },
    guarded('[GET /sticker-packs/submissions/rules]', async (_request, reply) => {
      reply.header('Cache-Control', 'no-store');
      return sendSuccess(reply, packs.submissionRules());
    }),
  );

  fastify.post(
    '/submissions',
    {
      onRequest: [fastify.authenticate],
      config: { rateLimit: submissionRateLimit },
      schema: {
        description:
          'Propose un pack de stickers (#9141) — multipart : champ `manifest` (JSON, `StickerPackManifest`) et un fichier ' +
          'par sticker, nommé comme son `asset`. Le manifeste est validé par `validateStickerPackManifest` (zones de texte ' +
          'des Instants comprises : le texte le plus long admis doit tenir) ; chaque image est ré-encodée et son genre ' +
          'confronté à son animation réelle. Le manifeste peut déclarer des `combinations` (#22861) : deux moitiés et le ' +
          'sticker entier que leur réunion affiche, tous trois des stickers du pack nommés par leur clé ; un rôle qui ne ' +
          'nomme aucun sticker du pack, une clé prise deux fois ou deux stickers déjà réunis sont refusés avec le manifeste ; ' +
          'tant que le dépôt de combinaisons est fermé, une proposition qui en déclare rend 422 STICKER_PACK_COMBINATIONS_CLOSED (#22935). ' +
          'Un sticker « cinematic » peut joindre le JSON de son film, nommé comme son ' +
          '`film` (#22860) : la passerelle le juge par la loi du format ouvert (`judgeStickerFilm`) et l’empaquette ' +
          'elle-même en `.lottie` ; son image reste l’affiche. Le pack naît en attente de modération. 422 avec `problems` ' +
          'si le manifeste est refusé (STICKER_PACK_INVALID), ou avec `key` et `refusals` si un film l’est ' +
          '(STICKER_PACK_FILM_REFUSED), ou sans rien de plus tant que le dépôt de films est fermé (STICKER_PACK_FILMS_CLOSED, ' +
          '#22935). 413 STICKER_PACK_TOO_LARGE si la proposition, ou l’ensemble de ses films, pèse trop, si ses images ' +
          'ré-encodées pèsent plus qu’une proposition ne peut apporter, ou si les décoder demanderait plus de pixels ou ' +
          'd’images que son budget, lus dans leurs en-têtes une image après l’autre, avant tout décodage et seulement une ' +
          'fois le compte, le nom et les packs en attente admis (#23144). Une animation de plus de 1 250 images (10 s ' +
          'd’images de 8 ms) est refusée sans être décodée : 415 STICKER_PACK_ASSET_REFUSED. 429 RATE_LIMITED ' +
          'au-delà de dix propositions par dix minutes et par compte. 403 PUBLISHER_ACCOUNT_UNVERIFIED (compte inactif ou sans adresse ni numéro vérifié), ' +
          'PUBLISHER_NOT_OWNER (le champ `publisher` nomme un éditeur d’un autre compte) ou PUBLISHER_RESERVED (identité Meeshy) : ' +
          'le pack est rattaché à l’éditeur du compte connecté (#16274).',
        tags: ['stickers'],
        summary: 'Submit a sticker pack',
        consumes: ['multipart/form-data'],
        response: {
          201: envelope(detailJsonSchema),
          422: invalidPackJsonSchema,
          409: errorResponseSchema,
          413: errorResponseSchema,
          415: errorResponseSchema,
          429: errorResponseSchema,
          ...ERRORS,
        },
      },
    },
    guarded('[POST /sticker-packs/submissions]', async (request, reply, viewer) => {
      if (!request.isMultipart()) return sendBadRequest(reply, 'Expected multipart/form-data', { code: 'VALIDATION_ERROR' });
      const submission = await readSubmission(request);
      if (submission === 'too-large') return sendPayloadTooLarge(reply, 'Sticker pack too large', { code: STICKER_PACK_ERROR_CODES.TOO_LARGE });
      if (submission === 'no-manifest') return sendBadRequest(reply, 'A JSON manifest is required', { code: 'VALIDATION_ERROR' });

      const outcome = await packs.submit(viewer.userId, submission.manifest, submission.assets);
      switch (outcome.kind) {
        case 'submitted':
          return sendSuccess(reply, outcome.pack, { statusCode: 201 });
        case 'invalid':
          return reply.status(422).send({
            success: false,
            error: 'Invalid sticker pack',
            message: 'Invalid sticker pack',
            code: STICKER_PACK_ERROR_CODES.INVALID,
            problems: outcome.problems,
          });
        case 'asset-refused':
          return sendUnsupportedMediaType(reply, `Sticker "${outcome.key}" refused: ${outcome.reason}`, {
            code: STICKER_PACK_ERROR_CODES.ASSET_REFUSED,
          });
        case 'film-refused':
          return reply.status(422).send({
            success: false,
            error: `Film of sticker "${outcome.key}" refused`,
            message: `Film of sticker "${outcome.key}" refused`,
            code: STICKER_PACK_ERROR_CODES.FILM_REFUSED,
            key: outcome.key,
            refusals: outcome.refusals,
          });
        case 'films-closed':
          return reply.status(422).send({
            success: false,
            error: 'Sticker films cannot be submitted yet',
            message: 'Sticker films cannot be submitted yet',
            code: STICKER_PACK_ERROR_CODES.FILMS_CLOSED,
          });
        case 'combinations-closed':
          return reply.status(422).send({
            success: false,
            error: 'Sticker combinations cannot be submitted yet',
            message: 'Sticker combinations cannot be submitted yet',
            code: STICKER_PACK_ERROR_CODES.COMBINATIONS_CLOSED,
          });
        case 'too-large':
          return sendPayloadTooLarge(reply, 'Sticker pack too large', { code: STICKER_PACK_ERROR_CODES.TOO_LARGE });
        case 'slug-taken':
          return sendConflict(reply, 'This sticker pack name is taken', { code: STICKER_PACK_ERROR_CODES.SLUG_TAKEN });
        case 'too-many-pending':
          return sendConflict(reply, `At most ${STICKER_PACK_LIMITS.maxPendingPerAuthor} packs can wait for review`, {
            code: STICKER_PACK_ERROR_CODES.TOO_MANY_PENDING,
          });
        case 'refused':
          return sendPublicationRefused(reply, outcome.reason);
      }
    }),
  );

  registerInstalledRevisionsRoute(fastify, { packs, guarded, sources });
  registerAliasesRoute(fastify, () => options.aliases ?? startupStickerPackAliases());
  registerRevisionManifestRoute(fastify, sources);

  fastify.get(
    '/pending',
    {
      onRequest: [fastify.authenticate, requireModerator],
      schema: {
        description: 'La file de modération des packs de stickers, la plus ancienne proposition d’abord (#9141).',
        tags: ['stickers', 'admin'],
        summary: 'List sticker packs awaiting review',
        response: { 200: envelope({ type: 'array', items: detailJsonSchema }), ...ERRORS },
      },
    },
    guarded('[GET /sticker-packs/pending]', async (_request, reply, viewer) => sendSuccess(reply, await packs.pending(viewer.userId))),
  );

  fastify.post(
    '/:slug/review',
    {
      onRequest: [fastify.authenticate, requireModerator],
      schema: {
        description:
          'Publie (`approve`) ou refuse (`reject`) un pack en attente, avec un mot facultatif pour son auteur (#9141). ' +
          'Approuver publie la version N+1 du slug, un manifeste immuable servi par `GET /sticker-packs/:slug/revisions/:rev` : ' +
          'chaque fichier repasse au portail des actifs et entre dans le magasin adressé (#23143). Si elle ne peut pas être ' +
          'publiée, 422 STICKER_PACK_PUBLICATION_REFUSED avec sa `reason` (et la `key` du sticker, les `refusals` du portail ' +
          'ou les `problems` du manifeste), et la proposition reste en attente. ' +
          'Personne ne décide de son propre pack : 403 STICKER_PACK_SELF_REVIEW.',
        tags: ['stickers', 'admin'],
        summary: 'Review a sticker pack',
        params: slugParamsJsonSchema,
        body: {
          type: 'object',
          required: ['decision'],
          properties: { decision: { type: 'string', enum: ['approve', 'reject'] }, note: { type: 'string', maxLength: STICKER_PACK_LIMITS.maxReviewNoteLength } },
        },
        response: { 200: envelope(detailJsonSchema), 422: invalidPackJsonSchema, ...ERRORS },
      },
    },
    guarded('[POST /sticker-packs/:slug/review]', async (request: SlugRequest, reply, viewer) => {
      const body = reviewBodySchema.safeParse(request.body);
      if (!body.success) return sendBadRequest(reply, 'Invalid review', { code: 'VALIDATION_ERROR' });
      const outcome = await packs.review(viewer.userId, request.params.slug, body.data.decision, body.data.note ?? null);
      switch (outcome.kind) {
        case 'reviewed':
          return sendSuccess(reply, outcome.pack);
        case 'absent':
          return sendNotFound(reply, 'No sticker pack awaiting review under this name', { code: STICKER_PACK_ERROR_CODES.NOT_FOUND });
        case 'self-review':
          return sendForbidden(reply, 'A moderator cannot review their own sticker pack', { code: STICKER_PACK_ERROR_CODES.SELF_REVIEW });
        case 'publication-refused':
          return reply.status(422).send({
            success: false,
            error: `Sticker pack not published: ${outcome.refusal.reason}`,
            message: `Sticker pack not published: ${outcome.refusal.reason}`,
            code: STICKER_PACK_ERROR_CODES.PUBLICATION_REFUSED,
            ...outcome.refusal,
          });
      }
    }),
  );
}
