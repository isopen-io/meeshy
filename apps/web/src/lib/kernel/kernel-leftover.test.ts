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
  test('l’élément dont l’envoi a commencé, avec ou sans code, reste tenu ; les autres se reliront', () => {
    const leftover = createKernelLeftover();
    const [sent, unsent, typed, released] = [begun(), secretFile(), secretFile(), begun()];
    typed.provenance.startsWithCode();
    released.release();
    leftover.put([holding('a', sent), holding('b', unsent), holding('c', typed), holding('d', released), plain('e')]);
    expect(leftover.store.getState().map(({ id, held }) => [id, held?.incoming])).toEqual([['a', sent], ['b', undefined], ['c', typed], ['d', undefined], ['e', undefined]]);
    expect([leftover.holds(sent), leftover.holds(unsent)]).toEqual([true, false]);
    leftover.put([holding('a', sent)]);
    expect(sent.itemKey()).not.toBeNull();
  });

  test('un média en route ne se prend pas deux fois ; rendu, il se reprend, et l’élément tenu passe avant un neuf', () => {
    const leftover = createKernelLeftover();
    const sent = begun();
    leftover.put([holding('a', sent)]);
    const first = leftover.claim([plain('a'), plain('b')]);
    expect(first.items.map(({ id, held }) => [id, held?.incoming])).toEqual([['a', sent], ['b', undefined]]);
    expect(leftover.claim([plain('a'), plain('b'), plain('c')]).items.map(({ id }) => id)).toEqual(['c']);
    first.end(['b']);
    expect(leftover.claim([plain('a'), plain('b')]).items.map(({ id }) => id)).toEqual(['b']);
  });

  test('écarter n’arrête que ce que le reliquat tient ; changer de compte arrête tout', () => {
    const leftover = createKernelLeftover();
    leftover.put([plain('a')]);
    const [resumed, other] = [leftover.claim([plain('a')]), leftover.claim([plain('b')])];
    leftover.clear();
    expect([resumed.signal('a').aborted, other.signal('b').aborted]).toEqual([true, false]);
    const again = leftover.claim([plain('a')]);
    resumed.end();
    expect(leftover.claim([plain('a')]).items).toEqual([]);
    leftover.forget();
    expect([again.signal('a').aborted, other.signal('b').aborted, leftover.underWay.getState().size]).toEqual([true, true, 0]);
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
