import type { FastifyInstance, FastifyRequest } from 'fastify';
import { DEVICE_SETTINGS_DOMAINS, type DeviceSettingsDomain } from '@meeshy/shared/types/grouped-settings';
import { blocksSchema, composeBlocks, requestedBlocks } from '../../utils/aggregate-blocks';
import { logError } from '../../utils/logger';
import { sendInternalError, sendSuccess } from '../../utils/response';
import { errorResponses, relationLimiter } from '../relations/shared';
import { callAvailabilitySettingsBlock } from './call-availability';
import { activitySettingsBlock } from './device-activity';
import { batterySettingsBlock } from './device-battery';
import { callSettingsBlock } from './device-call';
import { motionSettingsBlock } from './device-motion';
import { reachabilitySettingsBlock } from './device-reachability';
import type { DeviceSettingsBlock } from './device-settings-block';
import { sleepSettingsBlock } from './device-sleep';
import { timeZoneSettingsBlock } from './device-time-zone';
import { fallSettingsBlock } from './health-fall';
import { unwellSettingsBlock } from './health-unwell';
import { sosSettingsBlock } from './sos';
import { wellnessSettingsBlock } from './wellness';

/**
 * MES RÉGLAGES DE PARTAGE EN UNE RÉPONSE (#26646) : `GET /me/device/settings?domains=battery,sleep,…`, ce
 * que l'écran Moi lisait en douze requêtes. Aucune règle ici : chaque bloc est le `data` de sa route, sous
 * son compteur, et un bloc limité ou en panne est ABSENT. Mon réglage de position n'y est pas : il se pose
 * par personne, et se lit avec les autres réglages de cette personne (`GET /relations/:userId/settings`).
 */
export default async function deviceSettingsMeRoutes(fastify: FastifyInstance): Promise<void> {
  const reads = relationLimiter(fastify, 'me:settings:r', 30);
  const blocks: Readonly<Record<DeviceSettingsDomain, DeviceSettingsBlock>> = {
    activity: activitySettingsBlock(fastify),
    battery: batterySettingsBlock(fastify),
    call: callSettingsBlock(fastify),
    'call-availability': callAvailabilitySettingsBlock(fastify),
    fall: fallSettingsBlock(fastify),
    motion: motionSettingsBlock(fastify),
    reachability: reachabilitySettingsBlock(fastify),
    sleep: sleepSettingsBlock(fastify),
    sos: sosSettingsBlock(fastify),
    'time-zone': timeZoneSettingsBlock(fastify),
    unwell: unwellSettingsBlock(fastify),
    wellness: wellnessSettingsBlock(fastify),
  };

  fastify.get('/device/settings', {
    onRequest: [fastify.authenticate],
    preHandler: [reads.middleware()],
    schema: {
      description: 'What my devices share, in one response: `?domains=` names the settings to read, all of them when absent; an unknown name is ignored. Each block is exactly the `data` of its own route (GET /me/device/<domain>/settings, /me/health/<domain>/settings, /me/wellness/settings, /me/sos/settings, /me/call-availability), under its own quota; a block that is rate-limited or failing is absent.',
      tags: ['me'],
      summary: 'My sharing settings, grouped',
      querystring: { type: 'object', properties: { domains: { type: 'string', maxLength: 512 } } },
      response: {
        200: { type: 'object', properties: { success: { type: 'boolean' }, data: { type: 'object', properties: { domains: blocksSchema(blocks) } } } },
        ...errorResponses,
      },
      security: [{ bearerAuth: [] }],
    },
  }, async (request: FastifyRequest<{ Querystring: { domains?: string } }>, reply) => {
    try {
      const domains = await composeBlocks({
        blocks,
        requested: requestedBlocks(request.query.domains, DEVICE_SETTINGS_DOMAINS),
        params: { prisma: fastify.prisma, userId: request.user!.userId },
        request,
        onFailure: (domain, error) => logError(fastify.log, `Device settings: ${domain} not served:`, error),
      });
      return sendSuccess(reply, { domains });
    } catch (error) {
      logError(fastify.log, 'Device settings read error:', error);
      return sendInternalError(reply, 'Erreur interne du serveur');
    }
  });
}
