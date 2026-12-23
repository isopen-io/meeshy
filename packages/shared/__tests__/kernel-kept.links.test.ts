import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { readKernelKept } from '../types/kernel-kept';

type Vector = { readonly label: string; readonly json: string; readonly partCount: number; readonly expected: string; readonly kind?: string; readonly body?: unknown };

const vectors: { readonly read: readonly Vector[] } = JSON.parse(
  readFileSync(new URL('../fixtures/kernel-kept-links.vectors.json', import.meta.url), 'utf8'),
);

/** Une publication ou une communauté se garde comme un LIEN, jamais comme une copie. */
describe('un signet du Kernel se lit pareil partout (#26059)', () => {
  it.each(vectors.read.map((vector) => [vector.label, vector] as const))('%s', (_label, vector) => {
    const reading = readKernelKept(vector.json, vector.partCount);

    expect(reading.state).toBe(vector.expected);
    if (reading.state !== 'ok') return;
    expect(reading.kind).toBe(vector.kind);
    expect(reading.body).toEqual(vector.body);
  });

  it('les vecteurs couvrent les deux genres et les trois issues', () => {
    expect(new Set(vectors.read.flatMap(({ kind }) => (kind === undefined ? [] : [kind])))).toEqual(new Set(['post', 'community']));
    expect(new Set(vectors.read.map(({ expected }) => expected))).toEqual(new Set(['ok', 'newer', 'unreadable']));
  });
});
