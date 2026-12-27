import { focusManager, type QueryClient, type QueryKey } from '@tanstack/react-query';
import { useEffect } from 'react';

import { rereadsOnReturn } from '@/lib/api/return-rereads';

/**
 * **UN SONDAGE QUI NE BAT QUE S'IL EST LA SEULE SOURCE** (#26649) — l'horloge
 * tourne au rythme du filet, la LECTURE ne part que si la donnée tenue est
 * encore vivante (`watched` : elle doit s'éteindre même si sa fin s'est perdue)
 * ou si le temps réel ne la tient pas : connexion coupée, ou donnée plus
 * vieille que son filet long (`live-coverage.ts`). Un `refetchInterval` ne
 * saurait pas le faire : il ne se réévalue qu'à la réponse suivante, donc
 * jamais au moment où la connexion tombe.
 */
export function useCoveredPoll(params: {
  readonly queryClient: QueryClient;
  readonly queryKey: QueryKey;
  readonly periodMs: number;
  readonly enabled: boolean;
  readonly watched: boolean;
}): void {
  const { queryClient, periodMs, enabled, watched } = params;
  const hash = JSON.stringify(params.queryKey);
  useEffect(() => {
    if (!enabled) return undefined;
    const queryKey = JSON.parse(hash) as QueryKey;
    const beat = (): void => {
      if (!focusManager.isFocused()) return;
      const query = queryClient.getQueryCache().find({ queryKey, exact: true });
      if (query === undefined || !(watched || rereadsOnReturn(query))) return;
      void queryClient.refetchQueries({ queryKey, exact: true, type: 'active' }, { cancelRefetch: false });
    };
    const handle = setInterval(beat, periodMs);
    return () => clearInterval(handle);
  }, [queryClient, hash, periodMs, enabled, watched]);
}
