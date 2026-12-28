import { anySignal } from '@/lib/api/abort';
import type { XhrFetchInit, XhrLike } from '@/lib/api/xhr-fetch';

/** 32 Kio/s, en octets par milliseconde : le réseau le plus lent dont on attende encore la fin. */
const SLOWEST_PACE = 32.768;

/**
 * Le pendant de `idleFetch` pour ce qui MONTE (#26492) : renonce quand AUCUN octet ne part pendant `idleMs`. Chaque octet parti
 * relance le délai : un envoi lent va au bout. « Parti » veut dire remis au système, qui peut en tenir plusieurs Mo : le dernier
 * octet remis, il laisse d'abord au tout le temps de monter, et ne compte le silence qu'après.
 */
export async function idleUpload(idleMs: number, url: string, init: XhrFetchInit, create?: () => XhrLike): Promise<Response> {
  const stalled = new AbortController();
  let furthest = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const allow = (ms: number): void => {
    clearTimeout(timer);
    timer = setTimeout(() => stalled.abort(), ms);
  };
  const onUploadProgress = (sent: number, total: number): void => {
    if (sent <= furthest) return;
    furthest = sent;
    allow(sent < total ? idleMs : idleMs + total / SLOWEST_PACE);
  };
  allow(idleMs);
  try {
    const signal = init.signal === undefined ? stalled.signal : anySignal([init.signal, stalled.signal]);
    /** À la demande, comme `http.ts` : lue d'emblée ici, elle alourdirait le premier affichage. */
    const { xhrFetch } = await import('@/lib/api/xhr-fetch');
    return await xhrFetch(url, { ...init, signal }, { onUploadProgress, ...(create === undefined ? {} : { create }) });
  } finally {
    clearTimeout(timer);
  }
}
