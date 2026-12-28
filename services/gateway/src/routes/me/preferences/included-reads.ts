/**
 * LE RETOUR DANS L'APPLICATION EN UNE LECTURE (C20, #26646).
 *
 * `GET /me/preferences?include=categories,conversations,consents,translation-display`
 * ajoute à `data` un objet `included`, un bloc par nom : exactement le `data` de
 * la route unitaire, sous son schéma. Un bloc en panne est ABSENT, jamais vide :
 * le client relit alors sa route. Les règles de traduction gardent leur relecture
 * à chaque retour (#26310) : elle passe par ici.
 *
 * Les deux listes rendent leur PREMIÈRE page, au plafond de leur route
 * ({@link INCLUDED_PAGE_SIZE}) : une liste pleine à ce compte a peut-être une
 * suite, que le client lit par la route unitaire.
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';

import type { ConsentValidationService } from '../../../services/ConsentValidationService';
import { translationDisplayRulesFor } from '../../../services/translation-display/translationDisplayRules';
import { blocksSchema, composeBlocks, type AggregateBlocks } from '../../../utils/aggregate-blocks';
import { logError } from '../../../utils/logger.js';
import { parseTokenList } from '../../../utils/sparse-fieldset';
import { conversationPreferencesSchema, listConversationPreferences } from '../../conversation-preferences';
import { translationDisplayDocumentSchema } from '../../translation-display';
import { consentsDataSchema, readMyConsents } from '../consents';
import { conversationCategorySchema, listCategories } from './categories';

export const INCLUDED_PAGE_SIZE = 100;
export const PREFERENCE_INCLUDES = ['categories', 'conversations', 'consents', 'translation-display'] as const;
export type PreferenceInclude = (typeof PREFERENCE_INCLUDES)[number];

type ReadParams = { readonly userId: string };

const FIRST_PAGE = { limit: INCLUDED_PAGE_SIZE, offset: 0 } as const;

const firstPageOf = <T extends object>(items: T) => ({ type: 'array', items }) as const;

const consentsOf = async (fastify: FastifyInstance, service: ConsentValidationService, userId: string) => {
  const consents = await readMyConsents(fastify.prisma, service, userId);
  if (!consents) throw new Error('account not found');
  return consents;
};

export function includedReads(fastify: FastifyInstance, consentService: ConsentValidationService) {
  const { prisma } = fastify;
  const blocks: AggregateBlocks<PreferenceInclude, ReadParams> = {
    categories: {
      schema: firstPageOf(conversationCategorySchema),
      read: ({ userId }) => listCategories(prisma, userId, FIRST_PAGE),
    },
    conversations: {
      schema: firstPageOf(conversationPreferencesSchema),
      read: ({ userId }) => listConversationPreferences(prisma, userId, FIRST_PAGE),
    },
    consents: { schema: consentsDataSchema, read: ({ userId }) => consentsOf(fastify, consentService, userId) },
    'translation-display': { schema: translationDisplayDocumentSchema, read: () => translationDisplayRulesFor(prisma).document() },
  };

  const schema = { ...blocksSchema(blocks), description: 'Present only with `include`: each named block is exactly the `data` of its own route; a failing block is absent' };

  return {
    schema,
    /** `undefined` sans `include` : la réponse est alors celle d'avant, clé comprise. */
    read: async (request: FastifyRequest, raw: string | undefined, userId: string) => {
      if (raw === undefined) return undefined;
      return composeBlocks({
        blocks,
        requested: parseTokenList(raw, PREFERENCE_INCLUDES),
        params: { userId },
        request,
        onFailure: (name, error) => logError(fastify.log, `Included preferences: ${name} not served`, error),
      });
    },
  };
}
