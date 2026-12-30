import { describe, expect, test } from 'bun:test';

import { QueryClient } from '@tanstack/react-query';

import { createHttpTransport } from '@/lib/api/http';
import { fakeIndexedDb } from '@/lib/share-incoming/idb-double';

import { idbDeviceRecords, SEND_QUEUE_DB_NAME } from './device-records';
import { createOutboxDurability } from './outbox-durability';
import { outboxRecordKey, readStoredOutbox } from './outbox-records';
import { createOutboxStore } from './outbox-store';
import { performSend, type SendDeps } from './perform-send';

/**
 * LA FILE DU FIL, PARTAGÉE PAR LES ONGLETS DU COMPTE (#8682) — un message posé
 * hors ligne survit à son onglet, quoi que fasse l'autre, et ne part qu'une fois.
 */
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function browser() {
  const idb = fakeIndexedDb();
  const records = idbDeviceRecords(idb.factory);
  const net = { online: false };
  const sent: string[] = [];
  const fetchImpl = (async (_input: unknown, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as { readonly content: string; readonly clientMessageId: string };
    sent.push(body.content);
    await pause(20);
    return new Response(JSON.stringify({ success: true, data: { id: `srv-${sent.length}`, clientMessageId: body.clientMessageId, conversationId: 'c', senderId: 'ada', createdAt: '2026-12-30T10:00:00.000Z' } }), { status: 200 });
  }) as unknown as typeof fetch;
  const tab = () => {
    const outbox = createOutboxStore();
    const queryClient = new QueryClient();
    const deps = (): SendDeps => ({ source: 'gateway', transport: createHttpTransport({ base: '', fetchImpl }), queryClient, outbox, online: net.online });
    const durability = createOutboxDurability({ outbox, records, activeViewer: () => 'ada', deps });
    const send = async (content: string) => {
      await performSend({ conversationId: 'c', draft: { content, originalLanguage: 'fr' }, viewerId: 'ada', deps: deps() });
      await durability.settled();
    };
    return { outbox, durability, send };
  };
  const waiting = async () => ((await readStoredOutbox(records, 'ada'))?.['c'] ?? []).map((entry) => entry.message.content).sort();
  return { idb, records, net, sent, tab, waiting };
}

describe('deux onglets, une file', () => {
  test('le message d’un onglet fermé survit à ce que l’autre écrit, et part à la réouverture', async () => {
    const w = browser();
    const one = w.tab();
    const two = w.tab();
    await one.durability.start();
    await two.durability.start();
    await one.send('du premier');
    await two.send('du second');
    expect(await w.waiting()).toEqual(['du premier', 'du second']);
    w.net.online = true;
    await w.tab().durability.start();
    expect([...w.sent].sort()).toEqual(['du premier', 'du second']);
    expect(await w.waiting()).toEqual([]);
  });

  test('le réseau revient dans deux onglets qui tiennent le même message : il part une fois, et quitte les deux au réveil suivant', async () => {
    const w = browser();
    const one = w.tab();
    await one.durability.start();
    await one.send('coucou');
    const two = w.tab();
    await two.durability.start();
    w.net.online = true;
    await Promise.all([one.durability.flush(), two.durability.flush()]);
    await Promise.all([one.durability.flush(), two.durability.flush()]);
    expect(w.sent).toEqual(['coucou']);
    expect([one, two].map(({ outbox }) => outbox.getState().entries['c'] ?? [])).toEqual([[], []]);
  });

  test('le compte parti dans un onglet ne laisse rien, même si l’autre touche encore à son message', async () => {
    const w = browser();
    const one = w.tab();
    await one.durability.start();
    await one.send('secret');
    const two = w.tab();
    await two.durability.start();
    await two.durability.forget('ada');
    const id = one.outbox.getState().entries['c']?.[0]?.message.clientMessageId ?? '';
    one.outbox.getState().markFailed('c', id, { ok: false, status: 500, error: 'panne' });
    await one.durability.settled();
    expect(await w.waiting()).toEqual([]);
    w.net.online = true;
    await one.durability.flush();
    expect(w.sent).toEqual([]);
  });

  test('la file rangée par une version antérieure se reprend, une seule fois', async () => {
    const w = browser();
    const old = w.tab();
    await old.durability.start();
    await old.send('d’avant');
    const legacy = await readStoredOutbox(w.records, 'ada');
    await old.durability.forget('ada');
    w.idb.put(SEND_QUEUE_DB_NAME, 'jobs', outboxRecordKey('ada'), legacy);
    w.net.online = true;
    await w.tab().durability.start();
    w.idb.put(SEND_QUEUE_DB_NAME, 'jobs', outboxRecordKey('ada'), legacy);
    await w.tab().durability.start();
    expect(w.sent).toEqual(['d’avant']);
    expect(await w.waiting()).toEqual([]);
  });
});
