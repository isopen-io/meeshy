import { useEffect, useRef } from 'react';

import type { Announcer } from './use-live-announcer';

/**
 * LA FIN D'UN CHARGEMENT SE DIT (#5791) — le squelette n'était annoncé que par
 * `aria-busy` : son départ restait muet. `message` est nul tant que rien n'est
 * à lire (squelette, refus, échec) ; l'annonce attend alors la reprise qui
 * aboutit. Un cache déjà peint n'a rien chargé : il se tait. Dite, jamais peinte.
 */
export function useLoadedAnnouncement({
  loading,
  message,
  announce,
}: {
  readonly loading: boolean;
  readonly message: string | null;
  readonly announce: Announcer['announce'];
}): void {
  const awaited = useRef(false);
  useEffect(() => {
    if (loading) awaited.current = true;
    if (loading || message === null || !awaited.current) return;
    awaited.current = false;
    announce(message, 'neutral', 'quiet');
  }, [loading, message, announce]);
}
