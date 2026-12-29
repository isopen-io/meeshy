import { currentInterfaceLanguage } from '@/lib/interface-language';
import { translate } from '@/lib/i18n-catalog';
import { fillProfileNext, loadProfileNextCatalog } from '@/lib/i18n-profile-next-catalog';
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

const currentAccount = (): string | null => {
  const { session } = sessionStore.getState();
  return session.status === 'authenticated' ? session.user.id : null;
};

/** Le texte vient à la demande : le catalogue d'interface est à son plafond. S'il manque, l'échec général se dit quand même. */
export async function announceRefusedProfileEdit(field: keyof typeof PROFILE_FIELD_LABELS): Promise<void> {
  const language = currentInterfaceLanguage();
  const account = currentAccount();
  const message = await loadProfileNextCatalog(language).then(
    (catalog) => fillProfileNext(catalog, 'profile.edit.undone', { field: translate(language, PROFILE_FIELD_LABELS[field]) }),
    () => translate(language, 'profile.save.error'),
  );
  /* Un refus ne se dit pas au compte suivant. */
  if (currentAccount() !== account) return;
  showFeedbackPill({ id: `profile-edit-${field}`, kind: 'error', message });
}

export function startProfileEdits(): void {
  onProfileEditRefused(({ field }) => void announceRefusedProfileEdit(field));
  let account: string | null = null;
  const follow = (): void => {
    const next = currentAccount();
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
