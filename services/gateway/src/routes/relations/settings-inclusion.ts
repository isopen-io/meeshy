import type { FastifyInstance, FastifyRequest } from 'fastify';
import { RELATION_SETTINGS_DOMAINS, type RelationSettingsDomain } from '@meeshy/shared/types/grouped-settings';
import { RELATION_LEVELS, type RelationLevel } from '@meeshy/shared/types/relation';
import { loadRelationAccessLevel } from '../../services/relations/relationLinks';
import { blocksSchema, composeBlocks, requestedBlocks, type AggregateBlocks } from '../../utils/aggregate-blocks';
import { logError } from '../../utils/logger';
import { parseFieldList } from '../../utils/sparse-fieldset';
import type { PersonSettingsParams } from './blocks';

export type PersonSettingsBlocks = AggregateBlocks<RelationSettingsDomain, PersonSettingsParams>;

export type SettingsInclusion = {
  readonly accessLevel?: RelationLevel;
  readonly domains?: Partial<Record<RelationSettingsDomain, unknown>>;
};

export const inclusionProperties = (blocks: PersonSettingsBlocks) => ({
  accessLevel: { type: 'string', enum: [...RELATION_LEVELS] },
  domains: blocksSchema(blocks),
});

/**
 * CE QUE `?include=` AJOUTE aux réglages d'une personne (#26646) : les réglages de chaque domaine, tels que
 * leur route les sert, et le niveau auquel la loi juge la paire. Sans `include`, rien : la réponse d'avant.
 */
export async function settingsInclusion(params: {
  readonly fastify: FastifyInstance;
  readonly blocks: PersonSettingsBlocks;
  readonly request: FastifyRequest;
  readonly include: string | undefined;
  readonly read: PersonSettingsParams;
}): Promise<SettingsInclusion> {
  const { fastify, blocks, request, include, read } = params;
  if (parseFieldList(include) === null) return {};
  const [domains, accessLevel] = await Promise.all([
    composeBlocks({
      blocks,
      requested: requestedBlocks(include, RELATION_SETTINGS_DOMAINS),
      params: read,
      request,
      onFailure: (domain, error) => logError(fastify.log, `Relation settings: ${domain} not served:`, error),
    }),
    loadRelationAccessLevel(read.prisma, { viewerId: read.ownerId, otherId: read.otherId }).catch((error: unknown) => {
      logError(fastify.log, 'Relation settings: access level not served:', error);
      return undefined;
    }),
  ]);
  return { domains, ...(accessLevel === undefined ? {} : { accessLevel }) };
}
