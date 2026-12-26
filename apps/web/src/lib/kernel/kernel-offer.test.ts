import { describe, expect, test } from 'bun:test';

import * as messageKeep from '@/lib/view/message-keep';

import { createKernelOffer } from './kernel-offer';

function offer(answers: readonly { readonly ok: boolean; readonly status?: number; readonly keepsLinks?: boolean }[], canLoad: () => boolean = () => true) {
  let asked = 0;
  let loaded = 0;
  let who: string | null = 'u:1';
  let clock = 0;
  const kernel = createKernelOffer({
    account: () => who,
    canHold: () => true,
    ask: async () => answers[Math.min(asked++, answers.length - 1)] ?? { ok: false },
    loadMessages: async () => {
      loaded += 1;
      if (!canLoad()) throw new TypeError('hors ligne');
      return messageKeep;
    },
    now: () => clock,
  });
  return { kernel, asked: () => asked, loaded: () => loaded, become: (next: string | null) => { who = next; }, later: (ms: number) => { clock += ms; } };
}

describe('« Ajouter au Kernel » ne s’offre que devant une passerelle CONNUE pour le servir (#22601, #22603)', () => {
  test('inconnu : absent ; servi : offert, et la question ne se repose pas', async () => {
    const { kernel, asked } = offer([{ ok: true, status: 200 }]);
    expect(kernel.isOffered()).toBe(false);
    await kernel.prepare();
    expect(kernel.isOffered()).toBe(true);
    await kernel.prepare();
    expect(asked()).toBe(1);
  });

  test('sans route : absent, et retenu six heures ; un déploiement finit par se voir', async () => {
    const { kernel, asked, later } = offer([{ ok: false, status: 404 }, { ok: true, status: 200 }]);
    await kernel.prepare();
    await kernel.prepare();
    expect([kernel.isOffered(), asked()]).toEqual([false, 1]);
    later(6 * 60 * 60 * 1000);
    await kernel.prepare();
    expect([kernel.isOffered(), asked()]).toEqual([true, 2]);
  });

  test('une panne n’apprend rien : elle se redemande', async () => {
    const { kernel, asked } = offer([{ ok: false }, { ok: true, status: 200 }]);
    await kernel.prepare();
    expect(kernel.isOffered()).toBe(false);
    await kernel.prepare();
    expect([kernel.isOffered(), asked()]).toEqual([true, 2]);
  });

  test('un invité n’a pas de Kernel, même devant une passerelle qui le sert à un compte', async () => {
    const { kernel, asked, become } = offer([{ ok: true, status: 200 }]);
    await kernel.prepare();
    become(null);
    expect(kernel.isOffered()).toBe(false);
    await kernel.prepare();
    expect(asked()).toBe(1);
  });

  test('le lien d’une publication ne s’offre que si la passerelle sait le garder (#26059)', async () => {
    const older = offer([{ ok: true, status: 200 }]);
    await older.kernel.prepare();
    expect([older.kernel.isOffered(), older.kernel.keepsLinks(), older.kernel.keepsPieceOnly()]).toEqual([true, false, true]);
    const { kernel, become } = offer([{ ok: true, status: 200, keepsLinks: true }]);
    expect(kernel.keepsLinks()).toBe(false);
    await kernel.prepare();
    expect([kernel.keepsLinks(), kernel.keepsPieceOnly()]).toEqual([true, false]);
    become(null);
    expect([kernel.keepsLinks(), kernel.keepsPieceOnly()]).toEqual([false, false]);
  });

  test('un message entier (#26055) : ses règles ne se chargent que devant une passerelle qui sait le garder, une fois', async () => {
    const older = offer([{ ok: true, status: 200 }]);
    await older.kernel.prepareMessages();
    expect([older.kernel.isOffered(), older.kernel.messages(), older.loaded()]).toEqual([true, null, 0]);
    const { kernel, loaded, become } = offer([{ ok: true, status: 200, keepsLinks: true }]);
    expect(kernel.messages()).toBeNull();
    await kernel.prepareMessages();
    await kernel.prepareMessages();
    expect([kernel.messages() === messageKeep, loaded()]).toEqual([true, 1]);
    become(null);
    expect(kernel.messages()).toBeNull();
  });

  test('ses règles ne se chargent pas : la seule pièce se garde encore, et le prochain fil les redemande', async () => {
    let online = false;
    const { kernel } = offer([{ ok: true, status: 200, keepsLinks: true }], () => online);
    await kernel.prepareMessages();
    expect([kernel.messages(), kernel.keepsPieceOnly()]).toEqual([null, true]);
    online = true;
    await kernel.prepareMessages();
    expect([kernel.messages() === messageKeep, kernel.keepsPieceOnly()]).toEqual([true, false]);
  });
});
