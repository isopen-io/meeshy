import { CAPABILITIES_HEADER } from '@/lib/api/capabilities';
import { httpTransport } from '@/lib/api/client';
import type { ApiResult } from '@/lib/api/http';
import { createIdentityResolver, loadPersonIdentities } from '@/lib/api/person-identities';

import { identityRefAnnounced } from './identity-ref-flag';
import { IDENTITY_REF_HEADER_VALUE, readWithIdentityRefs, type IdentityRefPort } from './identity-ref-read';
import { knownPeople } from './known-people-instance';

/** Le port `identity-ref` de l'application : le cache de l'onglet, le transport de la session, le drapeau de construction. */
export const webIdentityRefPort: IdentityRefPort = {
  enabled: identityRefAnnounced(import.meta.env),
  store: knownPeople,
  resolver: createIdentityResolver({ store: knownPeople, load: (ids) => loadPersonIdentities(httpTransport, ids) }),
};

/** La lecture d'une page de liste sous `identity-ref`, chargée à la demande par `api/list-identity-refs.ts`. */
export function readListWithIdentityRefs<Row extends { readonly participants?: unknown; readonly lastMessage?: unknown }>(
  port: IdentityRefPort | undefined,
  read: (headers: Readonly<Record<string, string>> | undefined) => Promise<ApiResult<readonly Row[]>>,
): Promise<ApiResult<readonly Row[]>> {
  return readWithIdentityRefs(port ?? webIdentityRefPort, (announce) => read(announce ? { [CAPABILITIES_HEADER]: IDENTITY_REF_HEADER_VALUE } : undefined), {
    of: (rows) => rows,
    with: (_rows, hydrated) => hydrated,
  });
}
