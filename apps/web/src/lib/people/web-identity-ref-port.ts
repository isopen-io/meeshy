import { CAPABILITIES_HEADER, capabilitiesHeaders } from '@/lib/api/capabilities';
import { httpTransport } from '@/lib/api/client';
import type { ApiResult } from '@/lib/api/http';
import type { ListHeaders } from '@/lib/api/list-identity-refs';
import { createIdentityResolver, loadPersonIdentities } from '@/lib/api/person-identities';

import { AUTHORED_SURFACES, type AuthoredSurface } from './authored-identity-refs';
import { identityRefAnnounced } from './identity-ref-flag';
import {
  IDENTITY_REF_HEADER_VALUE,
  MESSAGE_ROWS,
  MESSAGES_IDENTITY_REF_CAPABILITY,
  readSurfaceWithIdentityRefs,
  readWithIdentityRefs,
  type IdentityRefPort,
} from './identity-ref-read';
import { knownPeople, knownPeopleRestored } from './known-people-instance';

/** Le port `identity-ref` de l'application : le cache de l'onglet, le transport de la session, le drapeau de construction. */
export const webIdentityRefPort: IdentityRefPort = {
  enabled: identityRefAnnounced(import.meta.env),
  store: knownPeople,
  resolver: createIdentityResolver({ store: knownPeople, load: (ids) => loadPersonIdentities(httpTransport, ids) }),
  restored: knownPeopleRestored,
};

/** La lecture d'une page de liste, chargée à la demande par `api/list-identity-refs.ts` : sous `identity-ref` avec un port, sans elle sinon. Les autres capacités partent toujours (#26643). */
export function readListWithIdentityRefs<Row extends { readonly participants?: unknown; readonly lastMessage?: unknown }>(
  port: IdentityRefPort | undefined,
  read: (headers: ListHeaders) => Promise<ApiResult<readonly Row[]>>,
): Promise<ApiResult<readonly Row[]>> {
  return readWithIdentityRefs(port, (announce) => read(announce ? { [CAPABILITIES_HEADER]: IDENTITY_REF_HEADER_VALUE } : capabilitiesHeaders()), {
    of: (rows) => rows,
    with: (_rows, hydrated) => hydrated,
  });
}

/** La lecture d'une page de messages, chargée à la demande par `api/message-identity-refs.ts` : sous `identity-ref-messages`, ou sans en-tête. */
export function readMessagesWithIdentityRefs<Row extends { readonly sender?: unknown }>(
  port: IdentityRefPort,
  read: (headers: ListHeaders) => Promise<ApiResult<readonly Row[]>>,
): Promise<ApiResult<readonly Row[]>> {
  return readSurfaceWithIdentityRefs(port, (announce) => read(announce ? { [CAPABILITIES_HEADER]: MESSAGES_IDENTITY_REF_CAPABILITY } : {}), { of: (rows) => rows, with: (_rows, hydrated) => hydrated }, MESSAGE_ROWS);
}

/** La lecture d'une page de publications ou de commentaires, chargée à la demande par `api/feed-pages.ts` : sous la capacité de sa surface, ou sans en-tête. */
export function readAuthoredWithIdentityRefs<Row>(
  port: IdentityRefPort,
  surface: AuthoredSurface,
  read: (capability: ListHeaders) => Promise<ApiResult<readonly Row[]>>,
): Promise<ApiResult<readonly Row[]>> {
  const { capability, rows } = AUTHORED_SURFACES[surface];
  return readSurfaceWithIdentityRefs<readonly Row[], Row>(
    port,
    (announce) => read(announce ? { [CAPABILITIES_HEADER]: capability } : {}),
    { of: (served) => (Array.isArray(served) ? served : []), with: (_served, completed) => completed },
    rows,
  );
}
