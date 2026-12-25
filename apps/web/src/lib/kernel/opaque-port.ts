import type { KernelOpaque, KernelOpaqueCall, KernelOpaqueReply, KernelOpaqueRequest } from './kernel-opaque';

/** Le côté Worker : une demande, une réponse. Un échec ne dit jamais pourquoi — son message pourrait citer une entrée. */
export async function answerOpaque(engine: KernelOpaque, request: KernelOpaqueRequest): Promise<KernelOpaqueReply> {
  try {
    return { id: request.id, ok: true, value: await run(engine, request) };
  } catch {
    return { id: request.id, ok: false };
  }
}

function run(engine: KernelOpaque, call: KernelOpaqueCall): Promise<unknown> {
  switch (call.op) {
    case 'startRegistration':
      return engine.startRegistration(...call.args);
    case 'finishRegistration':
      return engine.finishRegistration(...call.args);
    case 'startLogin':
      return engine.startLogin(...call.args);
    case 'finishLogin':
      return engine.finishLogin(...call.args);
  }
}

export type KernelOpaqueWorker = {
  postMessage(request: KernelOpaqueRequest): void;
  addEventListener(type: 'message', listener: (event: { readonly data: KernelOpaqueReply }) => void): void;
  addEventListener(type: 'error' | 'messageerror', listener: () => void): void;
  terminate(): void;
};

export class KernelOpaqueFailed extends Error {
  constructor() {
    super('kernel opaque failed');
  }
}

const openWorker = (): KernelOpaqueWorker => new Worker(new URL('./opaque-worker.ts', import.meta.url), { type: 'module', name: 'meeshy-kernel-opaque' });

type Waiting = { readonly resolve: (value: unknown) => void; readonly reject: (error: Error) => void };

/**
 * OPAQUE dans un Worker, créé au premier code tapé : les 430 Ko du WASM ne se chargent qu'alors, et les 64 Mio d'Argon2id
 * ne figent pas la page. `close` termine le Worker, et la mémoire où le code a transité part avec lui.
 */
export function createKernelOpaque(open: () => KernelOpaqueWorker = openWorker): KernelOpaque {
  const waiting = new Map<number, Waiting>();
  let worker: KernelOpaqueWorker | null = null;
  let next = 0;

  const close = (): void => {
    worker?.terminate();
    worker = null;
    const pending = [...waiting.values()];
    waiting.clear();
    pending.forEach(({ reject }) => reject(new KernelOpaqueFailed()));
  };

  const start = (): KernelOpaqueWorker => {
    const created = open();
    created.addEventListener('message', ({ data }) => {
      const entry = waiting.get(data.id);
      waiting.delete(data.id);
      if (data.ok) entry?.resolve(data.value);
      else entry?.reject(new KernelOpaqueFailed());
    });
    const died = () => {
      if (worker === created) close();
    };
    created.addEventListener('error', died);
    created.addEventListener('messageerror', died);
    return created;
  };

  const call = <T>(request: KernelOpaqueCall): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      const id = ++next;
      waiting.set(id, { resolve: (value) => resolve(value as T), reject });
      worker ??= start();
      worker.postMessage({ ...request, id });
    });

  return {
    startRegistration: (...args) => call({ op: 'startRegistration', args }),
    finishRegistration: (...args) => call({ op: 'finishRegistration', args }),
    startLogin: (...args) => call({ op: 'startLogin', args }),
    finishLogin: (...args) => call({ op: 'finishLogin', args }),
    close,
  };
}
