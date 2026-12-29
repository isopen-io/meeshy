import { StrictMode, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { AdminDeps } from '@/lib/api/admin';
import type { HttpRequest, HttpTransport } from '@/lib/api/http';
import type { SocketClient } from '@/lib/net/socket';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { useHostMetrics, type LiveSource } from './use-host-metrics';

/**
 * #22338 — le `.then` de l'accusé d'abonnement est gardé par `stopped`, pas
 * ses deux `.catch` (lignes 86 et 108) : un accusé rejeté après le démontage
 * pose `setLive(false)` sur un écran parti. Le cas monté sous StrictMode
 * prouve que l'accusé abouti allume bien `live`.
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(() => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

let container: HTMLDivElement;
let root: Root;

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
});

const neverTransport: HttpTransport = {
  request: (_request: HttpRequest): Promise<never> => new Promise(() => undefined),
} as unknown as HttpTransport;

const deps: AdminDeps = { source: 'gateway', transport: neverTransport };

function deferredAck(): { readonly promise: Promise<unknown>; readonly resolve: (value: unknown) => void; readonly reject: (reason: unknown) => void } {
  let resolve!: (value: unknown) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<unknown>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function socketServing(ack: { readonly promise: Promise<unknown> }): SocketClient {
  return {
    connected: true,
    connect: () => undefined,
    disconnect: () => undefined,
    on: () => undefined,
    off: () => undefined,
    emit: () => undefined,
    emitWithAck: () => ack.promise,
  } as SocketClient;
}

function mountMetrics(liveSource: LiveSource, strict: boolean): { readonly live: () => boolean } {
  let latest: ReturnType<typeof useHostMetrics> | null = null;
  function Probe() {
    latest = useHostMetrics({ deps, enabled: true, liveSource, pollMs: 60_000 });
    return null;
  }
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  act(() => {
    root.render(
      <QueryClientProvider client={client}>
        {strict ? (
          <StrictMode>
            <Probe />
          </StrictMode>
        ) : (
          <Probe />
        )}
      </QueryClientProvider>,
    );
  });
  return {
    live: () => {
      if (latest === null) throw new Error('sonde non montée');
      return latest.live;
    },
  };
}

describe('useHostMetrics — accusé rejeté après démontage (#22338)', () => {
  test('sous StrictMode, un accusé abouti allume le direct', async () => {
    const ack = deferredAck();
    const probe = mountMetrics((watcher) => Promise.resolve(watcher(socketServing(ack))), true);
    await act(async () => {
      ack.resolve({ ok: true, snapshot: { samples: [] } });
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(probe.live()).toBe(true);
  });

  test('un accusé rejeté après le démontage ne programme AUCUN rendu, même sans window', async () => {
    const ack = deferredAck();
    const probe = mountMetrics((watcher) => Promise.resolve(watcher(socketServing(ack))), false);
    expect(probe.live()).toBe(false);
    act(() => {
      root.unmount();
    });
    const realWindow = globalThis.window;
    delete (globalThis as { window?: unknown }).window;
    try {
      ack.reject(new Error('accusé perdu'));
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    } finally {
      (globalThis as { window?: unknown }).window = realWindow;
    }
    expect(probe.live()).toBe(false);
  });
});
