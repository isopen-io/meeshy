/**
 * LA TABLE DES COMBINAISONS DES PACKS PUBLIÉS (#22861) — `GET /api/v1/sticker-combinations`.
 *
 * Deux moitiés de sticker envoyées par deux personnes affichent un sticker
 * entier. Le catalogue Meeshy publie ses combinaisons dans un fichier
 * (`combinations.json`) ; celles des packs de créateurs sont servies ici, à
 * tout compte : lire une fusion n'exige pas de posséder le pack qui la
 * propose. Préfixe distinct de `/sticker-packs/` pour ne jamais croiser un
 * segment `:slug`.
 */
import type { FastifyInstance } from 'fastify';
import { stickerCombinationsReader, type StickerCombinationsReaderOptions } from '../services/packs/stickerPackCombinations';
import { sendSuccess } from '../utils/response.js';
import { PACK_ERRORS, packEnvelope, packRouteGuard } from './pack-routes';
import { stickerCombinationProperties, stickerPackItemJsonSchema } from './sticker-packs';

/** Un client garde la table et la relit de temps en temps, comme le catalogue : cinq minutes suffisent à épargner un rafraîchissement en rafale. */
export const STICKER_COMBINATIONS_CACHE_CONTROL = 'private, max-age=300';

const publishedCombinationJsonSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['key', 'a', 'b', 'fusion', 'fusionItem'],
  properties: {
    ...stickerCombinationProperties,
    fusionItem: { ...stickerPackItemJsonSchema, description: 'Le sticker entier, tel que le sert son pack : image, et film s’il en a un' },
  },
} as const;

const tableJsonSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['version', 'combinations'],
  properties: {
    version: { type: 'integer', enum: [1] },
    combinations: { type: 'array', items: publishedCombinationJsonSchema },
  },
} as const;

export async function stickerCombinationsRoutes(fastify: FastifyInstance, options: StickerCombinationsReaderOptions = {}) {
  const table = stickerCombinationsReader(fastify.prisma, options);
  const guarded = packRouteGuard(fastify, { internalErrorMessage: 'Error reading sticker combinations' });

  fastify.get(
    '/',
    {
      onRequest: [fastify.authenticate],
      schema: {
        description:
          'La table des combinaisons de stickers des packs publiés (#22861) : pour chacune, les gabarits de ses deux moitiés, ' +
          'celui du sticker entier que leur réunion affiche, et ce sticker lui-même. Dans l’ordre de publication des packs : ' +
          'la première combinaison publiée l’emporte. Servie à tout compte, qu’il possède le pack ou non ; un pack en attente ' +
          'ou refusé n’y entre jamais, et un pack tout juste publié y entre en une minute au plus. Les combinaisons du ' +
          'catalogue Meeshy sont publiées à part (`combinations.json`).',
        tags: ['stickers'],
        summary: 'List the sticker combinations of published packs',
        response: { 200: packEnvelope(tableJsonSchema), ...PACK_ERRORS },
      },
    },
    guarded('[GET /sticker-combinations]', async (_request, reply) => {
      reply.header('Cache-Control', STICKER_COMBINATIONS_CACHE_CONTROL);
      return sendSuccess(reply, await table());
    }),
  );
}
