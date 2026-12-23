import * as relationsEndpoints from '@meeshy/shared/api/endpoints/relations';
import type { RelationCheckAskBody, RelationCheckErrorCode, RelationCheckKind } from '@meeshy/shared/types/relation-check';

import type { DataSource } from './config';
import type { HttpTransport } from './http';

/**
 * **« TU VAS BIEN ? » ET « DISPO POUR UN APPEL ? » — LA DEMANDE** (#25271, iso `RelationCheckService.ask` d'iOS #25269) :
 * `POST /relations/:userId/check/ask` `{ kind }`. La passerelle juge seule la loi de la paire et la cadence (une
 * demande par paire et par type toutes les 10 minutes) ; ce client ne rejuge rien et dit chaque refus par son nom,
 * comme `RelationCheckAskOutcome.refused` : le code d'abord, le statut HTTP à défaut.
 *
 * Les codes sont REJOUÉS ici, typés par le contrat : `@meeshy/shared/types/relation-check` porte ses schémas `zod`
 * classiques, qu'une valeur importée tirerait jusqu'au paquet (`no-classic-zod.test.ts`). Le témoin les confronte au
 * contrat.
 */

export type RelationCheckDeps = { readonly source: DataSource; readonly transport: HttpTransport };

export type RelationCheckAskOutcome = 'sent' | 'too-soon' | 'forbidden' | 'unavailable' | 'offline' | 'failed';

export const RELATION_CHECK_REFUSALS = {
  RELATION_CHECK_TOO_SOON: 'too-soon',
  RELATION_CHECK_FORBIDDEN: 'forbidden',
} as const satisfies Partial<Readonly<Record<RelationCheckErrorCode, RelationCheckAskOutcome>>>;

const BY_CODE: Readonly<Record<string, RelationCheckAskOutcome>> = RELATION_CHECK_REFUSALS;

const BY_STATUS: Readonly<Record<number, RelationCheckAskOutcome>> = { 0: 'offline', 429: 'too-soon', 403: 'forbidden', 404: 'unavailable', 503: 'unavailable' };

export async function askRelationCheck({ deps, userId, kind }: { readonly deps: RelationCheckDeps; readonly userId: string; readonly kind: RelationCheckKind }): Promise<RelationCheckAskOutcome> {
  if (__FIXTURES__ && deps.source === 'fixtures') return 'failed';
  const body: RelationCheckAskBody = { kind };
  const result = await deps.transport.request<unknown>({ method: 'POST', path: relationsEndpoints.byUserIdCheckAsk(userId), body });
  if (result.ok) return 'sent';
  const named = result.code === undefined ? undefined : BY_CODE[result.code];
  return named ?? BY_STATUS[result.status] ?? 'failed';
}
