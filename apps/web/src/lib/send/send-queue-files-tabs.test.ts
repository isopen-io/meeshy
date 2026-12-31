import { describe, expect, test } from 'bun:test';

import type { ApiResult } from '@/lib/api/http';
import type { SendMessageBody } from '@/lib/api/messages';
import { fakeIndexedDb } from '@/lib/share-incoming/idb-double';

import { SEND_QUEUE_DB_NAME } from './device-records';
import { createSendQueue, idbSendQueueStorage, type QueuedSend } from './send-queue';
import { planSend, type SendPayload } from './send-sheet-plan';
import type { SendSheetPorts } from './send-sheet-run';

/** LES FICHIERS D'UN ENVOI, D'UN ONGLET À L'AUTRE, SOUS LE BAIL DE L'APPAREIL (#8682, #26814, #26826). */
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const holdsFile = (value: unknown): boolean => value instanceof File || (typeof value === 'object' && value !== null && Object.values(value).some(holdsFile));

function device() {
  const idb = fakeIndexedDb();
  const net = { online: false, uploadIn: 1 };
  const messages: { readonly to: string; readonly body: SendMessageBody }[] = [];
  let ids = 0;
  const tab = () => {
    const unused = async (): Promise<never> => Promise.reject(new Error('non utilisé'));
    const ports: SendSheetPorts = {
      online: () => net.online,
      openDirect: unused,
      openGroup: unused,
      forward: unused,
      sendMessage: async ({ conversationId, body }) => {
        messages.push({ to: conversationId, body });
        return { ok: true, data: { id: `m${messages.length}`, conversationId, createdAt: 'x' } };
      },
      uploadFiles: async (files, signals): Promise<ApiResult<{ readonly attachmentIds: readonly string[] }>> => {
        await pause(net.uploadIn);
        return { ok: true, data: { attachmentIds: files.flatMap(({ name }, index) => (signals?.[index]?.aborted === true ? [] : [name])) } };
      },
      fetchFile: unused,
      uploadMedia: unused,
      publishMedia: unused,
      publishFromAttachment: unused,
      repost: unused,
      createTextPost: unused,
      newClientMessageId: () => `cid-${(ids += 1)}`,
    };
    const queue = createSendQueue({ activeViewer: () => 'ada', storage: idbSendQueueStorage(idb.factory), portsFor: async () => ports, schedule: () => undefined });
    const submit = (names: readonly string[], to: readonly string[] = ['c1']): QueuedSend => {
      const payload: SendPayload = { kind: 'files', files: names.map((name) => new File([new Uint8Array(2)], name, { type: 'image/png' })) };
      const planned = planSend({ payload, targets: to.map((id) => ({ kind: 'conversation', conversationId: id, label: id })), caption: '', viewerId: 'ada' });
      if (!planned.ok) throw new Error('plan');
      return queue.submit({ entries: planned.entries, payload, language: 'fr', viewerId: 'ada', labels: {} }, ports);
    };
    const only = (): QueuedSend => {
      const [queued] = queue.jobs();
      if (queued === undefined) throw new Error('aucun envoi');
      return queued;
    };
    return { queue, submit, only };
  };
  return { net, messages, tab, keys: () => [...idb.rowsOf(SEND_QUEUE_DB_NAME, 'jobs').keys()], written: () => idb.writtenTo(SEND_QUEUE_DB_NAME) };
}

/** Un onglet range un envoi hors ligne ; l'autre l'a déjà adopté. */
async function heldByTwoTabs(names: readonly string[], to?: readonly string[]) {
  const d = device();
  const one = d.tab();
  const two = d.tab();
  const queued = one.submit(names, to);
  await pause(10);
  await two.queue.flush();
  return { ...d, one, two, queued };
}

describe('les fichiers d’un envoi entre deux onglets', () => {
  test('chaque progrès s’écrit sous le bail, les fichiers une seule fois', async () => {
    const d = device();
    d.net.online = true;
    d.tab().submit(['mer.png'], ['c1', 'c2', 'c3']);
    await pause(60);
    expect(d.messages.map(({ to }) => to)).toEqual(['c1', 'c2', 'c3']);
    expect(d.written().filter((row) => typeof row === 'object' && row !== null && 'snapshot' in row).length).toBeGreaterThan(3);
    expect(d.written().filter(holdsFile)).toHaveLength(1);
    expect(d.keys()).toEqual([]);
  });

  test('un fichier annulé ici ne part pas de l’onglet qui reprend l’envoi', async () => {
    const d = await heldByTwoTabs(['a.png', 'b.png']);
    expect(d.queued.run.withdraw(1)).toBe(true);
    await pause(10);
    d.net.online = true;
    await d.two.queue.flush();
    expect(d.messages.map(({ body }) => body.attachmentIds)).toEqual([['a.png']]);
  });

  test('ni d’un onglet ouvert plus tard', async () => {
    const d = device();
    d.tab().submit(['a.png', 'b.png']).run.withdraw(0);
    await pause(10);
    d.net.online = true;
    await d.tab().queue.resume();
    expect(d.messages.map(({ body }) => body.attachmentIds)).toEqual([['b.png']]);
  });

  test('chaque onglet annule le sien : rien ne part, rien ne reste', async () => {
    const d = await heldByTwoTabs(['a.png', 'b.png']);
    d.queued.run.withdraw(0);
    d.two.only().run.withdraw(1);
    await pause(10);
    d.net.online = true;
    await d.two.queue.flush();
    await pause(10);
    expect(d.messages).toEqual([]);
    expect(d.keys()).toEqual([]);
    await d.one.queue.flush();
    expect(d.messages).toEqual([]);
  });

  test('annuler pendant que l’autre onglet envoie n’efface pas ce qu’il a déjà fait partir', async () => {
    const d = await heldByTwoTabs(['a.png', 'b.png'], ['c1', 'c2']);
    d.net.online = true;
    d.net.uploadIn = 40;
    const playing = d.two.queue.flush();
    await pause(15);
    d.queued.run.withdraw(1);
    await playing;
    await d.one.queue.flush();
    expect(d.messages.map(({ to }) => to)).toEqual(['c1', 'c2']);
    expect(d.keys()).toEqual([]);
  });
});
