import * as meEndpoints from '@meeshy/shared/api/endpoints/me';

import type { DataSource } from './config';
import type { ApiFailure, ApiResult, HttpTransport } from './http';
import { reachFailureOf, type ReachFailure } from './link-failure';

/**
 * **LE LIEN « TOUT SUPPRIMER » DU COFFRE MY KERNEL** (#21482, #21489) — la page
 * `/kernel/destroy?token=` que la passerelle compose dans les courriels
 * d'alerte (`services/kernel/kernel-effects.ts`).
 *
 * **Sous session.** `POST /me/kernel/destroy/confirm` porte l'authentification :
 * le jeton seul ne détruit rien, il faut être connecté au compte propriétaire.
 * Un jeton déjà servi, expiré ou d'un autre compte rend un 400 sans motif.
 */

export type KernelDestroyPortDeps = { readonly source: DataSource; readonly transport: HttpTransport };

export type KernelDestroyed = { readonly destroyed: true };

export async function confirmKernelDestroy(deps: KernelDestroyPortDeps, token: string): Promise<ApiResult<KernelDestroyed>> {
  if (__FIXTURES__ && deps.source === 'fixtures') return { ok: true, data: { destroyed: true } };
  const result = await deps.transport.request<unknown>({ method: 'POST', path: meEndpoints.kernelDestroyConfirm, body: { token } });
  return result.ok ? { ok: true, data: { destroyed: true } } : result;
}

export type KernelDestroyFailure = 'invalid' | 'signed-out' | ReachFailure;

export function kernelDestroyFailureOf(failure: ApiFailure): KernelDestroyFailure {
  if (failure.status === 401) return 'signed-out';
  if (failure.status === 400 || failure.status === 403 || failure.status === 410) return 'invalid';
  return reachFailureOf(failure);
}
