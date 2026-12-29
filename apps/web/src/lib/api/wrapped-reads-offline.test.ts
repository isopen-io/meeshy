import { onlineManager } from '@tanstack/react-query';
import { afterEach, expect, test } from 'bun:test';

import type { HttpTransport } from './http';
import { postQueryOptions } from './publication-detail';
import { createAppQueryClient } from './query-client';

/** Une lecture emballée (`persister`) attend le réseau comme les autres : hors ligne, l'écran garde son cache ou son squelette, sans erreur. */
afterEach(() => onlineManager.setOnline(true));

test('hors ligne, une lecture emballée ne part pas et ne rend aucune erreur', async () => {
  let asked = 0;
  const transport = {
    request: async () => {
      asked += 1;
      return { ok: false, status: 0, error: 'réseau' };
    },
  } as unknown as HttpTransport;
  const client = createAppQueryClient({ storage: { getItem: () => null, setItem: () => {}, removeItem: () => {} }, buster: 't' });
  onlineManager.setOnline(false);
  void client.fetchQuery({ ...postQueryOptions({ source: 'gateway', transport, postId: 'p1' }), retry: false }).catch(() => undefined);
  await Promise.resolve();

  expect(asked).toBe(0);
  expect(client.getQueryCache().getAll()[0]?.state.fetchStatus).toBe('paused');
  client.clear();
});
