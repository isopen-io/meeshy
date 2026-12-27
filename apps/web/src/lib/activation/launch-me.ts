import type { QueryClient } from '@tanstack/react-query';

import { loadMyActivation, type ActivationDeps, type MyActivation } from '@/lib/api/activation';
import type { ApiResult } from '@/lib/api/http';
import { sincePageOpened } from '@/lib/api/page-age';
import { myProfileQueryOptions, type MyProfile } from '@/lib/api/profile';

import { inviteDue } from './invite';

/**
 * **CE QUE LE COMPTE DIT AU LANCEMENT, SANS LE RELIRE** (#26652) — l'invitation à valider son compte et la proposition
 * du numéro lisaient chacune `GET /me` à côté du profil. Elles lisent sa requête, donc son cache.
 *
 * **L'adresse EN CLAIR reste hors de tout cache** : le profil persisté n'en porte qu'un masque, et l'hôte ne la demande
 * (`loadMyActivation`) que lorsque l'invitation est réellement due.
 */

type LaunchDeps = { readonly client: QueryClient; readonly deps: ActivationDeps };

const readProfile = async ({ client, deps }: LaunchDeps, staleTime: number | undefined): Promise<ApiResult<MyProfile>> => {
  try {
    const options = myProfileQueryOptions(deps);
    return { ok: true, data: await client.fetchQuery({ ...options, staleTime: staleTime ?? options.staleTime, retry: false }) };
  } catch {
    return { ok: false, status: 0, error: 'Profil illisible' };
  }
};

/** La phase change avec le CALENDRIER : la copie d'un lancement précédent ne décide pas, celle de cette page suffit. */
export async function loadLaunchActivation({ openedAt, ...read }: LaunchDeps & { readonly openedAt?: number }): Promise<ApiResult<MyActivation>> {
  const profile = await readProfile(read, sincePageOpened(openedAt));
  if (!profile.ok) return profile;
  const activation = profile.data.activation ?? null;
  return inviteDue(activation) ? loadMyActivation(read.deps) : { ok: true, data: { activation, email: null } };
}

/**
 * LE PROFIL A-T-IL UN NUMÉRO ? (#8843) — le masque suffit à le savoir. Sous fixtures : `false`, pour que la recette
 * voie la proposition.
 */
export async function loadPhonePresence(read: LaunchDeps): Promise<ApiResult<boolean>> {
  if (__FIXTURES__ && read.deps.source === 'fixtures') return { ok: true, data: false };
  const profile = await readProfile(read, undefined);
  return profile.ok ? { ok: true, data: profile.data.phone !== null } : profile;
}
