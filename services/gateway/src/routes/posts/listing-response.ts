import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { CursorPaginationMeta, PaginationMeta, ResponseMeta } from '@meeshy/shared/types';
import { FEED_REQUEST_ID_HEADER, RANKING_SOURCE_OF_SCOPE, newFeedRequestId, withRankingSource, type RankedScope } from '../../services/social/listingContext';
import { sendWithETag } from '../../utils/etag';
import { sendSuccess } from '../../utils/response';
import { servedPeopleForSurface } from '../identity-ref-surfaces';

/**
 * LA SORTIE D'UNE PAGE DE LISTING — les onze scopes de `GET /social/posts` et les routes historiques des
 * hashtags, des sons et des lieux (#4346) : chaque élément avec sa source de classement, la page avec son
 * identifiant (#10501), les personnes connues réduites pour un client `identity-ref-feed` (#23294).
 *
 * L'identifiant est neuf à chaque lecture. Haché avec le corps, il rendait chaque lecture unique et aucun
 * fil ne se relisait en 304 (#26655) : le validateur se calcule donc sur la page SANS lui. Il voyage au
 * corps, comme avant, et en en-tête, seul endroit où un 304 le porte ; c'est l'en-tête qui désigne la
 * lecture en cours, le corps d'une page gardée porte celui de la lecture d'avant.
 */
export async function sendListingPage(params: {
  readonly fastify: FastifyInstance;
  readonly request: FastifyRequest;
  readonly reply: FastifyReply;
  readonly scope: RankedScope;
  readonly items: readonly unknown[];
  readonly pagination: PaginationMeta | CursorPaginationMeta;
  readonly meta?: Partial<ResponseMeta>;
}): Promise<void> {
  const { fastify, request, reply, scope, items, pagination, meta = {} } = params;
  const data = await servedPeopleForSurface(fastify, request, reply, 'feed', withRankingSource(items, RANKING_SOURCE_OF_SCOPE[scope]));
  const feedRequestId = newFeedRequestId();
  reply.header(FEED_REQUEST_ID_HEADER, feedRequestId);
  if (sendWithETag(request, reply, { data, pagination, meta })) return;
  const servedMeta: Partial<ResponseMeta> & { readonly feedRequestId: string } = { ...meta, feedRequestId };
  sendSuccess(reply, data, { pagination, meta: servedMeta });
}
