import { describe, expect, test } from 'bun:test';

import { CODE, kernelBench, until, type KernelBench } from '@/test-support/kernel-bench';
import { frozenMessage, MESSAGE_TEXT, PIECE_TEXT } from '@/test-support/kernel-kept-parcel';

import { blobOfPiece, messageOf } from './kernel-kept-message';

const ITEMS = '/api/v1/me/kernel/items';
const opened = async (options: Parameters<typeof kernelBench>[0] = {}) => {
  const bench = await kernelBench(options);
  expect(await bench.vault.create(CODE, 'alphanumeric')).toBe('created');
  return bench;
};

/** La première demande de ce pas échoue, faite ou non par la passerelle ; rend combien de fois il a été tenté. */
function lostOnce(gateway: KernelBench['gateway'], step: string, done?: 'faite'): () => number {
  const tries = { count: 0 };
  gateway.answer(ITEMS, () => {
    const request = gateway.seen.at(-1)!;
    const response = gateway.respond(request);
    if (request.method === 'POST') {
      gateway.answer(`${ITEMS}/${[...gateway.items.keys()].at(-1)!}/${step}`, () => {
        tries.count += 1;
        if (done !== undefined) gateway.respond(gateway.seen.at(-1)!);
        return gateway.refuse(500, 'INTERNAL_ERROR');
      });
    }
    return response;
  });
  return () => tries.count;
}

describe('un message entier se garde avec le code (#26055)', () => {
  test('il se relit entier, ses pièces à leur place ; rien n’en part en clair', async () => {
    const { vault, gateway } = await opened();
    const { incoming } = frozenMessage();
    expect(await vault.library.add(incoming)).toEqual({ kept: true });
    const [entry] = vault.store.getState().library.entries.KEPT ?? [];
    const message = messageOf(entry!);
    expect([message?.text?.content, message?.author.displayName]).toEqual([MESSAGE_TEXT, 'Awa']);
    const read = await vault.library.content(entry!);
    expect('blob' in read && (await blobOfPiece(read.blob, message!.pieces[0]!).text())).toBe(PIECE_TEXT);

    const sent = gateway.seen.map(({ path, json, bytes }) => JSON.stringify({ path, json }) + new TextDecoder('latin1').decode(bytes ?? new Uint8Array())).join('');
    expect(['marché', 'octets-de-la-photo', 'c-awa', 'photo.jpg'].filter((secret) => sent.includes(secret))).toEqual([]);
  });

  test('un envoi coupé reprend le même élément : la passerelle n’en a jamais deux', async () => {
    const { vault, gateway } = await opened();
    const { incoming } = frozenMessage();
    const parts = lostOnce(gateway, 'parts/0');
    expect(await vault.library.add(incoming)).toEqual({ kept: false, problem: 'generic' });
    expect([parts(), incoming.provenance.isUnconfirmed()]).toEqual([1, false]);
    gateway.restore();
    expect(await vault.library.add(incoming)).toEqual({ kept: true });
    expect([...gateway.items.values()].map(({ json, state }) => [json.clientItemId, state])).toEqual([[incoming.clientItemId, 'COMMITTED']]);
  });

  test('sa réponse perdue, il est peut-être gardé ; le nouvel essai le reconnaît', async () => {
    const { vault, gateway } = await opened();
    const { incoming } = frozenMessage();
    const commits = lostOnce(gateway, 'commit', 'faite');
    const first = await vault.library.add(incoming);
    expect([first.kept, incoming.provenance.isUnconfirmed()]).toEqual([false, true]);
    gateway.restore();
    expect(await vault.library.add(incoming)).toEqual({ kept: true });
    expect([commits(), [...gateway.items.values()].map(({ state }) => state), incoming.provenance.isUnconfirmed()]).toEqual([1, ['COMMITTED'], false]);
  });
});

describe('le portillon se relit au dernier moment (#26055)', () => {
  test('supprimé avant l’envoi : rien ne part', async () => {
    const { vault, gateway } = await opened();
    const { incoming, refuse } = frozenMessage();
    refuse('gone');
    expect(await vault.library.add(incoming)).toEqual({ kept: false, problem: 'kept:gone' });
    expect(gateway.items.size).toBe(0);
  });

  test('supprimé pendant l’envoi : jamais validé, et retiré de la passerelle', async () => {
    const { vault, gateway } = await opened();
    const { incoming, refuse } = frozenMessage();
    const adding = vault.library.add(incoming, () => refuse('gone'));
    expect(await adding).toEqual({ kept: false, problem: 'kept:gone' });
    expect(gateway.paths().filter((path) => path.endsWith('/commit'))).toEqual([]);
    expect(gateway.items.size).toBe(0);
  });

  test('gardé par un essai dont la réponse s’est perdue, puis supprimé : il se retire', async () => {
    const { vault, another, gateway } = await opened();
    const { incoming, refuse } = frozenMessage();
    const twin = { ...incoming, release: () => undefined };
    expect(await vault.library.add(twin)).toEqual({ kept: true });
    refuse('gone');
    expect(await vault.library.add(twin)).toEqual({ kept: false, problem: 'kept:gone' });
    expect(gateway.items.size).toBe(0);
    const second = another();
    await second.unlock(CODE);
    expect(second.store.getState().library.entries.KEPT ?? []).toEqual([]);
  });

  test('gardé, et la passerelle refuse le retrait : on le dit, et un nouvel essai reste possible', async () => {
    const { vault, gateway } = await opened();
    const { incoming, refuse } = frozenMessage();
    const twin = { ...incoming, release: () => undefined };
    await vault.library.add(twin);
    refuse('gone');
    const id = [...gateway.items.keys()].at(-1)!;
    gateway.answer(`${ITEMS}/${id}`, () => gateway.refuse(500, 'INTERNAL_ERROR'));
    expect(await vault.library.add(twin)).toEqual({ kept: false, problem: 'generic' });
    gateway.restore();
    expect(await vault.library.add(twin)).toEqual({ kept: false, problem: 'kept:gone' });
    expect(gateway.items.size).toBe(0);
  });

  test('quitter le Kernel pendant l’envoi : jamais validé, donc jamais lisible', async () => {
    const { vault, gateway } = await opened();
    const { incoming } = frozenMessage();
    expect(await vault.library.add(incoming, () => vault.hidden())).toEqual({ kept: false, problem: 'locked' });
    await until('la session révoquée', () => gateway.sessions.size === 0);
    expect([...gateway.items.values()].map(({ state }) => state)).toEqual(['PENDING']);
  });
});
