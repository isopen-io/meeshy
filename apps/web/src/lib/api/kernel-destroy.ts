import * as authEndpoints from '@meeshy/shared/api/endpoints/auth';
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
 * CONNECTÉ qui confirme, avec son mot de passe (#26091) — la passerelle le
 * vérifie avant de regarder le jeton, et un refus ne consomme pas le lien. Et la destruction est irréversible : l'écran ne
 * l'appelle qu'au clic, jamais au montage — un antivirus de messagerie qui
 * suit le lien ne voit que du texte (#4183).
 */

export type KernelDestroyDeps = { readonly source: DataSource; readonly transport: HttpTransport };

export async function confirmKernelDestroy(deps: KernelDestroyDeps, token: string, password: string): Promise<ApiResult<null>> {
  if (__FIXTURES__ && deps.source === 'fixtures') return { ok: true, data: null };
  const result = await deps.transport.request<unknown>({ method: 'POST', path: meEndpoints.kernelDestroyConfirm, body: { token, password } });
  return result.ok ? { ok: true, data: null } : result;
}

/** Lue ici et non par `activation.ts` : l'importer en faisait un fichier à part, et une ligne de plus dans l'entrée. */
function emailOf(me: unknown): string | null {
  if (typeof me !== 'object' || me === null) return null;
  const user: unknown = Reflect.get(me, 'user');
  if (typeof user !== 'object' || user === null) return null;
  const email: unknown = Reflect.get(user, 'email');
  return typeof email === 'string' && email.trim() !== '' ? email : null;
}

/**
 * Un compte sans mot de passe en crée un par le lien du « mot de passe oublié »
 * (#6643), envoyé à l'adresse que la passerelle connaît : l'écran
 * `/forgot-password` renvoie un compte connecté à l'accueil.
 */
export async function sendKernelPasswordLink(deps: KernelDestroyDeps): Promise<ApiResult<null>> {
  if (__FIXTURES__ && deps.source === 'fixtures') return { ok: true, data: null };
  const mine = await deps.transport.request<unknown>({ method: 'GET', path: meEndpoints.root });
  if (!mine.ok) return mine;
  const email = emailOf(mine.data);
  if (email === null) return { ok: false, status: 409, error: 'Compte sans adresse e-mail', code: 'NO_EMAIL' };
  const sent = await deps.transport.request<unknown>({ method: 'POST', path: authEndpoints.forgotPassword, body: { email } });
  return sent.ok ? { ok: true, data: null } : sent;
}

/** `null` : inconnu, la page demande le mot de passe et la passerelle tranche. */
export async function kernelAccountHasPassword(deps: KernelDestroyDeps): Promise<boolean | null> {
  if (__FIXTURES__ && deps.source === 'fixtures') return null;
  const mine = await deps.transport.request<{ readonly user?: { readonly security?: { readonly hasPassword?: unknown } } } | null>({ method: 'GET', path: `${meEndpoints.root}?fields=id&expand=security` });
  const known = mine.ok ? mine.data?.user?.security?.hasPassword : null;
  return typeof known === 'boolean' ? known : null;
}

export type KernelDestroyFailure = 'wrong-password' | 'no-password' | 'invalid' | 'gone' | 'signed-out' | ReachFailure;

/**
 * Le code d'abord : trois refus portent sur le mot de passe et laissent le lien
 * vivant. Tout autre 400 : jeton inconnu, expiré, déjà servi ou d'un autre
 * compte — la passerelle ne distingue pas, la page non plus. 410 : le coffre
 * n'existe déjà plus.
 */
export function kernelDestroyFailureOf(failure: ApiFailure): KernelDestroyFailure {
  if (failure.code === 'INVALID_PASSWORD' || failure.code === 'PASSWORD_REQUIRED') return 'wrong-password';
  if (failure.code === 'PASSWORD_NOT_SET') return 'no-password';
  if (failure.status === 401) return 'signed-out';
  if (failure.status === 410) return 'gone';
  if (failure.status === 400 || failure.status === 404) return 'invalid';
  return reachFailureOf(failure);
}
