import { anySignal } from '@/lib/api/abort';

export type IdleFetch = { readonly fetchImpl: typeof fetch; /** Le délai a couru : c'est lui qui a arrêté, pas l'appelant. */ readonly isStalled: () => boolean };

/**
 * Un `fetch` qui renonce quand AUCUN octet n'arrive pendant `idleMs`. Chaque octet reçu relance le délai : un gros fichier sur un
 * réseau lent descend jusqu'au bout. Il ne mesure que la descente : `fetch` ne dit rien des octets qui montent.
 */
export function idleFetch(idleMs: number, fetchImpl: typeof fetch = (input, init) => fetch(input, init)): IdleFetch {
  const stalled = new AbortController();

  const watched = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const rest = (): void => clearTimeout(timer);
    const beat = (): void => {
      rest();
      timer = setTimeout(() => stalled.abort(new DOMException('No byte received.', 'TimeoutError')), idleMs);
    };
    beat();
    const signal = init?.signal == null ? stalled.signal : anySignal([init.signal, stalled.signal]);
    const response = await fetchImpl(input, { ...init, signal }).catch((error: unknown) => {
      rest();
      throw error;
    });
    if (response.body === null) {
      rest();
      return response;
    }
    const reader = response.body.getReader();
    const body = new ReadableStream<Uint8Array>({
      start: (controller) =>
        signal.addEventListener('abort', () => {
          rest();
          controller.error(signal.reason);
          void reader.cancel().catch(() => undefined);
        }, { once: true }),
      async pull(controller) {
        const { done, value } = await reader.read();
        if (signal.aborted) return;
        if (done) {
          rest();
          return controller.close();
        }
        beat();
        controller.enqueue(value);
      },
      cancel(reason) {
        rest();
        return reader.cancel(reason);
      },
    });
    return new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers });
  };

  return { fetchImpl: watched as typeof fetch, isStalled: () => stalled.signal.aborted };
}
