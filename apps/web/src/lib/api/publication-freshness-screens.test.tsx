import { QueryClientProvider } from '@tanstack/react-query';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { apiDeps } from './deps';
import type { HttpRequest, HttpTransport } from './http';
import { acquirePublicationRoom, bindPublicationRoomTransport } from './publication-rooms';
import { useComments, usePost } from './query';
import { appQueryClient } from './query-client';
import { installReturnAuthority } from './return-rereads';

/** Les écrans prennent bien ces fraîcheurs (#26655) : fermer puis rouvrir une publication ne coûte rien, la modifier si. */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const live = apiDeps as { source: typeof apiDeps.source; transport: HttpTransport };
const original = { source: live.source, transport: live.transport };
const mounter = createActMounter();
const closings: (() => void)[] = [];
const asked: string[] = [];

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
});
afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

function Publication({ edits }: { readonly edits: boolean }) {
  usePost('p1', edits ? { always: true } : {});
  useComments('p1');
  return null;
}

const visit = async (edits = false): Promise<void> => {
  await mounter.mount(
    <QueryClientProvider client={appQueryClient}>
      <Publication edits={edits} />
    </QueryClientProvider>,
  );
  await mounter.settle();
  await mounter.settle();
  mounter.unmountAll();
};

describe('fermer puis rouvrir une publication', () => {
  test('ni la fiche ni ses commentaires ne se relisent ; l’écran de modification relit la fiche', async () => {
    live.source = 'gateway';
    live.transport = Object.assign(Object.create(original.transport) as HttpTransport, {
      request: async ({ path }: HttpRequest) => {
        asked.push(path);
        return path.includes('/comments')
          ? { ok: true, data: [], pagination: { limit: 20, hasMore: false, nextCursor: null } }
          : { ok: true, data: { id: 'p1', type: 'POST', createdAt: '2026-12-28T09:00:00Z' } };
      },
    });
    const room = bindPublicationRoomTransport({ join: () => undefined, leave: () => undefined });
    closings.push(acquirePublicationRoom('p1'), room.detach, installReturnAuthority({ queryClient: appQueryClient, holds: () => true, rereads: () => undefined }));

    await visit();
    expect(asked).toHaveLength(2);
    await visit();
    expect(asked).toHaveLength(2);
    await visit(true);
    expect(asked).toHaveLength(3);
    expect(asked[2]).not.toContain('comments');
  });
});
