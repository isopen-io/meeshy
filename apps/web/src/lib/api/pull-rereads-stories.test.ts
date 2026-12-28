import { QueryObserver } from '@tanstack/react-query';
import { afterEach, describe, expect, test } from 'bun:test';

import type { ApiResult, HttpRequest, HttpTransport } from './http';
import { pullFeedAction, refreshListAction } from './query';
import { appQueryClient } from './query-client';
import { STORY_TRAY_QUERY_KEY, storyTrayQueryOptions, type StoryTrayPost } from './stories';
import { OWN_COUNTS_INTERVAL_MS, SEEN_ELSEWHERE_INTERVAL_MS } from './stories-delta';

/**
 * **TIRER NE REDEMANDE QUE LES STORIES QUI ONT BOUGÉ** (#26655) — la règle d'iOS (`StoryTrayReads.deltaCursor`) et
 * d'Android (`StoryDeltaCursor.forReread`), sur la liste comme sur le fil : les deux montrent le plateau. Une story sortie
 * de mon audience ne s'annonce pas, la lecture entière bornée la retire, au tirer aussi.
 */

const NOW = Date.parse('2026-12-28T12:00:00Z');
const iso = (minutes: number): string => new Date(NOW + minutes * 60_000).toISOString();
const story = (id: string, author = 'ines') => ({ id, type: 'STORY', createdAt: iso(-60), updatedAt: iso(-60), expiresAt: iso(20 * 60), author: { id: author } });

const closings: (() => void)[] = [];
afterEach(() => {
  closings.splice(0).forEach((close) => close());
  appQueryClient.clear();
});

async function trayOf(rows: readonly StoryTrayPost[]) {
  const clock = { at: NOW };
  const served = { rows };
  const asked: ('entière' | 'changements')[] = [];
  const transport = {
    identity: () => 'u:moi',
    request: async (request: HttpRequest): Promise<ApiResult<unknown>> => {
      const isDelta = request.path.includes('updatedSince=');
      asked.push(isDelta ? 'changements' : 'entière');
      return { ok: true, data: isDelta ? [] : served.rows, meta: { deletedIds: [], deletedIdsTruncated: false }, pagination: { limit: 50, hasMore: false, nextCursor: null } } as never;
    },
  } as unknown as HttpTransport;
  const observer = new QueryObserver(appQueryClient, { ...storyTrayQueryOptions({ source: 'gateway', transport }, () => clock.at), staleTime: Infinity } as never);
  closings.push(observer.subscribe(() => undefined));
  await new Promise((resolve) => setTimeout(resolve, 1));
  const ids = () => appQueryClient.getQueryData<readonly StoryTrayPost[]>(STORY_TRAY_QUERY_KEY)?.map(({ id }) => id);
  return { clock, served, asked, ids };
}

const PULLS = [
  ['la liste des conversations', refreshListAction],
  ['le fil des publications', pullFeedAction],
] as const;

for (const [where, pull] of PULLS) {
  describe(`tirer ${where}`, () => {
    test('ne demande que les stories changées', async () => {
      const o = await trayOf([story('a')]);
      await pull();
      await pull();
      expect(o.asked).toEqual(['entière', 'changements', 'changements']);
      expect(o.ids()).toEqual(['a']);
    });

    test('passé cinq minutes, relit le plateau en entier et retire une story sortie de mon audience', async () => {
      const o = await trayOf([story('b'), story('a')]);
      o.served.rows = [story('a')];
      o.clock.at = NOW + SEEN_ELSEWHERE_INTERVAL_MS - 1;
      await pull();
      expect(o.ids()).toHaveLength(2);
      o.clock.at = NOW + SEEN_ELSEWHERE_INTERVAL_MS;
      await pull();
      expect(o.asked).toEqual(['entière', 'changements', 'entière']);
      expect(o.ids()).toEqual(['a']);
    });

    test('une de mes stories en ligne : la lecture entière revient au bout d’une minute', async () => {
      const o = await trayOf([story('mienne', 'moi')]);
      o.clock.at = NOW + OWN_COUNTS_INTERVAL_MS;
      await pull();
      expect(o.asked).toEqual(['entière', 'entière']);
    });
  });
}
