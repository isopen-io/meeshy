import type { QueryClient } from '@tanstack/react-query';

import { boundToIdentity } from './identity-bound';
import { outcomeOf } from './outcome';
import { MY_PROFILE_QUERY_KEY, patchMyProfile, type MyProfile } from './profile';
import { applyProfileEdit, settleProfileEdit, type ProfileActionDeps } from './profile-actions';
import { patchOfEdits, type ProfileEdit, type ProfileEditField, type ProfileEditQueue } from './profile-edit-queue';
import { holdProfileEdit } from './served-profile-session';
import type { SessionStoreApi } from './session';

export { parseProfileEdit, profileEditQueueFor, profileEditsStorageKey, type ProfileEditQueue } from './profile-edit-queue';

/**
 * **LE REJEU DES ÉDITIONS DE PROFIL** (#6325) — au retour du réseau, un `PATCH`
 * par champ, dans l'ordre des gestes. Accusé : la forme SERVIE remplace la
 * forme tapée. Refus : l'entrée part, le champ revient à sa valeur confirmée et
 * le refus s'annonce, puis le rejeu continue. Panne, ou session à renouveler :
 * le rejeu s'arrête et tout reste en file, à sa place.
 */
export type ProfileEditDeps = Omit<ProfileActionDeps, 'edits'> & { readonly edits: ProfileEditQueue };

export type ProfileEditRefusal = { readonly field: ProfileEditField; readonly error: string };

const refusalListeners = new Set<(refusal: ProfileEditRefusal) => void>();

export function onProfileEditRefused(listener: (refusal: ProfileEditRefusal) => void): () => void {
  refusalListeners.add(listener);
  return () => void refusalListeners.delete(listener);
}

/** Au démarrage, ce que la file tient se revoit : un rechargement hors ligne ne perd rien. */
export function restorePendingProfileEdits(deps: {
  readonly queryClient: QueryClient;
  readonly session: SessionStoreApi;
  readonly edits: ProfileEditQueue;
}): void {
  const pending = deps.edits.pending();
  if (pending.length > 0) applyProfileEdit(deps, patchOfEdits(pending));
}

const shownValue = (deps: ProfileEditDeps, field: ProfileEditField): string | null | undefined => {
  const profile = deps.queryClient.getQueryData<MyProfile>(MY_PROFILE_QUERY_KEY);
  if (profile !== undefined) return profile[field];
  const { session } = deps.session.getState();
  const user: Partial<Record<ProfileEditField, string | null>> = session.status === 'authenticated' ? session.user : {};
  return user[field];
};

/** Le champ revient à sa valeur confirmée, sauf si une valeur plus récente l'a déjà remplacé. */
function undo(deps: ProfileEditDeps, edit: ProfileEdit): void {
  if ((shownValue(deps, edit.field) ?? '') !== edit.value) return;
  applyProfileEdit(deps, { [edit.field]: edit.previous ?? '' });
}

const isStillQueued = (deps: ProfileEditDeps, edit: ProfileEdit): boolean => deps.edits.pending().includes(edit);

async function sendEdit(deps: ProfileEditDeps, edit: ProfileEdit): Promise<boolean> {
  const patch = patchOfEdits([edit]);
  const result = await patchMyProfile(deps, patch);
  if (result.ok) {
    if (isStillQueued(deps, edit)) await settleProfileEdit(deps, patch, result.data, edit.field);
    return true;
  }
  const refused = result.code === 'INVALID_PROFILE_PATCH' || (result.status !== 401 && outcomeOf(result) === 'permanent');
  if (!refused) return false;
  if (isStillQueued(deps, edit)) {
    undo(deps, edit);
    refusalListeners.forEach((listener) => listener({ field: edit.field, error: result.error }));
  }
  return true;
}

export async function replayProfileEdits(params: ProfileEditDeps): Promise<void> {
  if (params.edits.size() === 0) return;
  /* La file est à son compte (#8682) : la suite d'un rejeu ne part jamais sous un autre. */
  const deps = { ...params, transport: boundToIdentity(params.transport) };
  const release = holdProfileEdit(deps.queryClient, deps.session);
  try {
    await deps.edits.flush((edit) => sendEdit(deps, edit).catch(() => false));
  } finally {
    release();
  }
}
