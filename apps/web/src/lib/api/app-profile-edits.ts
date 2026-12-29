import { currentInterfaceLanguage } from '@/lib/interface-language';
import { translate } from '@/lib/i18n-catalog';
import { showFeedbackPill } from '@/lib/view/feedback-pill';
import { PROFILE_FIELD_LABELS } from '@/lib/view/profile-field-labels';

import { appProfileEditQueue } from './app-profile-edit-queue';
import { appProfileActionDeps } from './profile-action-deps';
import { onProfileEditRefused, replayProfileEdits, restorePendingProfileEdits } from './profile-edits';
import { sessionStore } from './session';

/**
 * LES ÉDITIONS DE PROFIL PARTENT D'ELLES-MÊMES (#6325) — chargé après la
 * première peinture. Au démarrage et à chaque connexion, ce que la file du
 * compte tient se revoit et repart ; puis au retour du réseau et au retour au
 * premier plan, qui rattrape une panne du serveur où `online` ne change pas.
 */
function resume(): void {
  const edits = appProfileEditQueue();
  if (edits === null || edits.size() === 0 || !navigator.onLine) return;
  void replayProfileEdits({ ...appProfileActionDeps(), edits });
}

function restore(): void {
  const edits = appProfileEditQueue();
  if (edits !== null) restorePendingProfileEdits({ ...appProfileActionDeps(), edits });
  resume();
}

export function startProfileEdits(): void {
  onProfileEditRefused(({ field }) => {
    const language = currentInterfaceLanguage();
    showFeedbackPill({
      id: `profile-edit-${field}`,
      kind: 'error',
      message: translate(language, 'profile.edit.undone', { field: translate(language, PROFILE_FIELD_LABELS[field]) }),
    });
  });
  let account: string | null = null;
  const follow = (): void => {
    const { session } = sessionStore.getState();
    const next = session.status === 'authenticated' ? session.user.id : null;
    if (next === account) return;
    account = next;
    if (next !== null) restore();
  };
  sessionStore.subscribe(follow);
  follow();
  window.addEventListener('online', resume);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') resume();
  });
}
