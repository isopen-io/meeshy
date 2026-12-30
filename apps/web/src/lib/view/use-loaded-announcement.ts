import { useEffect, useRef } from 'react';

import type { Announcer } from './use-live-announcer';

/**
 * LA FIN D'UN CHARGEMENT SE DIT (#5791) — le squelette n'était annoncé que par
 * `aria-busy` : son départ restait muet. `message` est nul tant que rien n'est
 * à lire (squelette, refus, échec) ; l'annonce attend alors la reprise qui
 * aboutit. Un cache déjà peint n'a rien chargé : il se tait. Dite, jamais peinte.
 *
 * `busy` : un AUTRE chargement de l'écran court et se dit lui-même (#26868). La
 * fin du premier attend alors qu'il aboutisse ; déjà dite, elle se retire. On
 * n'entend jamais « chargé » pendant « Recherche… » ou « Chargement… ».
 */
export function useLoadedAnnouncement({
  loading,
  message,
  busy = false,
  announce,
}: {
  readonly loading: boolean;
  readonly message: string | null;
  readonly busy?: boolean;
  readonly announce: Announcer['announce'];
}): void {
  const awaited = useRef(false);
  const told = useRef(false);
  useEffect(() => {
    if (loading) awaited.current = true;
    if (busy && told.current) {
      told.current = false;
      announce('', 'neutral', 'ambient');
    }
    if (loading || busy || message === null || !awaited.current) return;
    awaited.current = false;
    told.current = true;
    announce(message, 'neutral', 'ambient');
  }, [loading, message, busy, announce]);
}
