import type { SessionState, SessionStoreApi, SessionUser } from './session';

/**
 * TOUTE SESSION QUI S'OUVRE ENTRE SOUS LA LIMITE DES SESSIONS GARDÉES
 * (#21280) — l'inscription et le lien magique comme la connexion par mot de
 * passe, sans que chaque écran ait à s'en souvenir. Un compte qui devient
 * l'identité tenue est admis (`accountSwitcher.admit`) ; la session déjà
 * ouverte à l'installation aussi. L'admission ne range aucun jeton : le coffre
 * ne garde toujours que ceux des comptes QUITTÉS (D-142).
 */
export function admitOpenedSessions({
  store,
  admit,
}: {
  readonly store: SessionStoreApi;
  readonly admit: (user: SessionUser) => void;
}): () => void {
  const opened = (session: SessionState): string | null => (session.status === 'authenticated' ? session.user.id : null);
  const state = { last: opened(store.getState().session) };
  const current = store.getState().session;
  if (current.status === 'authenticated') admit(current.user);
  return store.subscribe(({ session }) => {
    const id = opened(session);
    if (id !== null && id !== state.last && session.status === 'authenticated') admit(session.user);
    state.last = id;
  });
}
