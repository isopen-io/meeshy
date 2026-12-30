import { describe, expect, test } from 'bun:test';

import { QueryClient } from '@tanstack/react-query';

import { createHttpTransport } from '@/lib/api/http';
import { fakeIndexedDb } from '@/lib/share-incoming/idb-double';

import { acrossTabs, type AcrossTabs } from './across-tabs';
import { idbDeviceLeases, idbDeviceRecords, SEND_QUEUE_DB_NAME } from './device-records';
import { createOutboxDurability } from './outbox-durability';
import { eraseStoredOutbox, outboxRecordKey, readStoredOutbox } from './outbox-records';
import { createOutboxStore } from './outbox-store';
import { performSend, type SendDeps } from './perform-send';

/**
 * LA FILE DU FIL, PARTAGÉE PAR LES ONGLETS DU COMPTE (#8682) — un message posé
 * hors ligne survit à son onglet, quoi que fasse l'autre, et ne part qu'une fois.
 */
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** `navigator.locks` : un nom à la fois, partagé par les onglets ; le navigateur rend ceux d'un onglet qui meurt (`die`). */
function browserLocks() {
  const held = new Map<string, symbol>();
  const tabLocks = () => {
    const owner = Symbol('onglet');
    return {
      request: async (name: string, _options: unknown, callback: (lock: unknown) => Promise<boolean>): Promise<boolean> => {
        if (held.has(name)) return callback(null);
        held.set(name, owner);
        return callback({ name }).finally(() => {
          if (held.get(name) === owner) held.delete(name);
        });
      },
      die: () => [...held].forEach(([name, holder]) => (holder === owner ? held.delete(name) : false)),
    };
  };
  return { ...tabLocks(), tabLocks };
}

function browser(options: { readonly acrossTabs?: AcrossTabs } = {}) {
  const idb = fakeIndexedDb();
  const records = idbDeviceRecords(idb.factory);
  const net = { online: false, answersIn: 20 };
  const sent: string[] = [];
  const thread: string[] = [];
  const scheduled: (() => void)[] = [];
  const delays: number[] = [];
  const fetchImplOf = (dead: { value: boolean }) => (async (_input: unknown, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as { readonly content: string; readonly clientMessageId: string };
    sent.push(body.content);
    await pause(body.content.startsWith('lent') ? 60 : net.answersIn);
    if (dead.value) return new Promise<Response>(() => undefined);
    if (!thread.includes(body.content)) thread.push(body.content);
    return new Response(JSON.stringify({ success: true, data: { id: `srv-${sent.length}`, clientMessageId: body.clientMessageId, conversationId: 'c', senderId: 'ada', createdAt: '2026-12-30T10:00:00.000Z' } }), { status: 200 });
  }) as unknown as typeof fetch;
  const tab = (own: { readonly acrossTabs?: AcrossTabs } = {}) => {
    const dead = { value: false };
    const fetchImpl = fetchImplOf(dead);
    const outbox = createOutboxStore();
    const queryClient = new QueryClient();
    const deps = (): SendDeps => ({ source: 'gateway', transport: createHttpTransport({ base: '', fetchImpl }), queryClient, outbox, online: net.online });
    const durability = createOutboxDurability({ outbox, records, activeViewer: () => 'ada', deps, schedule: (work, ms) => {
      scheduled.push(work);
      delays.push(ms);
    }, acrossTabs: acrossTabs({ locks: null, leases: idbDeviceLeases(idb.factory), now: () => Date.now() }), ...options, ...own });
    const send = async (content: string, at?: number) => {
      await performSend({ conversationId: 'c', draft: { content, originalLanguage: 'fr' }, viewerId: 'ada', deps: { ...deps(), ...(at === undefined ? {} : { now: () => at }) } });
      await durability.settled();
    };
    return { outbox, durability, send, dies: () => void (dead.value = true) };
  };
  const waiting = async () => ((await readStoredOutbox(records, 'ada'))?.['c'] ?? []).map((entry) => entry.message.content).sort();
  return { idb, records, net, sent, thread, scheduled, delays, tab, waiting };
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

const KINDS: readonly { readonly name: string; readonly options: () => { readonly acrossTabs?: AcrossTabs } }[] = [
  { name: 'avec `navigator.locks`', options: () => ({ acrossTabs: acrossTabs({ locks: browserLocks() }) }) },
  { name: 'par le bail de l’appareil', options: () => ({}) },
];

for (const { name, options } of KINDS) describe(`l’ordre du fil, ${name}`, () => {
  test('un onglet joue le premier message, lent : l’autre n’envoie pas le second avant lui, et y revient', async () => {
    const w = browser(options());
    const one = w.tab();
    await one.durability.start();
    await one.send('lent, le premier');
    await pause(3);
    await one.send('le second');
    const two = w.tab();
    await two.durability.start();
    w.net.online = true;
    await Promise.all([one.durability.flush(), two.durability.flush()]);
    expect(w.thread).toEqual(['lent, le premier', 'le second']);
    expect(w.scheduled.length).toBeGreaterThan(0);
    w.scheduled.splice(0).forEach((work) => work());
    await pause(30);
    expect([...w.sent]).toEqual(['lent, le premier', 'le second']);
    expect([one, two].map(({ outbox }) => outbox.getState().entries['c'] ?? [])).toEqual([[], []]);
  });

  test('un onglet qui découvre la file pendant que le premier message est en vol attend, déjà ouvert comme à peine ouvert', async () => {
    for (const opened of ['avant', 'pendant'] as const) {
      const w = browser(options());
      const one = w.tab();
      const two = w.tab();
      await one.durability.start();
      if (opened === 'avant') await two.durability.start();
      await one.send('lent, le premier');
      await pause(3);
      await one.send('le second');
      w.net.online = true;
      const first = one.durability.flush();
      await pause(25);
      await Promise.all([first, opened === 'avant' ? two.durability.flush() : two.durability.start()]);
      expect(w.thread).toEqual(['lent, le premier', 'le second']);
      expect(w.sent).toEqual(['lent, le premier', 'le second']);
      expect(w.scheduled.length).toBeGreaterThan(0);
    }
  });
});

describe('ce qu’un onglet fermé a laissé', () => {
  test('part au simple retour du réseau, d’un onglet déjà ouvert', async () => {
    const w = browser();
    const closed = w.tab();
    const open = w.tab();
    await closed.durability.start();
    await open.durability.start();
    await closed.send('laissé');
    w.net.online = true;
    await open.durability.flush();
    expect(w.sent).toEqual(['laissé']);
    await open.durability.settled();
    expect(await w.waiting()).toEqual([]);
  });

  test('un message que l’autre onglet envoie en ce moment ne se prend pas : on y reviendra', async () => {
    const w = browser();
    const one = w.tab();
    const two = w.tab();
    await one.durability.start();
    await two.durability.start();
    w.net.online = true;
    w.net.answersIn = 60;
    const sending = one.send('en vol');
    await pause(20);
    await two.durability.flush();
    expect(two.outbox.getState().entries['c'] ?? []).toEqual([]);
    expect(w.scheduled).toHaveLength(1);
    await sending;
    expect(w.sent).toEqual(['en vol']);
  });
});

describe('un premier envoi en vol dans un autre onglet', () => {
  test('ne repart pas de l’onglet qu’on ouvre, même réveillé deux fois ; son onglet mort, il est repris', async () => {
    const w = browser();
    const one = w.tab();
    await one.durability.start();
    w.net.online = true;
    const sending = one.send('lent, en vol');
    await pause(20);
    const two = w.tab();
    await two.durability.start();
    await two.durability.flush();
    expect(two.outbox.getState().entries['c']?.map(({ message }) => message.content)).toEqual(['lent, en vol']);
    expect(w.sent).toEqual(['lent, en vol']);
    const real = Date.now;
    Date.now = () => real() + 181_000;
    try {
      await two.durability.flush();
    } finally {
      Date.now = real;
    }
    expect(w.sent).toEqual(['lent, en vol', 'lent, en vol']);
    await sending;
  });
});

describe('la page se recharge pendant un premier envoi (#8682)', () => {
  test('le message repart aussitôt, et passe avant celui qu’on écrit ensuite', async () => {
    const w = browser();
    const locks = browserLocks();
    const before = locks.tabLocks();
    const old = w.tab({ acrossTabs: acrossTabs({ locks: before }) });
    await old.durability.start();
    w.net.online = true;
    w.net.answersIn = 5;
    void old.send('le premier');
    await pause(2);
    old.dies();
    before.die();
    const page = w.tab({ acrossTabs: acrossTabs({ locks: locks.tabLocks() }) });
    await page.durability.start();
    expect(w.sent).toEqual(['le premier', 'le premier']);
    await page.send('le second');
    expect(w.thread).toEqual(['le premier', 'le second']);
    expect(w.scheduled).toEqual([]);
  });

  test('l’autre onglet, déjà ouvert, le reprend aussi dès que le premier est mort — jamais tant qu’il vit', async () => {
    const w = browser();
    const locks = browserLocks();
    const first = locks.tabLocks();
    const one = w.tab({ acrossTabs: acrossTabs({ locks: first }) });
    const two = w.tab({ acrossTabs: acrossTabs({ locks: locks.tabLocks() }) });
    await one.durability.start();
    await two.durability.start();
    w.net.online = true;
    void one.send('lent, en vol');
    await pause(10);
    const real = Date.now;
    Date.now = () => real() + 400_000;
    try {
      await two.durability.flush();
      expect(w.sent).toEqual(['lent, en vol']);
      one.dies();
      first.die();
      await two.durability.flush();
      expect(w.sent).toEqual(['lent, en vol', 'lent, en vol']);
    } finally {
      Date.now = real;
    }
  });

  test('sans Web Locks, la relance n’attend pas plus que le bail de l’onglet mort', async () => {
    const w = browser();
    const old = w.tab();
    await old.durability.start();
    w.net.online = true;
    void old.send('lent, laissé');
    await pause(10);
    old.dies();
    const page = w.tab();
    await page.durability.start();
    const real = Date.now;
    let ahead = 0;
    Date.now = () => real() + ahead;
    try {
      for (let turn = 0; turn < 6 && w.sent.length < 2; turn += 1) {
        ahead += w.delays.shift() ?? 0;
        w.scheduled.shift()?.();
        await pause(20);
      }
    } finally {
      Date.now = real;
    }
    expect(w.sent).toEqual(['lent, laissé', 'lent, laissé']);
    expect(ahead).toBeLessThanOrEqual(182_000);
  });
});

test('dans un même onglet, ce qui attend derrière un message en vol part après lui (#8682)', async () => {
  const w = browser();
  const one = w.tab();
  await one.durability.start();
  w.net.online = true;
  const sending = one.send('lent, le premier');
  await pause(10);
  w.net.online = false;
  await one.send('le second');
  w.net.online = true;
  await one.durability.flush();
  expect(w.sent).toEqual(['lent, le premier']);
  await sending;
  await pause(60);
  expect(w.thread).toEqual(['lent, le premier', 'le second']);
});

test('appareil plein : l’ancienne liste d’un compte part avec lui, ses envois déjà repris compris', async () => {
  const w = browser();
  const entry = (id: string) => ({ delivery: 'failed', startedAt: 1, attempts: 1, message: { id, clientMessageId: id, content: `secret ${id}` } });
  w.idb.put(SEND_QUEUE_DB_NAME, 'jobs', 'taken', ['cid_1']);
  w.idb.put(SEND_QUEUE_DB_NAME, 'jobs', outboxRecordKey('ada'), { c: [entry('cid_1'), entry('cid_2')] });
  w.idb.put(SEND_QUEUE_DB_NAME, 'jobs', outboxRecordKey('bob'), { c: [entry('cid_3')] });
  w.idb.failWrites();
  await eraseStoredOutbox(w.records, 'ada');
  const left = JSON.stringify([...w.idb.rowsOf(SEND_QUEUE_DB_NAME, 'jobs').entries()]);
  expect(left).not.toContain('secret cid_1');
  expect(left).not.toContain('secret cid_2');
  expect(left).toContain('secret cid_3');
});

test('huit messages posés dans la même milliseconde gardent leur ordre après un rechargement', async () => {
  const w = browser();
  const one = w.tab();
  await one.durability.start();
  const all = ['1', '2', '3', '4', '5', '6', '7', '8'];
  for (const content of all) await one.send(content, 1_800_000_000_000);
  w.net.online = true;
  w.net.answersIn = 1;
  await w.tab().durability.start();
  expect(w.sent).toEqual(all);
});
