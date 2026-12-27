import { focusManager, useQuery, type QueryClient, type QueryKey, type UseQueryResult } from '@tanstack/react-query';
import { useEffect } from 'react';

import { rereadsOnReturn } from '@/lib/api/return-rereads';

/**
 * **UNE LECTURE QUI NE SE SONDE QUE SI ELLE EST LA SEULE SOURCE** (#26649) —
 * la bannière « Reprendre » et le bouton d'appel du fil. L'horloge tourne au
 * rythme du filet ; la LECTURE ne part que si la donnée tenue est encore
 * vivante (elle doit s'éteindre même si sa fin s'est perdue) ou si le temps
 * réel ne la tient pas : connexion coupée, ou donnée plus vieille que son filet
 * long (`live-coverage.ts`). Un `refetchInterval` ne saurait pas le faire : il
 * ne se réévalue qu'à la réponse suivante, donc jamais au moment où la
 * connexion tombe.
 *
 * `known` : ce qu'une autre copie en dit déjà, et de quand. Elle dispense de la
 * lecture d'ouverture, et reprend la main quand elle est plus récente
 * (`knownMark` dit qu'elle a bougé).
 */
export function useCoveredPoll<T>(params: {
  readonly queryClient: QueryClient;
  readonly queryKey: QueryKey;
  readonly queryFn: (context: { readonly signal: AbortSignal }) => Promise<T | null>;
  readonly periodMs: number;
  readonly staleTime: number;
  readonly enabled: boolean;
  readonly known?: () => { readonly data: T | null; readonly at: number } | undefined;
  readonly knownMark?: string | null;
}): UseQueryResult<T | null> {
  const { queryClient, periodMs, staleTime, enabled, known, knownMark } = params;
  const read = useQuery<T | null>(
    {
      queryKey: params.queryKey,
      queryFn: params.queryFn,
      retry: false,
      enabled,
      staleTime,
      initialData: () => known?.()?.data,
      refetchOnMount: rereadsOnReturn,
    },
    queryClient,
  );
  const watched = read.data != null;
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
  useEffect(() => {
    const queryKey = JSON.parse(hash) as QueryKey;
    const told = known?.();
    if (told !== undefined && told.at > (queryClient.getQueryState(queryKey)?.dataUpdatedAt ?? 0)) queryClient.setQueryData(queryKey, told.data);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `known` se relit quand sa copie bouge, pas à chaque rendu
  }, [queryClient, hash, knownMark]);
  return read;
}
