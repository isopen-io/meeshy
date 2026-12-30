import { describe, expect, test } from 'bun:test';

import type { ApiResult } from '@/lib/api/http';
import { fakeIndexedDb } from '@/lib/share-incoming/idb-double';

import { SEND_QUEUE_DB_NAME } from './device-records';
import { createSendQueue, idbSendQueueStorage, type SendQueueStorage, type StoredSendJob } from './send-queue';
import { planSend, type SendPayload } from './send-sheet-plan';
import type { SendSheetPorts } from './send-sheet-run';
import type { SendChannel } from './send-tabs-channel';

/** ANNULER UN FICHIER ICI L'ANNULE DANS L'ONGLET QUI L'ENVOIE (#26881), sans attendre qu'il relise la file. */
async function until(fact: string, holds: () => boolean): Promise<void> {
  const deadline = Date.now() + 4_000;
  while (!holds()) {
    if (Date.now() > deadline) throw new Error(`jamais vu : ${fact}`);
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
}

/** Le canal d'un navigateur : ce qu'un onglet dit arrive aux autres, jamais à lui, et copié. */
function browserChannel(): () => SendChannel {
  const tabs: ((event: { readonly data: unknown }) => void)[] = [];
  return () => {
    const own: (typeof tabs)[number][] = [];
    return {
      postMessage: (message) => {
        const data: unknown = structuredClone(message);
        const others = tabs.filter((listener) => !own.includes(listener));
        queueMicrotask(() => others.forEach((listener) => listener({ data })));
      },
      addEventListener: (_type, listener) => {
        own.push(listener);
        tabs.push(listener);
      },
    };
  };
}

type Gate = { readonly signals: readonly AbortSignal[]; readonly open: () => void };

/** Un onglet range l'envoi hors ligne, l'autre l'adopte puis l'envoie ; le témoin tient la montée et le message. */
async function sendingFromTheOther(names: readonly string[]) {
  const idb = fakeIndexedDb();
  const channel = browserChannel();
  const net = { online: false };
  const uploads: Gate[] = [];
  const messages: { readonly attachments: readonly string[]; readonly open: () => void }[] = [];
  let ids = 0;
  const tab = () => {
    const unused = async (): Promise<never> => Promise.reject(new Error('non utilisé'));
    const ports: SendSheetPorts = {
      online: () => net.online,
      openDirect: unused,
      openGroup: unused,
      forward: unused,
      sendMessage: ({ conversationId, body }) =>
        new Promise((resolve) => {
          const id = `m${messages.length}`;
          messages.push({ attachments: [...(body.attachmentIds ?? [])], open: () => resolve({ ok: true, data: { id, conversationId, createdAt: 'x' } }) });
        }),
      uploadFiles: (files, signals = []): Promise<ApiResult<{ readonly attachmentIds: readonly string[] }>> =>
        new Promise((resolve) => {
          const left = () => files.flatMap(({ name }, index) => (signals[index]?.aborted === true ? [] : [name]));
          const open = () => resolve({ ok: true, data: { attachmentIds: left() } });
          signals.forEach((signal) => signal.addEventListener('abort', () => left().length === 0 && open()));
          uploads.push({ signals, open });
        }),
      fetchFile: unused,
      uploadMedia: unused,
      publishMedia: unused,
      publishFromAttachment: unused,
      repost: unused,
      createTextPost: unused,
      newClientMessageId: () => `cid-${(ids += 1)}`,
    };
    const scheduled: (() => void)[] = [];
    const device = idbSendQueueStorage(idb.factory);
    const reading: { during: (() => Promise<void>) | null } = { during: null };
    const storage: SendQueueStorage = {
      ...device,
      load: async () => {
        const rows = await device.load();
        const { during } = reading;
        reading.during = null;
        await during?.();
        return rows;
      },
    };
    const queue = createSendQueue({ activeViewer: () => 'ada', storage, portsFor: async () => ports, schedule: (work) => void scheduled.push(work), channel: channel() });
    return { queue, ports, scheduled, reading };
  };
  const keys = () => [...idb.rowsOf(SEND_QUEUE_DB_NAME, 'jobs').keys()].filter((key) => String(key).startsWith('send'));
  const one = tab();
  const two = tab();
  const payload: SendPayload = { kind: 'files', files: names.map((name) => new File([new Uint8Array(2)], name, { type: 'image/png' })) };
  const planned = planSend({ payload, targets: [{ kind: 'conversation', conversationId: 'c1', label: 'c1' }], caption: '', viewerId: 'ada' });
  if (!planned.ok) throw new Error('plan');
  const here = one.queue.submit({ entries: planned.entries, payload, language: 'fr', viewerId: 'ada', labels: {} }, one.ports);
  await until('l’envoi rangé', () => keys().length === 2);
  await two.queue.flush();
  net.online = true;
  const playing = two.queue.flush();
  await until('la montée', () => uploads.length === 1);
  const upload = uploads[0];
  const there = two.queue.jobs()[0];
  if (upload === undefined || there === undefined) throw new Error('aucun envoi');
  const stateOf = (run: typeof here.run) => run.getState().statuses['conversation:c1']?.state;
  const rowBack = (job: StoredSendJob) => idbSendQueueStorage(idb.factory).add(job);
  const erase = async () => idbSendQueueStorage(idb.factory).remove((await rows()).map(({ id }) => id));
  const rows = () => idbSendQueueStorage(idb.factory).load();
  return { rowBack, rows, erase, one, two, here, there, stateOf, upload, messages, uploads, playing, keys };
}

describe('annuler un fichier pendant que l’autre onglet l’envoie (#26881)', () => {
  test('sa montée s’interrompt aussitôt, celle des autres continue, et le message part sans lui', async () => {
    const w = await sendingFromTheOther(['a.png', 'b.png']);
    expect(w.here.run.withdraw(1)).toBe(true);
    await until('l’annulation', () => w.upload.signals[1]?.aborted === true);
    expect(w.upload.signals[0]?.aborted).toBe(false);
    expect(w.there.run.getState().withdrawn).toEqual([1]);
    w.upload.open();
    await until('le message', () => w.messages.length === 1);
    expect(w.messages[0]?.attachments).toEqual(['a.png']);
    w.messages[0]?.open();
    await w.playing;
    expect(w.keys()).toEqual([]);
    expect(w.uploads).toHaveLength(1);
  });

  test('tous annulés : la montée s’arrête, aucun message ne part, rien ne reste', async () => {
    const w = await sendingFromTheOther(['a.png']);
    w.here.run.withdraw(0);
    await w.playing;
    expect(w.messages).toEqual([]);
    expect(w.stateOf(w.there.run)).toBe('cancelled');
    await until('la file vide', () => w.keys().length === 0);
  });

  test('déjà monté : le geste est défait ici, le message part entier une seule fois, et cet onglet le dit envoyé', async () => {
    const w = await sendingFromTheOther(['a.png']);
    w.upload.open();
    await until('le message', () => w.messages.length === 1);
    expect(w.here.run.withdraw(0)).toBe(true);
    await until('le fichier rendu', () => w.here.run.getState().withdrawn.length === 0);
    expect(w.stateOf(w.here.run)).toBe('queued');
    expect(w.keys()).toHaveLength(2);
    w.messages[0]?.open();
    await w.playing;
    await until('l’envoi dit parti', () => w.stateOf(w.here.run) === 'sent');
    await w.one.queue.flush();
    expect(w.messages.map(({ attachments }) => attachments)).toEqual([['a.png']]);
    expect(w.keys()).toEqual([]);
  });

  test('l’envoi déjà fini là-bas se dit envoyé ici, jamais annulé', async () => {
    const w = await sendingFromTheOther(['a.png', 'b.png']);
    w.upload.open();
    await until('le message', () => w.messages.length === 1);
    w.messages[0]?.open();
    await w.playing;
    w.here.run.withdraw(0);
    await until('l’envoi dit parti', () => w.stateOf(w.here.run) === 'sent');
    expect(w.here.run.getState().withdrawn).toEqual([]);
    await w.one.queue.flush();
    expect(w.messages).toHaveLength(1);
  });
});

describe('oublier un compte efface ses envois, et rien ne les remet (#26881)', () => {
  const settled = () => new Promise((resolve) => setTimeout(resolve, 60));
  /** Le fichier est monté, son message attend l'accusé : l'annulation arrive trop tard. */
  const tooLate = async () => {
    const w = await sendingFromTheOther(['a.png']);
    w.upload.open();
    await until('le message', () => w.messages.length === 1);
    return w;
  };

  for (const { where, tabOf } of [
    { where: 'dans l’onglet qui annule', tabOf: (w: Awaited<ReturnType<typeof tooLate>>) => w.one },
    { where: 'dans l’onglet qui envoie', tabOf: (w: Awaited<ReturnType<typeof tooLate>>) => w.two },
  ]) {
    test(`déconnexion ${where}, entre l’annulation et le « trop tard »`, async () => {
      const w = await tooLate();
      w.here.run.withdraw(0);
      await tabOf(w).queue.forget('ada');
      await settled();
      expect(w.keys()).toEqual([]);
      expect(w.one.queue.jobs()).toEqual([]);
      expect(w.two.queue.jobs()).toEqual([]);
    });

    test(`déconnexion ${where}, pendant la remise en place`, async () => {
      const w = await tooLate();
      const forgotten: Promise<void>[] = [];
      w.two.reading.during = async () => {
        forgotten.push(tabOf(w).queue.forget('ada'));
        await settled();
      };
      w.here.run.withdraw(0);
      await until('la remise en place', () => forgotten.length === 1);
      await Promise.all(forgotten);
      await settled();
      expect(w.keys()).toEqual([]);
      expect(w.one.queue.jobs()).toEqual([]);
    });

    test(`déconnexion ${where}, une fois la ligne remise`, async () => {
      const w = await tooLate();
      w.here.run.withdraw(0);
      await until('le fichier rendu', () => w.here.run.getState().withdrawn.length === 0);
      expect(w.keys()).toHaveLength(2);
      await tabOf(w).queue.forget('ada');
      await settled();
      expect(w.keys()).toEqual([]);
    });
  }

  test('une ligne absente sans que tout ait été annulé ne se remet pas', async () => {
    const w = await sendingFromTheOther(['a.png', 'b.png']);
    w.upload.open();
    await until('le message', () => w.messages.length === 1);
    await w.erase();
    w.here.run.withdraw(0);
    await settled();
    expect(w.keys()).toEqual([]);
  });

  test('l’oubli efface aussi l’envoi que cet onglet avait déjà retiré', async () => {
    const w = await tooLate();
    const [job] = await w.rows();
    if (job === undefined) throw new Error('aucune ligne');
    await w.two.queue.forget('ada');
    await settled();
    await w.rowBack(job);
    await w.one.queue.forget('ada');
    expect(w.keys()).toEqual([]);
  });
});
