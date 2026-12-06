import * as meEndpoints from '@meeshy/shared/api/endpoints/me';

import type { DataSource } from './config';
import type { ApiFailure, ApiResult, HttpTransport } from './http';
import { reachFailureOf, type ReachFailure } from './link-failure';

/**
 * **LE PORT DE LA DESTRUCTION DU KERNEL PAR COURRIEL** (#21480) — la page
 * `/kernel/destroy` que la passerelle compose dans les courriels d'alerte
 * après 5 et 7 échecs de code (`services/kernel/kernel-effects.ts`, jeton dans
 * le FRAGMENT, #10859).
 *
 * **Sous session ET au clic.** `POST me.kernelDestroyConfirm` porte
 * `fastify.authenticate` : le lien seul ne détruit rien, c'est le compte
 * CONNECTÉ qui confirme. Et la destruction est irréversible : l'écran ne
 * l'appelle qu'au clic, jamais au montage — un antivirus de messagerie qui
 * suit le lien ne voit que du texte (#4183).
 */

export type KernelDestroyDeps = { readonly source: DataSource; readonly transport: HttpTransport };

export async function confirmKernelDestroy(deps: KernelDestroyDeps, token: string): Promise<ApiResult<null>> {
  if (__FIXTURES__ && deps.source === 'fixtures') return { ok: true, data: null };
  const result = await deps.transport.request<unknown>({ method: 'POST', path: meEndpoints.kernelDestroyConfirm, body: { token } });
  return result.ok ? { ok: true, data: null } : result;
}

export type KernelDestroyFailure = 'invalid' | 'gone' | 'signed-out' | ReachFailure;

/**
 * 400 : jeton inconnu, expiré, déjà servi ou d'un autre compte — la passerelle
 * ne distingue pas, la page non plus. 410 : le coffre n'existe déjà plus.
 */
export function kernelDestroyFailureOf(failure: ApiFailure): KernelDestroyFailure {
  if (failure.status === 401) return 'signed-out';
  if (failure.status === 410) return 'gone';
  if (failure.status === 400 || failure.status === 404) return 'invalid';
  return reachFailureOf(failure);
}
