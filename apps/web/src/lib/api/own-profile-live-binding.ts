import type { QueryClient } from '@tanstack/react-query';

import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/event-names';

import type { SocketClient } from '@/lib/net/socket';

/**
 * L'ÉCOUTE DE MON PROFIL, MONTÉE AVEC LA CONNEXION (#18924) — le module qui
 * décode et applique `profile:updated` est chargé EN `import()` : le chunk
 * `realtime` est au plafond de `budgets.json`, et le schéma du contrat n'a rien
 * à y faire (motif `bindPreferencesLiveLazily`). Un événement arrivé avant le
 * module lui est remis quand il arrive : l'authentification ne relit plus
 * `GET /me` quand la page vient de le lire (#26652), rien d'autre ne le
 * rattraperait. Si le socket tombe avant l'arrivée du module, l'abonnement n'a
 * pas lieu (le disposer le sait).
 */
export function bindOwnProfileLiveLazily(params: { readonly socket: SocketClient; readonly queryClient: QueryClient }): () => void {
  const { socket } = params;
  let early: readonly unknown[] = [];
  const hold = (payload: unknown): void => {
    early = [...early, payload];
  };
  socket.on<unknown>(SERVER_EVENTS.PROFILE_UPDATED, hold);
  let stop: (() => void) | null = () => socket.off<unknown>(SERVER_EVENTS.PROFILE_UPDATED, hold);
  void import('./own-profile-live').then(
    ({ bindOwnProfileLive }) => {
      if (stop === null) return;
      stop();
      stop = bindOwnProfileLive({ ...params, early });
    },
    () => undefined,
  );
  return () => {
    stop?.();
    stop = null;
  };
}
