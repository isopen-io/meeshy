import type { FastifyRequest } from 'fastify';
import { announcesCapability, CLIENT_CAPABILITIES } from '../../utils/client-capabilities';

/**
 * `updatedAt` allume la relecture différentielle (`?updatedSince=`) des clients (#9638). Les applications web livrées
 * avant `list-delta` portent une fusion restée dormante faute de ce champ : elle part d'une liste lue AVANT la requête et
 * laisserait des non-lus faux. Il n'est donc servi qu'à qui l'annonce ; les autres gardent la ligne d'avant.
 * La réponse doit porter `Vary: X-Meeshy-Capabilities`.
 */
export function rowsForDeltaReader<R extends { readonly updatedAt?: unknown }>(
  request: Pick<FastifyRequest, 'headers'>,
  rows: readonly R[],
): ReadonlyArray<Omit<R, 'updatedAt'>> {
  if (announcesCapability(request.headers, CLIENT_CAPABILITIES.listDelta)) return rows;
  return rows.map(({ updatedAt: _updatedAt, ...row }) => row);
}
