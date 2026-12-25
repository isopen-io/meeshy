import { describe, expect, test } from 'bun:test';

import { createKernelOffer } from './kernel-offer';

function offer(answers: readonly { readonly ok: boolean; readonly status?: number }[]) {
  let asked = 0;
  let who: string | null = 'u:1';
  let clock = 0;
  const kernel = createKernelOffer({
    account: () => who,
    canHold: () => true,
    ask: async () => answers[Math.min(asked++, answers.length - 1)] ?? { ok: false },
    now: () => clock,
  });
  return { kernel, asked: () => asked, become: (next: string | null) => { who = next; }, later: (ms: number) => { clock += ms; } };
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
});
