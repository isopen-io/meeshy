import type { ThemeMode } from './api/app-preferences';
import type { SessionState } from './api/session';
import { currentThemePreference, setThemePreference, type ThemePreference } from './scheme';

/**
 * **LE THÈME CHOISI SUR UN AUTRE APPAREIL** (#6334) — miroir
 * `ThemeManager.observeRemoteThemeSync` (iOS) : `application.theme`, relu à la
 * connexion et au retour au premier plan, se peint à chaud et se persiste quand
 * il diffère du choix d'ici. Jamais au démarrage : le choix local, peut-être
 * encore inconnu de la passerelle, y serait écrasé par sa valeur par défaut.
 *
 * **Un choix fait ici et que la passerelle n'a pas retenu** — hors ligne, ou
 * refusé — se note avec son compte (`noteThemeSynced`). À la synchronisation
 * suivante, c'est LUI qui part ; il n'est pas défait par la valeur qu'elle tient
 * encore. Il ne part jamais vers un autre compte.
 */
const UNSYNCED_KEY = 'meeshy.scheme.unsynced';

const REMOTE_OF: Readonly<Record<ThemePreference, ThemeMode>> = { system: 'auto', light: 'light', dark: 'dark' };

export const themeModeOf = (preference: ThemePreference): ThemeMode => REMOTE_OF[preference];

export const mapRemoteTheme = (remote: ThemeMode): ThemePreference => (remote === 'auto' ? 'system' : remote);

/** Note si le dernier choix de thème de ce compte a rejoint la passerelle. */
export function noteThemeSynced(account: string, synced: boolean): void {
  try {
    if (synced) localStorage.removeItem(UNSYNCED_KEY);
    else localStorage.setItem(UNSYNCED_KEY, account);
  } catch {
    /* Stockage refusé : le choix tient pour la session, sans se souvenir. */
  }
}

function awaitsSync(account: string): boolean {
  try {
    return localStorage.getItem(UNSYNCED_KEY) === account;
  } catch {
    return false;
  }
}

type SessionSource = {
  getState(): { readonly session: SessionState };
  subscribe(listener: (state: { readonly session: SessionState }) => void): () => void;
};

const accountOf = (session: SessionState): string | null => (session.status === 'authenticated' ? session.user.id : null);

/** Rend la fonction de désinscription. `pushTheme` dit si la passerelle a retenu le thème. */
export function syncRemoteTheme(params: {
  readonly sessionStore: SessionSource;
  readonly page: {
    readonly visibilityState: DocumentVisibilityState;
    addEventListener(type: 'visibilitychange', listener: () => void): void;
    removeEventListener(type: 'visibilitychange', listener: () => void): void;
  };
  readonly fetchTheme: () => Promise<ThemeMode | null>;
  readonly pushTheme: (theme: ThemeMode) => Promise<boolean>;
}): () => void {
  const { sessionStore, page, fetchTheme, pushTheme } = params;
  const signedIn = (): string | null => accountOf(sessionStore.getState().session);

  const sync = async (): Promise<void> => {
    const account = signedIn();
    if (account === null) return;
    const before = currentThemePreference();
    if (awaitsSync(account)) {
      const kept = await pushTheme(themeModeOf(before));
      if (kept && currentThemePreference() === before) noteThemeSynced(account, true);
      return;
    }
    const remote = await fetchTheme();
    if (remote === null || signedIn() !== account || currentThemePreference() !== before) return;
    const preference = mapRemoteTheme(remote);
    if (preference !== before) setThemePreference(preference);
  };
  const refresh = (): void => void sync().catch(() => undefined);

  const onVisible = (): void => {
    if (page.visibilityState === 'visible') refresh();
  };
  let account = signedIn();
  const stop = sessionStore.subscribe(({ session }) => {
    const next = accountOf(session);
    if (next === account) return;
    account = next;
    refresh();
  });
  page.addEventListener('visibilitychange', onVisible);
  return () => {
    stop();
    page.removeEventListener('visibilitychange', onVisible);
  };
}
