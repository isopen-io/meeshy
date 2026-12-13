import type { IdentityRefPort } from '@/lib/people/identity-ref-read';

import { httpTransport } from './client';
import type { ApiResult, HttpTransport } from './http';
import type { Conversation } from './types';

/**
 * **LA LECTURE DE `GET /conversations` SOUS `identity-ref`** (#23274) — la page
 * et le delta passent ici. Le port posé par l'appelant, sinon celui de
 * l'application pour le transport de la session sur la passerelle ; un témoin
 * qui passe son propre transport lit sans la capacité, sauf à poser son port.
 *
 * La mécanique (`people/identity-ref-read.ts`) et le cache de personnes se
 * chargent À LA DEMANDE, au premier appel : le morceau de la liste reste sous
 * son plafond (`budgets.json` › `conversations`).
 */
export type ListHeaders = Readonly<Record<string, string>> | undefined;

export function readListRows(
  deps: { readonly source?: string; readonly transport: HttpTransport; readonly identityRefs?: IdentityRefPort },
  read: (headers: ListHeaders) => Promise<ApiResult<readonly Conversation[]>>,
): Promise<ApiResult<readonly Conversation[]>> {
  if (deps.identityRefs === undefined && (deps.source === 'fixtures' || deps.transport !== httpTransport)) return read(undefined);
  return import('@/lib/people/web-identity-ref-port').then(({ readListWithIdentityRefs }) => readListWithIdentityRefs(deps.identityRefs, read));
}
