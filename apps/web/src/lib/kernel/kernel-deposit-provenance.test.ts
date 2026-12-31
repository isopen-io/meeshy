import { expect, test } from 'bun:test';

import { createKernelProvenance } from './kernel-deposit-provenance';

test('un contenu sans empreinte n’est jamais celui que la ligne tient, même quand la sienne est inconnue (#26489)', () => {
  const provenance = createKernelProvenance();
  expect(provenance.holds(null)).toBe(false);
  provenance.validates({ itemId: 'i' });
  expect([provenance.holds(null), provenance.holds('a')]).toEqual([false, false]);
  provenance.validates({ itemId: 'i', sealed: 'a' });
  expect([provenance.holds(null), provenance.holds('a'), provenance.holds('b')]).toEqual([false, true, false]);
});
