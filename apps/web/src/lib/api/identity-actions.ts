import { MY_PROFILE_QUERY_KEY, loadMyProfile, type MyProfile } from './profile';
import { settleProfileEdit, type ProfileActionDeps } from './profile-actions';
import { boundToIdentity } from './identity-bound';
import { changeUsername, initiateContactChange, isUsernameServable, loadContactChangeStatus, resendContactChange, verifyContactChange, type ContactChannel, type PendingContact } from './identity-changes';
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

/**
 * **UNE DEMANDE EN ATTENTE, ET CE QU'ON SAIT DE SON MESSAGE** — la passerelle garde la demande même quand le SMS ou
 * l'e-mail n'est pas parti, et son état ne le dit pas. L'échec vu ici se retient donc avec l'échéance de CETTE
 * demande : une autre échéance (renvoi, autre appareil) l'efface. Sans échec vu ni envoi confirmé : `unknown`.
 */
export type Delivery = 'sent' | 'not-sent' | 'unknown';
export type HeldContact = { readonly value: string; readonly delivery: Delivery; readonly expired: boolean };

const undeliveredKey = (channel: ContactChannel) => ['me', 'contact-change', 'undelivered', channel] as const;

export async function loadHeldContact(deps: IdentityActionDeps, channel: ContactChannel): Promise<ApiResult<HeldContact | null>> {
  const status = await loadContactChangeStatus(deps);
  if (!status.ok) return status;
  const { pending, value, expiresAt } = status.data[channel];
  if (!pending || value === null) return { ok: true, data: null };
  const undelivered = expiresAt !== null && deps.queryClient.getQueryData<string>(undeliveredKey(channel)) === expiresAt;
  return { ok: true, data: { value, delivery: undelivered ? 'not-sent' : 'unknown', expired: expiresAt !== null && Date.parse(expiresAt) <= Date.now() } };
}

/** L'envoi a échoué côté passerelle : la demande tient-elle quand même ? Si oui, elle est « pas partie », pas refusée. */
async function settleSend(deps: IdentityActionDeps, channel: ContactChannel, asked: string | null, result: ApiResult<PendingContact>): Promise<ApiResult<HeldContact>> {
  if (result.ok) {
    deps.queryClient.removeQueries({ queryKey: undeliveredKey(channel) });
    return { ok: true, data: { value: result.data.pendingValue, delivery: 'sent', expired: false } };
  }
  if (result.status < 500) return result;
  const status = await loadContactChangeStatus(deps);
  if (!status.ok) return result;
  const { pending, value, expiresAt } = status.data[channel];
  if (!pending || value === null || (asked !== null && value.toLowerCase() !== asked.toLowerCase())) return result;
  if (expiresAt !== null) deps.queryClient.setQueryData(undeliveredKey(channel), expiresAt);
  return { ok: true, data: { value, delivery: 'not-sent', expired: false } };
}

export async function performContactRequest({ channel, value, currentPassword, deps }: { readonly channel: ContactChannel; readonly value: string; readonly currentPassword: string; readonly deps: IdentityActionDeps }): Promise<ApiResult<HeldContact>> {
  const bound = { ...deps, transport: boundToIdentity(deps.transport) };
  return settleSend(bound, channel, value, await initiateContactChange(bound, { channel, value, currentPassword }));
}

export async function performContactResend({ channel, deps }: { readonly channel: ContactChannel; readonly deps: IdentityActionDeps }): Promise<ApiResult<HeldContact>> {
  const bound = { ...deps, transport: boundToIdentity(deps.transport) };
  return settleSend(bound, channel, null, await resendContactChange(bound, channel));
}

export type ShownVerification = IdentityOutcome | { readonly status: 'replaced'; readonly held: HeldContact };

/**
 * **LE CODE NE VALIDE QUE CE QUE L'ÉCRAN MONTRE** — la passerelle ne tient qu'UNE demande par compte : une autre, faite
 * dans un second onglet, prend sa place en silence. Elle est relue avant l'envoi, et le code ne part pas si elle a
 * changé ou si elle ne peut pas être relue.
 */
export async function performShownVerification({ channel, shown, code, deps }: { readonly channel: ContactChannel; readonly shown: string; readonly code: string; readonly deps: IdentityActionDeps }): Promise<ShownVerification> {
  if (!deps.isOnline()) return { status: 'offline' };
  if (!(__FIXTURES__ && deps.source === 'fixtures')) {
    const held = await loadHeldContact(deps, channel);
    if (!held.ok) return refusedBy(held);
    if (held.data === null) return refusedBy({ ok: false, status: 400, error: 'No pending change' });
    if (held.data.value !== shown) return { status: 'replaced', held: held.data };
  }
  return performContactVerification({ channel, code, deps });
}
