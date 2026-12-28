import type { IdentityRefPort } from '@/lib/people/identity-ref-read';

import { CAPABILITIES_HEADER } from './capabilities';
import { httpTransport } from './client';
import type { ApiResult, HttpRequest, HttpTransport } from './http';

/**
 * **MESSAGES, FIL ET COMMENTAIRES SOUS `identity-ref`** (#26651) — la passerelle ne répète plus le nom, l'avatar et le
 * contour d'une personne que cet appareil connaît déjà : elle sert `{ id, identityVersion }`, et la page est rendue
 * ENTIÈRE ici, avant d'entrer dans le cache de requêtes. Rien ne change en aval.
 *
 * Un jeton par surface, posé sur ses seules lectures. Une passerelle d'avant l'ignore et sert entier. Une personne
 * introuvable fait relire la page sans le jeton : jamais une ligne sans nom. La mécanique se charge à la demande.
 */
export const SURFACE_CAPABILITIES = { messages: 'identity-ref-messages', feed: 'identity-ref-feed', comments: 'identity-ref-comments' } as const;

export type PeopleSurface = keyof typeof SURFACE_CAPABILITIES;

export type SurfaceDeps = { readonly transport: HttpTransport; readonly identityRefs?: IdentityRefPort | undefined };

const announcing = (request: HttpRequest, surface: PeopleSurface): HttpRequest => {
  const announced = request.headers?.[CAPABILITIES_HEADER];
  const token = SURFACE_CAPABILITIES[surface];
  return { ...request, headers: { ...request.headers, [CAPABILITIES_HEADER]: announced === undefined ? token : `${announced},${token}` } };
};

export function readSurface<T>(deps: SurfaceDeps, surface: PeopleSurface, request: HttpRequest): Promise<ApiResult<T>> {
  const { transport, identityRefs } = deps;
  if (identityRefs === undefined && transport !== httpTransport) return transport.request<T>(request);
  return import('@/lib/people/web-identity-ref-port').then(({ readSurfaceWithIdentityRefs }) =>
    readSurfaceWithIdentityRefs(identityRefs, (announce) => transport.request<T>(announce ? announcing(request, surface) : request)),
  );
}
