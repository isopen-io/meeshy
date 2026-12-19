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
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { stickerCombinationsReader, type StickerCombinationsReaderOptions } from '../services/packs/stickerPackCombinations';
import { ifNoneMatchMatches } from '../utils/etag';
import { sendSuccess } from '../utils/response.js';
import { PACK_ERRORS, packEnvelope, packRouteGuard } from './pack-routes';
import { stickerCombinationProperties, stickerPackItemJsonSchema } from './sticker-packs';

/**
 * Un client garde la table et la relit de temps en temps, comme le catalogue : cinq minutes sans rien demander, puis
 * une revalidation par son empreinte (`ETag`), qui rend 304 tant que la table n'a pas changé.
 */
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
          'ou refusé n’y entre jamais. La passerelle relit la table au plus une fois par minute, et un client peut la ' +
          'garder cinq minutes : un pack tout juste publié s’y lit en six minutes au plus. Servie avec son empreinte ' +
          '(`ETag`) : 304 sans corps à qui la présente dans `If-None-Match`. Bornée aux premières combinaisons publiées. ' +
          'Les combinaisons du catalogue Meeshy sont publiées à part (`combinations.json`).',
        tags: ['stickers'],
        summary: 'List the sticker combinations of published packs',
        response: { 200: packEnvelope(tableJsonSchema), 304: { description: 'Non modifiée — l’empreinte correspond', type: 'null' }, ...PACK_ERRORS },
      },
    },
    guarded('[GET /sticker-combinations]', async (request: FastifyRequest, reply: FastifyReply) => {
      const served = await table();
      reply.header('Cache-Control', STICKER_COMBINATIONS_CACHE_CONTROL);
      reply.header('ETag', served.etag);
      if (ifNoneMatchMatches(request.headers['if-none-match'], served.etag)) return reply.code(304).send();
      return sendSuccess(reply, served.table);
    }),
  );
}
