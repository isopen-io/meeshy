import { describe, expect, test } from 'bun:test';

import type { ApiResult } from '@/lib/api/http';
import type { SentMessageAck } from '@/lib/api/messages';
import { fakeIndexedDb, type FakeIndexedDb } from '@/lib/share-incoming/idb-double';

import { acrossTabs, LEASE_MS, type AcrossTabs } from './across-tabs';
import { idbDeviceLeases, SEND_QUEUE_DB_NAME } from './device-records';
import { createSendQueue, idbSendQueueStorage, type StoredSendJob } from './send-queue';
import { planSend, type SendTarget } from './send-sheet-plan';
import type { SendSheetPorts } from './send-sheet-run';

/**
 * LA FILE DE L'APPAREIL EST À TOUS LES ONGLETS (#8682) — le retour du réseau
 * les réveille ensemble : chaque envoi n'en part qu'une fois.
 */
const ok = <T,>(data: T): ApiResult<T> => ({ ok: true, data });
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** `navigator.locks` d'un navigateur : un nom à la fois, partagé par les onglets. */
const browserLocks = () => {
  const held = new Set<string>();
  return {
    request: async (name: string, _options: unknown, callback: (lock: unknown) => Promise<boolean>): Promise<boolean> => {
      if (held.has(name)) return callback(null);
      held.add(name);
      try {
        return await callback({ name });
      } finally {
        held.delete(name);
      }
    },
  };
};

const text = { kind: 'text', text: 'coucou' } as const;
const conversation = (id: string): SendTarget => ({ kind: 'conversation', conversationId: id, label: id });
const jobOf = (viewerId: string, ...ids: readonly string[]) => {
  const planned = planSend({ payload: text, targets: ids.map(conversation), caption: '', viewerId });
  if (!planned.ok) throw new Error('plan');
  return { entries: planned.entries, payload: text, language: 'fr', viewerId, labels: {} };
};
const storedJob = (id: string, viewerId: string, target: string): StoredSendJob => ({ ...jobOf(viewerId, target), id, createdAt: 1 });

function browser(options: { readonly acrossTabs?: AcrossTabs; readonly idb?: FakeIndexedDb } = {}) {
  const idb = options.idb ?? fakeIndexedDb();
  const net = { online: false, down: new Set<string>(), answersIn: 1 };
  const sent: { readonly to: string; readonly id: string }[] = [];
  let ids = 0;
  const tab = () => {
    const unused = async (): Promise<never> => Promise.reject(new Error('non utilisé'));
    const ports: SendSheetPorts = {
      online: () => net.online,
      openDirect: unused,
      openGroup: unused,
      forward: unused,
      sendMessage: async ({ conversationId, body }) => {
        await pause(net.answersIn);
        if (net.down.has(conversationId)) return { ok: false, status: 503, error: 'indisponible' };
        sent.push({ to: conversationId, id: body.clientMessageId });
        return ok<SentMessageAck>({ id: `m${sent.length}`, conversationId, createdAt: 'x' });
      },
      uploadFiles: unused,
      fetchFile: unused,
      uploadMedia: unused,
      publishMedia: unused,
      publishFromAttachment: unused,
      repost: unused,
      createTextPost: unused,
      newClientMessageId: () => `cid-${(ids += 1)}`,
    };
    const scheduled: (() => void)[] = [];
    const queue = createSendQueue({
      activeViewer: () => 'ada',
      storage: idbSendQueueStorage(idb.factory),
      portsFor: async () => ports,
      schedule: (work) => void scheduled.push(work),
      ...(options.acrossTabs === undefined ? {} : { acrossTabs: options.acrossTabs }),
    });
    return { queue, scheduled, submit: (...to: readonly string[]) => queue.submit(jobOf('ada', ...to), ports) };
  };
  const rows = () => [...idb.rowsOf(SEND_QUEUE_DB_NAME, 'jobs').entries()];
  return { idb, net, sent, tab, rows, to: () => sent.map((message) => message.to) };
}

type Kind = { readonly name: string; readonly options: () => { readonly acrossTabs?: AcrossTabs } };
const KINDS: readonly Kind[] = [
  { name: 'avec `navigator.locks`', options: () => ({ acrossTabs: acrossTabs({ locks: browserLocks() }) }) },
  { name: 'sans `navigator.locks`, par le bail de l’appareil', options: () => ({}) },
];

for (const { name, options } of KINDS) describe(`un envoi, deux onglets, ${name}`, () => {
  test('le réseau revient dans les deux au même instant : il part une fois', async () => {
    const w = browser(options());
    const one = w.tab();
    const two = w.tab();
    await two.queue.resume();
    one.submit('c1');
    await pause(10);
    w.net.online = true;
    await Promise.all([one.queue.flush(), two.queue.flush()]);
    expect(w.to()).toEqual(['c1']);
  });

  test('l’autre onglet se réveille au milieu d’un long envoi : il le laisse finir, sans attendre, et y reviendra', async () => {
    const w = browser(options());
    const one = w.tab();
    const two = w.tab();
    w.net.online = true;
    w.net.answersIn = 60;
    one.submit('c1');
    await pause(20);
    await two.queue.flush();
    expect(w.to()).toEqual([]);
    expect(two.scheduled).toHaveLength(1);
    await pause(80);
    two.scheduled.forEach((work) => work());
    await pause(10);
    expect(w.to()).toEqual(['c1']);
    expect(two.queue.jobs()).toEqual([]);
  });

  test('ce qu’un onglet a déjà servi ne repart pas de l’autre, qui n’avait vu que l’envoi en file', async () => {
    const w = browser(options());
    const one = w.tab();
    const two = w.tab();
    one.submit('c1', 'c2');
    await pause(10);
    await two.queue.flush();
    w.net.online = true;
    w.net.down.add('c2');
    await one.queue.flush();
    w.net.down.clear();
    await two.queue.flush();
    expect(w.to()).toEqual(['c1', 'c2']);
  });

  test('« Réessayer » dans la feuille pendant que l’autre onglet envoie : pas de second départ', async () => {
    const w = browser(options());
    const one = w.tab();
    const two = w.tab();
    const queued = one.submit('c1');
    await pause(10);
    w.net.online = true;
    w.net.answersIn = 60;
    const playing = two.queue.flush();
    await pause(20);
    await queued.run.retry('conversation:c1');
    await playing;
    expect(w.to()).toEqual(['c1']);
  });
});

describe('le verrou ne bloque jamais l’envoi', () => {
  test('le bail d’un onglet mort expire', async () => {
    const leases = idbDeviceLeases(fakeIndexedDb().factory);
    const clock = { now: 1_000 };
    const played: string[] = [];
    await leases.claim('envoi', 'mort', { now: clock.now, until: clock.now + LEASE_MS });
    const play = acrossTabs({ leases, now: () => clock.now });
    expect(await play('envoi', async () => void played.push('trop tôt'))).toBe(false);
    clock.now += LEASE_MS;
    expect(await play('envoi', async () => void played.push('après'))).toBe(true);
    expect(played).toEqual(['après']);
  });

  test('l’horloge recule d’un jour après la mort de l’onglet : son bail ne retient plus personne', async () => {
    const leases = idbDeviceLeases(fakeIndexedDb().factory);
    const day = 86_400_000;
    await leases.claim('envoi', 'mort', { now: 10 * day, until: 10 * day + LEASE_MS });
    expect(await acrossTabs({ locks: null, leases, now: () => 9 * day })('envoi', async () => undefined)).toBe(true);
  });

  test('l’horloge se recale d’une minute en arrière : le bail d’un onglet vivant n’est volé par personne', async () => {
    const leases = idbDeviceLeases(fakeIndexedDb().factory);
    const now = 86_400_000;
    await leases.claim('envoi', 'vivant', { now, until: now + LEASE_MS });
    expect(await acrossTabs({ locks: null, leases, now: () => now - 60_000 })('envoi', async () => undefined)).toBe(false);
  });

  test('figé plus longtemps que son bail, un onglet se réveille : ce qu’un autre a repris ne repart pas de lui', async () => {
    const idb = fakeIndexedDb();
    const clock = { now: 1_000_000 };
    const w = browser({ idb, acrossTabs: acrossTabs({ locks: null, leases: idbDeviceLeases(idb.factory), now: () => clock.now }) });
    w.net.online = true;
    w.net.answersIn = 60;
    const frozen = w.tab();
    frozen.submit('c1', 'c2');
    await pause(20);
    clock.now += LEASE_MS + 1;
    w.net.answersIn = 1;
    const awake = w.tab();
    await awake.queue.resume();
    await pause(80);
    expect(w.to().filter((to) => to === 'c2')).toHaveLength(1);
    frozen.scheduled.forEach((work) => work());
    await pause(20);
    expect(w.to().filter((to) => to === 'c2')).toHaveLength(1);
    expect(frozen.queue.jobs()).toEqual([]);
    expect(w.rows()).toEqual([]);
  });

  test('des verrous que le navigateur refuse, ou un appareil qui n’écrit pas : l’onglet joue seul', async () => {
    const played: string[] = [];
    const refused = { request: () => Promise.reject(new Error('SecurityError')) };
    await acrossTabs({ locks: refused })('envoi', async () => void played.push('verrou refusé'));
    const idb = fakeIndexedDb();
    idb.failWrites();
    await acrossTabs({ leases: idbDeviceLeases(idb.factory) })('envoi', async () => void played.push('stockage plein'));
    expect(played).toEqual(['verrou refusé', 'stockage plein']);
  });

  test('un envoi qui échoue rend le verrou', async () => {
    const leases = idbDeviceLeases(fakeIndexedDb().factory);
    const play = acrossTabs({ leases });
    await play('envoi', () => Promise.reject(new Error('échec'))).catch(() => undefined);
    expect(await play('envoi', async () => undefined)).toBe(true);
  });
});

describe('un onglet resté ouvert sur la version antérieure', () => {
  const rewrites = (w: ReturnType<typeof browser>, ...jobs: readonly StoredSendJob[]) => w.idb.put(SEND_QUEUE_DB_NAME, 'jobs', 'all', jobs);

  test('il réécrit sa liste entière : ce qui est parti ne repart pas, ce qu’il ajoute part', async () => {
    const w = browser();
    w.net.online = true;
    rewrites(w, storedJob('j1', 'ada', 'c1'));
    await w.tab().queue.resume();
    rewrites(w, storedJob('j1', 'ada', 'c1'), storedJob('j2', 'ada', 'c2'));
    await w.tab().queue.resume();
    expect(w.to()).toEqual(['c1', 'c2']);
  });

  test('il réécrit sa liste pendant que l’envoi attend : le progrès déjà fait tient', async () => {
    const w = browser();
    w.net.online = true;
    w.net.down.add('c2');
    const both: StoredSendJob = { ...jobOf('ada', 'c1', 'c2'), id: 'j1', createdAt: 1 };
    rewrites(w, both);
    await w.tab().queue.resume();
    rewrites(w, both);
    w.net.down.clear();
    await w.tab().queue.resume();
    expect(w.to()).toEqual(['c1', 'c2']);
  });

  test('le compte parti, sa liste réécrite ne ramène rien de lui', async () => {
    const w = browser();
    rewrites(w, storedJob('j1', 'ada', 'c1'));
    const { queue } = w.tab();
    await queue.resume();
    await queue.forget('ada');
    rewrites(w, storedJob('j1', 'ada', 'c1'), storedJob('j2', 'bob', 'c2'));
    await queue.flush();
    expect(JSON.stringify(w.rows())).not.toContain('"ada"');
    expect(JSON.stringify(w.rows())).toContain('"bob"');
  });

  test('stockage plein : l’ancienne liste se lit telle quelle et part, une seule fois', async () => {
    const w = browser();
    w.net.online = true;
    w.net.down.add('c2');
    rewrites(w, { ...jobOf('ada', 'c1', 'c2'), id: 'j1', createdAt: 1 });
    w.idb.failWrites();
    const { queue } = w.tab();
    await queue.resume();
    w.net.down.clear();
    await queue.flush();
    expect(w.to()).toEqual(['c1', 'c2']);
    expect(w.rows()).toEqual([]);
  });

  test('stockage plein, un envoi de l’ancienne liste part : l’autre reste sur l’appareil', async () => {
    const w = browser();
    w.net.online = true;
    w.net.down.add('c2');
    rewrites(w, storedJob('j1', 'ada', 'c1'), storedJob('j2', 'ada', 'c2'));
    w.idb.failWrites();
    await w.tab().queue.resume();
    expect(JSON.stringify(w.rows())).toContain('"j2"');
    expect(JSON.stringify(w.rows())).not.toContain('"j1"');
  });

  test('stockage plein, le compte part : rien de lui ne reste dans l’ancienne liste', async () => {
    const w = browser();
    rewrites(w, storedJob('j1', 'ada', 'c1'), storedJob('j2', 'bob', 'c2'));
    w.idb.failWrites();
    await w.tab().queue.forget('ada');
    expect(JSON.stringify(w.rows())).not.toContain('"ada"');
  });
});
