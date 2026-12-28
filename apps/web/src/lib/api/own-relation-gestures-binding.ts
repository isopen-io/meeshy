import type { QueryClient } from '@tanstack/react-query';

import type { SocketClient } from '@/lib/net/socket';

/** Mes gestes de relation faits sur un autre appareil (#19366) — chargés en `import()`, motif `bindOwnProfileLiveLazily`. */
export function bindOwnRelationGesturesLazily(params: { readonly socket: SocketClient; readonly queryClient: QueryClient }): () => void {
  let live = true;
  let stop: (() => void) | null = null;
  void import('./own-relation-gestures-live').then(
    ({ bindWebOwnRelationGestures }) => {
      if (live) stop = bindWebOwnRelationGestures(params);
    },
    () => undefined,
  );
  return () => {
    live = false;
    stop?.();
    stop = null;
  };
}
