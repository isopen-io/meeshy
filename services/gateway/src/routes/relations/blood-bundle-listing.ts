import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { isDeclaredMinor } from '@meeshy/shared/utils/age';
import { bloodBundleListing, servedBloodBundleLanguage } from '@meeshy/shared/utils/blood-bundle-listing';
import { appVersionFloorPreHandler } from '../../middleware/app-version-floor';
import { RECIPIENT_LANG_SELECT, recipientLanguage } from '../../utils/recipient-language';
import { logError } from '../../utils/logger';
import { sendInternalError, sendSuccess } from '../../utils/response';
import { errorResponses, relationLimiter } from './shared';

const text = { type: 'string' } as const;
const texts = { type: 'array', items: text } as const;

/**
 * `bloodBundleListing` déclaré CHAMP PAR CHAMP : la sérialisation retire tout champ non déclaré, et
 * la liste montrée est la preuve de l'accord.
 */
export const bloodBundleListingSchema = {
  type: 'object',
  properties: {
    version: text,
    language: text,
    title: text,
    groups: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          key: text,
          title: text,
          lines: { type: 'array', items: { type: 'object', properties: { feature: text, text } } },
        },
      },
    },
    ghost: {
      type: 'object',
      properties: { text, traces: { type: 'array', items: { type: 'object', properties: { kind: text, text } } } },
    },
    statements: texts,
    minor: { type: 'string', nullable: true },
    report: text,
    versionLine: text,
    terms: text,
    privacy: text,
    accept: text,
    decline: text,
    reminder: text,
    reread: text,
    changed: text,
    catchUp: { type: 'object', properties: { title: text, body: text, accept: text } },
  },
} as const;

/**
 * CE QUE LE SANG OUVRE, SERVI PAR LA PASSERELLE (#25220, #20362) : `GET /relations/blood-bundle`. La
 * liste prête à rendre, dans la langue du lecteur ; le client y remplit `{name}` et renvoie `version`
 * à l'accord. Ne lit que le lecteur : aucun identifiant n'est accepté, l'âge de personne d'autre n'est lu.
 */
export function registerBloodBundleListing(fastify: FastifyInstance): void {
  const reads = relationLimiter(fastify, 'rel:blood-bundle:read:u', 120);

  fastify.get('/blood-bundle', {
    onRequest: [fastify.authenticate],
    preHandler: [appVersionFloorPreHandler, reads.middleware()],
    schema: {
      description: 'What the Blood level opens, ready to render in the reader language: groups, lines, what ghost mode does not hold between Bloods, statements, and the version to send back when accepting. `{name}` is left for the client.',
      tags: ['relations'],
      summary: 'The Blood bundle to show',
      querystring: { type: 'object', properties: { language: { type: 'string', maxLength: 35 } } },
      response: { 200: { type: 'object', properties: { success: { type: 'boolean' }, data: bloodBundleListingSchema } }, ...errorResponses },
      security: [{ bearerAuth: [] }],
    },
  }, async (request: FastifyRequest<{ Querystring: { language?: string } }>, reply: FastifyReply) => {
    try {
      const reader = await fastify.prisma.user.findUnique({
        where: { id: request.user!.userId },
        select: { ...RECIPIENT_LANG_SELECT, birthDate: true },
      });
      const language = servedBloodBundleLanguage(request.query.language) ?? recipientLanguage(reader, 'fr');
      return sendSuccess(reply, bloodBundleListing({ language, readerIsMinor: isDeclaredMinor(reader?.birthDate, new Date()) }));
    } catch (error) {
      logError(fastify.log, 'Blood bundle listing error:', error);
      return sendInternalError(reply, 'Erreur interne du serveur');
    }
  });
}
