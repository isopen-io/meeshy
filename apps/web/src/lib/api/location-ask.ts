import * as relationsEndpoints from '@meeshy/shared/api/endpoints/relations';
import { SHARED_LOCATION_ERROR_CODES } from '@meeshy/shared/types/shared-location-constants';

import type { DataSource } from './config';
import type { HttpTransport } from './http';

/**
 * **« TU ES OÙ ? » — LA DEMANDE** (#23175, #23316, iso `LocationAskCenter.ask` sans position jointe) : le jumeau REST
 * de `location:ask`, `POST /relations/:userId/location/ask`. La passerelle juge seule la loi de la paire (dès Ami) et
 * la cadence (une demande par paire toutes les 30 minutes) ; ce client ne rejuge rien et dit chaque refus par son nom.
 *
 * La demande part sans `own` : le web ne joint pas encore sa position (le contrat la rend facultative), et la
 * réception d'une demande comme la réponse Oui / Non vivent dans leur propre lot.
 */

export type LocationAskDeps = { readonly source: DataSource; readonly transport: HttpTransport };

export type LocationAskOutcome = 'sent' | 'too-soon' | 'forbidden' | 'unavailable' | 'offline' | 'failed';

const REFUSALS: Readonly<Record<string, LocationAskOutcome>> = {
  [SHARED_LOCATION_ERROR_CODES.REQUEST_TOO_SOON]: 'too-soon',
  [SHARED_LOCATION_ERROR_CODES.REQUEST_FORBIDDEN]: 'forbidden',
  [SHARED_LOCATION_ERROR_CODES.UNAVAILABLE]: 'unavailable',
};

export async function askWhereAreYou({ deps, userId }: { readonly deps: LocationAskDeps; readonly userId: string }): Promise<LocationAskOutcome> {
  if (__FIXTURES__ && deps.source === 'fixtures') return 'failed';
  const result = await deps.transport.request<unknown>({ method: 'POST', path: relationsEndpoints.byUserIdLocationAsk(userId), body: {} });
  if (result.ok) return 'sent';
  const named = result.code === undefined ? undefined : REFUSALS[result.code];
  if (named !== undefined) return named;
  return result.status === 0 ? 'offline' : 'failed';
}
