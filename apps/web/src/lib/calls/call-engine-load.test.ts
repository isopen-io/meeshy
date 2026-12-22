import { describe, expect, test } from 'bun:test';

import { createEngineLoader, gestureRunner } from './call-engine-load';

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe('le chargeur du moteur', () => {
  test('un import rejeté puis réussi : le second geste obtient le moteur', async () => {
    let attempts = 0;
    const load = createEngineLoader(() => (++attempts === 1 ? Promise.reject(new Error('chunk')) : Promise.resolve('moteur')));
    const failure = await load().then(() => null, (error: unknown) => error);
    expect(failure).toBeInstanceOf(Error);
    expect(await load()).toBe('moteur');
    expect(attempts).toBe(2);
  });

  test('un chargement réussi est gardé : un seul import', async () => {
    let attempts = 0;
    const load = createEngineLoader(() => Promise.resolve(++attempts));
    await Promise.all([load(), load()]);
    await load();
    expect(attempts).toBe(1);
  });
});

describe('un geste dont le moteur ne vient pas', () => {
  test('le dit, avec de quoi rejouer le geste, et le rejeu compose', async () => {
    let attempts = 0;
    const calls: string[] = [];
    let retry: (() => void) | null = null;
    const run = gestureRunner({
      load: createEngineLoader(() => (++attempts === 1 ? Promise.reject(new Error('chunk')) : Promise.resolve({ start: () => calls.push('start') }))),
      prime: () => calls.push('prime'),
      fail: (next) => {
        retry = next;
      },
      recovered: () => undefined,
    });
    run((engine) => engine.start());
    await settle();
    expect(calls).toEqual(['prime']);
    expect(retry).not.toBeNull();
    (retry as unknown as () => void)();
    await settle();
    expect(calls).toEqual(['prime', 'prime', 'start']);
  });

  test('un moteur chargé : aucun échec dit', async () => {
    let said = 0;
    const run = gestureRunner({ load: () => Promise.resolve(1), prime: () => undefined, fail: () => void (said += 1), recovered: () => undefined });
    run(() => undefined);
    await settle();
    expect(said).toBe(0);
  });

  test('un geste qui compose après un échec retire l’échec dit, avant de composer', async () => {
    let attempts = 0;
    const said: string[] = [];
    const run = gestureRunner({
      load: createEngineLoader(() => (++attempts === 1 ? Promise.reject(new Error('chunk')) : Promise.resolve('moteur'))),
      prime: () => undefined,
      fail: () => said.push('échec'),
      recovered: () => said.push('retiré'),
    });
    run(() => said.push('compose'));
    await settle();
    run(() => said.push('compose'));
    await settle();
    expect(said).toEqual(['échec', 'retiré', 'compose']);
  });
});
