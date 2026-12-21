import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import type { StickerTextZone } from '../types/sticker-pack';
import { readStickerZoneSplit, stickerZonePieceTexts, stickerZoneWritten } from '../types/sticker-zone-pieces';
import type { StickerZonePieceBox, StickerZoneSplit } from '../types/sticker-zone-split';

type Labeled<T> = T & { readonly _label: string };
type Writing = { readonly box: StickerZonePieceBox; readonly maxFontSize: number; readonly maxLines: number; readonly text: string };
type Vectors = {
  readonly zone: StickerTextZone;
  readonly read: readonly Labeled<{ readonly split: unknown; readonly expected: StickerZoneSplit | null }>[];
  readonly texts: readonly Labeled<{ readonly split: StickerZoneSplit; readonly value: string; readonly expected: readonly string[] | null }>[];
  readonly written: readonly Labeled<{ readonly zone: StickerTextZone; readonly value: string; readonly expected: readonly Writing[] }>[];
};

const vectors = JSON.parse(readFileSync(new URL('../fixtures/sticker-zone-split/sticker-zone-split.vectors.json', import.meta.url), 'utf8')) as Vectors;

describe('les morceaux d’une zone rejouent les vecteurs communs (#23531)', () => {
  it.each(vectors.read.map((vector) => [vector._label, vector] as const))('lecture : %s', (_label, vector) => {
    expect(readStickerZoneSplit(vector.split, vectors.zone) ?? null).toEqual(vector.expected);
  });

  it.each(vectors.texts.map((vector) => [vector._label, vector] as const))('parts : %s', (_label, vector) => {
    expect(stickerZonePieceTexts(vector.split, vector.value)).toEqual(vector.expected);
  });

  it.each(vectors.written.map((vector) => [vector._label, vector] as const))('écriture : %s', (_label, vector) => {
    const written = stickerZoneWritten(vector.zone, vector.value).map(({ zone, text }) => ({ box: zone.box, maxFontSize: zone.maxFontSize, maxLines: zone.maxLines, text }));
    expect(written).toEqual(vector.expected);
  });

  it('une écriture en morceaux ne porte plus la répartition, et garde le style de la zone', () => {
    const vector = vectors.written.find((candidate) => candidate.zone.split !== undefined && candidate.expected.length > 1);
    if (vector === undefined) throw new Error('aucun vecteur en morceaux');
    const written = stickerZoneWritten(vector.zone, vector.value);
    written.forEach(({ zone }) => {
      expect(zone.split).toBeUndefined();
      expect(zone).toMatchObject({ slot: vector.zone.slot, color: vector.zone.color, weight: vector.zone.weight, rotation: vector.zone.rotation, minFontSize: vector.zone.minFontSize });
    });
  });

  it('chaque famille de lecture a ses vecteurs', () => {
    expect(vectors.read.length).toBeGreaterThan(20);
    expect(new Set(vectors.texts.map((vector) => vector.split.by))).toEqual(new Set(['mots', 'parts', 'heure']));
    expect(vectors.written.some((vector) => vector.zone.split === undefined)).toBe(true);
  });
});
