/** Une réconciliation solde ses émetteurs l'un après l'autre ; un échec n'en prive aucun, et le premier remonte. */
import { describe, it, expect } from '@jest/globals';
import { settleEach } from '../../../../services/battery/batteryAccess';

describe('settleEach', () => {
  it('chaque élément passe, un seul à la fois, et la première erreur remonte à la fin', async () => {
    const seen: string[] = [];
    let running = 0;
    const run = async (id: string): Promise<void> => {
      running += 1;
      expect(running).toBe(1);
      await new Promise((resolve) => setImmediate(resolve));
      running -= 1;
      seen.push(id);
      if (id !== 'a') throw new Error(id);
    };
    await expect(settleEach(['a', 'b', 'c'], run)).rejects.toThrow('b');
    expect(seen).toEqual(['a', 'b', 'c']);
  });

  it('sans échec, rien ne remonte', async () => {
    await expect(settleEach(['a'], async () => undefined)).resolves.toBeUndefined();
    await expect(settleEach([], async () => { throw new Error('jamais appelé'); })).resolves.toBeUndefined();
  });
});
