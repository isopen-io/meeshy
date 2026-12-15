import type { AccountSwitcher } from './accounts';
import { accountSwitcher } from './device-accounts';
import { sessionStore, type SessionStoreApi } from './session';

/**
 * LE CHOIX « RESTER CONNECTÉ », POSÉ SUR LA SESSION QUI VIENT DE S'OUVRIR
 * (#24012, D-253) — appelé par la porte qui l'a ouverte, AVANT qu'elle ne
 * navigue : un effet de rendu serait démonté avec l'écran, et le choix perdu.
 * Le site d'écriture reste `AccountSwitcher.admit` (D-250).
 */
export type KeepChoice = (keepsSession: boolean) => void;

export function createKeepChoice({
  store,
  switcher,
}: {
  readonly store: SessionStoreApi;
  readonly switcher: Pick<AccountSwitcher, 'admit'>;
}): KeepChoice {
  return (keepsSession) => {
    const session = store.getState().session;
    if (session.status === 'authenticated') switcher.admit(session.user, keepsSession);
  };
}

export const keepChoice: KeepChoice = createKeepChoice({ store: sessionStore, switcher: accountSwitcher });
