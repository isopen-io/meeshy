import { IDENTITY_REF_SURFACE_CAPABILITIES } from '@meeshy/shared/utils/person-identity';

import { CAPABILITIES_HEADER } from '@/lib/api/capabilities';
import { httpTransport } from '@/lib/api/client';
import type { ApiResult, HttpRequest, HttpTransport } from '@/lib/api/http';
import { createIdentityResolver, loadPersonIdentities } from '@/lib/api/person-identities';
import type { PeopleSurface } from '@/lib/api/surface-identity-refs';

import { identityRefAnnounced } from './identity-ref-flag';
import { IDENTITY_REF_HEADER_VALUE, readPeopleWithIdentityRefs, readWithIdentityRefs, type IdentityRefPort } from './identity-ref-read';
import { knownPeople, knownPeopleRestored } from './known-people-instance';

/** Le port `identity-ref` de l'application : le cache de l'onglet, le transport de la session, le drapeau de construction. */
export const webIdentityRefPort: IdentityRefPort = {
  enabled: identityRefAnnounced(import.meta.env),
  store: knownPeople,
  resolver: createIdentityResolver({ store: knownPeople, load: (ids) => loadPersonIdentities(httpTransport, ids) }),
  restored: knownPeopleRestored,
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

const announcing = (request: HttpRequest, surface: PeopleSurface): HttpRequest => {
  const announced = request.headers?.[CAPABILITIES_HEADER];
  const token = IDENTITY_REF_SURFACE_CAPABILITIES[surface];
  return { ...request, headers: { ...request.headers, [CAPABILITIES_HEADER]: announced === undefined ? token : `${announced},${token}` } };
};

/** La lecture d'une page de messages, de fil ou de commentaires, chargée à la demande par `api/surface-identity-refs.ts`. */
export const readSurfaceWithIdentityRefs = <T,>(port: IdentityRefPort | undefined, transport: HttpTransport, surface: PeopleSurface, request: HttpRequest): Promise<ApiResult<T>> =>
  readPeopleWithIdentityRefs(port ?? webIdentityRefPort, (announce) => transport.request<T>(announce ? announcing(request, surface) : request));
