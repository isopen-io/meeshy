import { safeLocalStorage } from '../storage';

import { profileEditQueueFor, type ProfileEditQueue } from './profile-edit-queue';
import { sessionStore } from './session';

/**
 * LA FILE DU COMPTE TENU (#6325) — une par compte, relue de son propre stockage
 * quand le compte change : jamais lue sous un autre, et purgée avec lui à la
 * déconnexion (`purgeAccountLocalData`). Un invité n'a pas de profil à modifier.
 */
let held: { readonly userId: string; readonly queue: ProfileEditQueue } | null = null;

const accountOf = (): string | null => {
  const { session } = sessionStore.getState();
  return session.status === 'authenticated' ? session.user.id : null;
};

export function appProfileEditQueue(): ProfileEditQueue | null {
  const userId = accountOf();
  if (userId === null) return null;
  if (held?.userId !== userId) held = { userId, queue: profileEditQueueFor(safeLocalStorage(), userId) };
  return held.queue;
}

sessionStore.subscribe(() => {
  if (held !== null && held.userId !== accountOf()) held = null;
});
