import type { FastifyInstance, FastifyRequest } from 'fastify';
import { RELATION_SETTINGS_DOMAINS, type RelationSettingsDomain } from '@meeshy/shared/types/grouped-settings';
import { blocksSchema, composeBlocks, requestedBlocks, type AggregateBlocks } from '../../utils/aggregate-blocks';
import { logError } from '../../utils/logger';
import { parseFieldList } from '../../utils/sparse-fieldset';
import type { PersonSettingsParams } from './blocks';
import { relationAccessLevelBlock } from './level';

export type PersonSettingsBlocks = AggregateBlocks<RelationSettingsDomain, PersonSettingsParams>;

export type SettingsInclusion = {
  readonly accessLevel?: unknown;
  readonly domains?: Partial<Record<RelationSettingsDomain, unknown>>;
};

export const inclusionProperties = (fastify: FastifyInstance, blocks: PersonSettingsBlocks) => ({
  accessLevel: relationAccessLevelBlock(fastify).schema,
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
  const { accessLevel, ...domains } = await composeBlocks({
    blocks: { ...blocks, accessLevel: relationAccessLevelBlock(fastify) },
    requested: [...requestedBlocks(include, RELATION_SETTINGS_DOMAINS), 'accessLevel'],
    params: read,
    request,
    onFailure: (block, error) => logError(fastify.log, `Relation settings: ${block} not served:`, error),
  });
  return { domains, ...(accessLevel === undefined ? {} : { accessLevel }) };
}
