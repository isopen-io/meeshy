import type { QueryClient } from '@tanstack/react-query';

/**
 * **LE COMPTE QUE LA PASSERELLE POUSSE À LA CONNEXION** (#26645, contrat C7) —
 * juste après `authenticated`, elle envoie `notification:counts` à la socket
 * qui arrive. La relecture que cette authentification déclenche l'ATTEND donc
 * un court instant au lieu de le redemander ; rien ne vient — passerelle
 * d'avant, invité —, elle part. Hors de cet instant, rien n'attend : l'attente
 * s'ouvre à l'authentification, se ferme au premier compte ou à son terme.
 */
export const COUNTS_PUSH_GRACE_MS = 2_500;

type Window = { readonly until: number; readonly waiting: Set<(pushed: boolean) => void> };

const windows = new WeakMap<QueryClient, Window>();

export function expectCountsPush(queryClient: QueryClient): void {
  windows.set(queryClient, { until: Date.now() + COUNTS_PUSH_GRACE_MS, waiting: windows.get(queryClient)?.waiting ?? new Set() });
}

/** Un compte est arrivé, déjà écrit dans le cache. */
export function countsPushed(queryClient: QueryClient): void {
  const open = windows.get(queryClient);
  windows.delete(queryClient);
  open?.waiting.forEach((settle) => settle(true));
}

/** `true` : le compte est arrivé pendant l'attente ; `false` : rien à attendre, ou rien n'est venu. */
export function countsPushArrives(queryClient: QueryClient, signal?: AbortSignal): Promise<boolean> {
  const open = windows.get(queryClient);
  const left = (open?.until ?? 0) - Date.now();
  if (open === undefined || left <= 0) return Promise.resolve(false);
  return new Promise((resolve) => {
    const settle = (pushed: boolean): void => {
      clearTimeout(handle);
      open.waiting.delete(settle);
      resolve(pushed);
    };
    const handle = setTimeout(() => settle(false), left);
    open.waiting.add(settle);
    signal?.addEventListener('abort', () => settle(false), { once: true });
  });
}
