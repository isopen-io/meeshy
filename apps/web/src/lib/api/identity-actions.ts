import { MY_PROFILE_QUERY_KEY, loadMyProfile, type MyProfile } from './profile';
import { settleProfileEdit, type ProfileActionDeps } from './profile-actions';
import { boundToIdentity } from './identity-bound';
import { changeUsername, isUsernameServable, verifyContactChange, type ContactChannel } from './identity-changes';
import type { ApiFailure, ApiResult } from './http';
import { repaintProfile } from './my-portrait';

/**
 * **UN CHANGEMENT D'IDENTITÉ CONFIRMÉ S'ÉCRIT PARTOUT OÙ JE ME VOIS** (#6326) — le cache du profil, la session et la
 * ligne de mon compte sur cet appareil, par le même chemin qu'une édition (`profile-actions.ts`). Rien d'optimiste :
 * la preuve (mot de passe, code) est jugée par la passerelle, et l'écran ne montre que ce qu'elle a accepté.
 *
 * L'opération enchaîne deux requêtes : elle appartient au compte qui l'a lancée (`identity-bound.ts`).
 */

export type IdentityActionDeps = ProfileActionDeps;

export type IdentityOutcome =
  | { readonly status: 'saved' }
  | { readonly status: 'offline' }
  | { readonly status: 'invalid'; readonly field: string }
  | { readonly status: 'refused'; readonly failure: ApiFailure };

const refusedBy = (failure: ApiFailure): IdentityOutcome => ({ status: 'refused', failure });

export async function performUsernameChange({ newUsername, currentPassword, deps }: { readonly newUsername: string; readonly currentPassword: string; readonly deps: IdentityActionDeps }): Promise<IdentityOutcome> {
  if (!isUsernameServable(newUsername)) return { status: 'invalid', field: 'newUsername' };
  if (!deps.isOnline()) return { status: 'offline' };
  const bound = { ...deps, transport: boundToIdentity(deps.transport) };
  const changed = await changeUsername(bound, { newUsername, currentPassword });
  if (!changed.ok) return refusedBy(changed);

  /* Le pseudo est changé : une relecture qui échoue n'en fait pas un refus, le profil tenu prend la valeur servie. */
  const reread = await loadMyProfile(bound);
  const held = deps.queryClient.getQueryData<MyProfile>(MY_PROFILE_QUERY_KEY);
  const profile = reread.ok ? reread.data : held;
  if (profile === undefined) return { status: 'saved' };
  const mine = { ...profile, username: changed.data.username };
  await settleProfileEdit(bound, {}, mine);
  const { id, displayName, firstName, lastName, username } = mine;
  repaintProfile(deps.queryClient, { userId: id, name: { displayName, firstName, lastName, username } });
  return { status: 'saved' };
}

export async function performContactVerification({ channel, code, deps }: { readonly channel: ContactChannel; readonly code: string; readonly deps: IdentityActionDeps }): Promise<IdentityOutcome> {
  if (!deps.isOnline()) return { status: 'offline' };
  const bound = { ...deps, transport: boundToIdentity(deps.transport) };
  const verified: ApiResult<MyProfile> = await verifyContactChange(bound, channel, code);
  if (!verified.ok) return refusedBy(verified);
  await settleProfileEdit(bound, {}, verified.data);
  return { status: 'saved' };
}
