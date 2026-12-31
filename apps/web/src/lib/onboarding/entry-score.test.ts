import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { describe, expect, test } from 'bun:test';

import { ambientEngagementQueryOptions } from '@/lib/api/engagement';
import { ENGAGEMENT_PROGRESS_FIXTURE } from '@/lib/api/engagement-fixture';
import { ENGAGEMENT_PROGRESS_QUERY_KEY } from '@/lib/api/game-state-order';
import type { HttpRequest, HttpTransport } from '@/lib/api/http';

import { readEntryScore } from './entry-score';

/** L'ENTRÉE DU PARCOURS NE RELIT PAS `/me/engagement` (#26652) — combien de lectures partent, et quand. */
function page(served: 'ok' | 'down' = 'ok') {
  const paths: string[] = [];
  const transport = {
    request: async ({ path }: HttpRequest) => {
      paths.push(path);
      return served === 'ok' ? { ok: true, data: ENGAGEMENT_PROGRESS_FIXTURE } : { ok: false, status: 503, error: 'panne' };
    },
  } as unknown as HttpTransport;
  return { paths, client: new QueryClient(), deps: { source: 'gateway' as const, transport }, openedAt: Date.now() - 1_000 };
}

describe('le score à l’entrée du parcours', () => {
  test('la barre du joueur vient de le lire : aucune lecture de plus', async () => {
    const { paths, ...read } = page();
    const stop = new QueryObserver(read.client, ambientEngagementQueryOptions(read.deps)).subscribe(() => undefined);
    for (let turn = 0; turn < 20 && read.client.isFetching() > 0; turn += 1) await new Promise((resolve) => setTimeout(resolve, 0));
    read.client.setQueryData(ENGAGEMENT_PROGRESS_QUERY_KEY, read.client.getQueryData(ENGAGEMENT_PROGRESS_QUERY_KEY), { updatedAt: read.openedAt + 500 });
    const score = await readEntryScore(read);
    expect(score).toBe(read.client.getQueryData<{ level: { value: number } }>(ENGAGEMENT_PROGRESS_QUERY_KEY)?.level.value as number);
    expect(paths).toHaveLength(1);
    stop();
  });

  test('une copie d’un lancement précédent se relit ; illisible, aucun chiffre n’est inventé', async () => {
    const { paths, ...read } = page();
    await readEntryScore(read);
    const held = read.client.getQueryData(ENGAGEMENT_PROGRESS_QUERY_KEY);
    read.client.setQueryData(ENGAGEMENT_PROGRESS_QUERY_KEY, held, { updatedAt: read.openedAt - 60_000 });
    await readEntryScore(read);
    expect(paths).toHaveLength(2);
    expect(await readEntryScore(page('down'))).toBeNull();
  });
});
