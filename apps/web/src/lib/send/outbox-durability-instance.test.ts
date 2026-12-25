import { afterEach, expect, test } from 'bun:test';

import { messagesQueryKey } from '@/lib/api/messages';
import { appQueryClient } from '@/lib/api/query-client';
import type { Message } from '@/lib/api/types';
import { localMessage, threadPages } from '@/test-support/thread-cache';

import type { LocalMessage } from './local-message';
import { outboxDurability } from './outbox-durability-instance';
import { entriesOf, outboxStore } from './outbox-store';

afterEach(() => {
  outboxStore.setState({ entries: {} });
  appQueryClient.removeQueries({ queryKey: messagesQueryKey('c-vrai') });
});

test('la file de l’application suit le cache des fils de l’application : ce que le serveur redit la quitte (#24421)', async () => {
  await outboxDurability.start();
  const row = localMessage({ id: 'cid_vrai', senderId: 'u', content: 'texte' });
  outboxStore.getState().enqueue('c-vrai', { message: { ...row, clientMessageId: 'cid_vrai' } as unknown as LocalMessage, delivery: 'failed', attempts: 1, startedAt: 0 });
  expect(entriesOf(outboxStore.getState(), 'c-vrai')).toHaveLength(1);
  appQueryClient.setQueryData(messagesQueryKey('c-vrai'), threadPages([{ ...row, id: 'srv-1', clientMessageId: 'cid_vrai' } as Message]));
  expect(entriesOf(outboxStore.getState(), 'c-vrai')).toEqual([]);
});
