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
 * **Chaque lecture qui passe ici annonce les capacités de l'application,
 * `list-delta` comprise** (#26643) ; seule `identity-ref` se retient (port absent, drapeau
 * coupé, page relue entière), comme `withholding(.identityRef)` sur iOS. Une
 * page lue sans `list-delta` arrive sans `updatedAt` : la liste perd son
 * filigrane et se relit page après page. Les conversations communes avec une
 * personne (`shared-conversations.ts`, même adresse) n'entrent pas dans la
 * liste et ne passent pas ici.
 *
 * La mécanique (`people/identity-ref-read.ts`), le cache de personnes et la
 * liste des capacités se chargent À LA DEMANDE, au premier appel : le morceau
 * de la liste reste sous son plafond (`budgets.json` › `conversations`).
 */
export type ListHeaders = Readonly<Record<string, string>>;

export function readListRows(
  deps: { readonly source?: string; readonly transport: HttpTransport; readonly identityRefs?: IdentityRefPort },
  read: (headers: ListHeaders) => Promise<ApiResult<readonly Conversation[]>>,
): Promise<ApiResult<readonly Conversation[]>> {
  const ofSession = deps.source !== 'fixtures' && deps.transport === httpTransport;
  return import('@/lib/people/web-identity-ref-port').then(({ readListWithIdentityRefs, webIdentityRefPort }) =>
    readListWithIdentityRefs(deps.identityRefs ?? (ofSession ? webIdentityRefPort : undefined), read),
  );
}
