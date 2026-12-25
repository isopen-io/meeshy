import { describe, expect, test } from 'bun:test';

import { secretFile } from '@/test-support/kernel-bench';

import type { KernelIncoming } from './kernel-incoming';
import type { KernelKeepItem } from './kernel-keep-run';
import { createKernelLeftover } from './kernel-leftover';

const SEAL = { folder: 'IMAGE', epoch: 1, keyId: 'k', value: 'sceau' } as unknown as Parameters<KernelIncoming['provenance']['startsWithDeposit']>[0];
const plain = (id: string): KernelKeepItem => ({ id, name: 'plage.jpg', category: 'IMAGE', read: async () => secretFile() });
const holding = (id: string, incoming: KernelIncoming): KernelKeepItem => ({ ...plain(id), held: { incoming, item: plain(id) } });
const begun = (): KernelIncoming => {
  const incoming = secretFile();
  incoming.provenance.startsWithDeposit(SEAL);
  return incoming;
};

describe('ce qu’un lot arrêté laisse à reprendre (#25160)', () => {
  test('l’élément dont l’envoi sans code a commencé reste tenu ; les autres se reliront', () => {
    const leftover = createKernelLeftover();
    const [sent, unsent, typed, released] = [begun(), secretFile(), secretFile(), begun()];
    typed.provenance.startsWithCode();
    released.release();
    leftover.put([holding('a', sent), holding('b', unsent), holding('c', typed), holding('d', released), plain('e')]);
    expect(leftover.store.getState().map(({ id, held }) => [id, held?.incoming === sent])).toEqual([['a', true], ['b', false], ['c', false], ['d', false], ['e', false]]);
    expect([leftover.holds(sent), leftover.holds(unsent)]).toEqual([true, false]);
    leftover.put([holding('a', sent)]);
    expect(sent.itemKey()).not.toBeNull();
  });

  const gone: readonly (readonly [string, (leftover: ReturnType<typeof createKernelLeftover>) => void])[] = [
    ['gardé', (leftover) => leftover.settle('a')],
    ['écarté', (leftover) => leftover.clear()],
    ['remplacé', (leftover) => leftover.put([plain('a')])],
  ];
  for (const [name, act] of gone) {
    test(`${name}, sa clé s’efface`, () => {
      const leftover = createKernelLeftover();
      const incoming = begun();
      leftover.put([holding('a', incoming)]);
      act(leftover);
      expect([incoming.itemKey(), leftover.holds(incoming)]).toEqual([null, false]);
    });
  }
});
