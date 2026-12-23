import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  KERNEL_DESTROY_AT,
  kernelAttemptPolicy,
  kernelAttemptsBeforeNextConsequence,
  kernelMinimumTimeToDestroyMs,
  kernelNextFailureDestroys,
  kernelOffersDestroy,
} from '../kernel-attempt-policy';

type Vectors = {
  policy: Array<{ _label: string; failures: number; destroyAt: number; expected: ReturnType<typeof kernelAttemptPolicy> }>;
  before: Array<{ _label: string; failures: number; destroyAt: number; expected: ReturnType<typeof kernelAttemptsBeforeNextConsequence> }>;
  offersDestroy: Array<{ _label: string; failures: number; destroyAt: number; expected: boolean }>;
  minimumTimeToDestroyMs: Array<{ destroyAt: number; expected: number }>;
};

const vectors = JSON.parse(
  readFileSync(resolve(__dirname, '../../fixtures/kernel-attempt-policy.vectors.json'), 'utf8')
) as Vectors;

describe('kernel-attempt-policy.vectors.json — la table rejouée par les trois langages', () => {
  it.each(vectors.policy.map((v) => [v._label, v] as const))('%s', (_label, v) => {
    expect(kernelAttemptPolicy(v.failures, v.destroyAt)).toEqual(v.expected);
  });

  it.each(vectors.before.map((v) => [v._label, v] as const))('avant la prochaine conséquence — %s', (_label, v) => {
    expect(kernelAttemptsBeforeNextConsequence(v.failures, v.destroyAt)).toEqual(v.expected);
  });

  it.each(vectors.offersDestroy.map((v) => [v._label, v] as const))('proposer d’effacer — %s', (_label, v) => {
    expect(kernelOffersDestroy(v.failures, v.destroyAt)).toBe(v.expected);
  });

  it('le temps minimal jusqu’à la destruction : 157 h au 10e, 109 h au 9e', () => {
    for (const v of vectors.minimumTimeToDestroyMs) {
      expect(kernelMinimumTimeToDestroyMs(v.destroyAt)).toBe(v.expected);
    }
  });
});

describe('kernelAttemptPolicy', () => {
  it('détruit au seuil par défaut (lecture L1 : 10e échec)', () => {
    expect(KERNEL_DESTROY_AT).toBe(10);
    expect(kernelAttemptPolicy(KERNEL_DESTROY_AT).destroy).toBe(true);
    expect(kernelAttemptPolicy(KERNEL_DESTROY_AT - 1).destroy).toBe(false);
  });

  it('rejette les entrées absurdes sans conséquence', () => {
    expect(kernelAttemptPolicy(Number.NaN)).toEqual({ lockForMs: 0, email: null, destroy: false });
    expect(kernelAttemptPolicy(-3)).toEqual({ lockForMs: 0, email: null, destroy: false });
  });

  it('la proposition d’effacer commence au premier courriel qui la porte, et ne se retire plus', () => {
    const firstMail = Array.from({ length: KERNEL_DESTROY_AT }, (_, i) => i + 1).find((n) => kernelAttemptPolicy(n).email === 'offer-destroy')!;
    expect(kernelOffersDestroy(firstMail - 1)).toBe(false);
    for (let n = firstMail; n <= KERNEL_DESTROY_AT; n++) expect(kernelOffersDestroy(n)).toBe(true);
    expect(kernelOffersDestroy(Number.NaN)).toBe(false);
  });

  it('annonce le dernier avertissement juste avant la destruction', () => {
    expect(kernelNextFailureDestroys(8)).toBe(false);
    expect(kernelNextFailureDestroys(9)).toBe(true);
    expect(kernelNextFailureDestroys(8, 9)).toBe(true);
  });

  it('un attaquant dispose au plus de destroyAt − 1 essais sans tout détruire', () => {
    let failures = 0;
    while (!kernelAttemptPolicy(failures + 1).destroy) failures++;
    expect(failures).toBe(9);
  });
});
