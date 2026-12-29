import { QueryClientProvider } from '@tanstack/react-query';
import { afterAll, afterEach, beforeAll, describe, expect, setSystemTime, test } from 'bun:test';

import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { CONVERSATION_CATEGORIES_QUERY_KEY, useConversationCategories } from './conversation-categories';
import { apiDeps } from './deps';
import type { HttpRequest, HttpTransport } from './http';
import { appQueryClient } from './query-client';
import { useStatusMoods, useStoryTray } from './query-stories';
import { LIVE_NET_MS, installReturnAuthority, resetReturnAuthoritiesForTests } from './return-rereads';
import { STATUS_MOODS_QUERY_KEY, STORY_TRAY_QUERY_KEY } from './stories';

/**
 * **CE QUE LES ÉVÈNEMENTS TIENNENT NE SE RELIT PLUS AU MONTAGE** (#26647, `26647-p2`) — le plateau, les humeurs et les
 * catégories repartaient à chaque écran monté une minute plus tard, socket connecté ou non.
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const live = apiDeps as { source: typeof apiDeps.source; transport: HttpTransport };
const original = { source: live.source, transport: live.transport };
const mounter = createActMounter();
const closings: (() => void)[] = [];
const asked: string[] = [];
const NOW = Date.parse('2026-12-28T10:00:00Z');
const socket = { live: true };

beforeAll(() => {
  ensureHappyDomRegistered({ url: 'http://localhost/' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => {
  mounter.unmountAll();
  closings.splice(0).forEach((close) => close());
  Object.assign(live, original);
  appQueryClient.clear();
  asked.length = 0;
  socket.live = true;
  setSystemTime();
});
afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const FAMILIES = {
  'le plateau des stories': { useIt: useStoryTray, queryKey: STORY_TRAY_QUERY_KEY },
  'les humeurs': { useIt: useStatusMoods, queryKey: STATUS_MOODS_QUERY_KEY },
  'les catégories': { useIt: () => ({ data: useConversationCategories(apiDeps, true) }), queryKey: CONVERSATION_CATEGORIES_QUERY_KEY },
} as const;

function serve(rows: readonly unknown[]) {
  resetReturnAuthoritiesForTests();
  live.source = 'gateway';
  live.transport = Object.assign(Object.create(original.transport) as HttpTransport, {
    request: async ({ path }: HttpRequest) => {
      asked.push(path);
      return { ok: true, data: rows };
    },
  });
  closings.push(installReturnAuthority({ queryClient: appQueryClient, holds: () => socket.live, rereads: () => undefined }));
}

async function visitAt(offsetMs: number, useIt: () => { readonly data?: unknown }): Promise<unknown> {
  setSystemTime(new Date(NOW + offsetMs));
  const seen: { data?: unknown } = {};
  function Screen() {
    seen.data = useIt().data;
    return null;
  }
  await mounter.mount(
    <QueryClientProvider client={appQueryClient}>
      <Screen />
    </QueryClientProvider>,
  );
  await mounter.settle();
  await mounter.settle();
  mounter.unmountAll();
  return seen.data;
}

for (const [name, { useIt, queryKey }] of Object.entries(FAMILIES)) {
  describe(name, () => {
    test('connecté : un écran monté deux minutes plus tard ne relit rien ; passé le filet, une fois', async () => {
      serve([]);
      await visitAt(0, useIt);
      expect(asked).toHaveLength(1);
      await visitAt(2 * 60_000, useIt);
      expect(asked).toHaveLength(1);
      await visitAt(LIVE_NET_MS, useIt);
      expect(asked).toHaveLength(2);
    });

    test('coupé, la minute revient ; un évènement qui périme relit toujours', async () => {
      serve([]);
      await visitAt(0, useIt);
      await appQueryClient.invalidateQueries({ queryKey });
      await visitAt(1_000, useIt);
      expect(asked).toHaveLength(2);
      socket.live = false;
      await visitAt(62_000, useIt);
      expect(asked).toHaveLength(3);
    });
  });
}

describe('une échéance ne s’annonce pas', () => {
  const rows = [
    { id: 'a', type: 'STORY', createdAt: new Date(NOW).toISOString(), expiresAt: new Date(NOW + 60_000).toISOString(), author: { id: 'u2' } },
    { id: 'b', type: 'STORY', createdAt: new Date(NOW).toISOString(), expiresAt: new Date(NOW + 3_600_000).toISOString(), author: { id: 'u3' } },
  ];
  const ids = (data: unknown) => (data as readonly { readonly id: string }[] | undefined)?.map(({ id }) => id);

  for (const name of ['le plateau des stories', 'les humeurs'] as const) {
    test(`${name} : ce qui est échu ne se montre plus, sans relecture`, async () => {
      serve(rows);
      expect(ids(await visitAt(0, FAMILIES[name].useIt))).toEqual(['a', 'b']);
      expect(ids(await visitAt(2 * 60_000, FAMILIES[name].useIt))).toEqual(['b']);
      expect(asked).toHaveLength(1);
    });
  }
});
