import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'bun:test';

import { catalogueInstantLineText, catalogueInstantSlots, type CatalogueInstantIndex } from '@meeshy/shared/types/sticker-catalogue-instants';

import { TEXT_CONTAINERS, flowsOf } from './texts';

const catalogue = (file: string): string => readFileSync(fileURLToPath(new URL(`../../public/stickers/catalogue/${file}`, import.meta.url)), 'utf8');
const index = JSON.parse(catalogue('instants-lignes.json')) as CatalogueInstantIndex;
const ids = new Set((JSON.parse(catalogue('core.json')) as { stickers: { id: string }[] }).stickers.map((s) => s.id));

describe('« Ton texte » s’écrit dans les contenants de la planche (#23609)', () => {
  test('chaque contenant désigne un dessin du catalogue, devenu un Instant au seul emplacement « texte »', () => {
    const wrong = Object.entries(TEXT_CONTAINERS).filter(([, id]) => {
      const instant = index.items[id];
      return !ids.has(id) || instant === undefined || catalogueInstantSlots(instant).map((slot) => slot.datum).join() !== 'texte' || !instant.lines.every((line) => line.flow !== undefined);
    });
    expect(wrong.map(([container]) => container)).toEqual([]);
  });

  test('le texte du dessin, réécrit par la règle, se coupe comme le dessin le coupe', () => {
    const rewritten = Object.entries(TEXT_CONTAINERS).map(([container, id]) => {
      const instant = index.items[id]!;
      const [slot] = catalogueInstantSlots(instant);
      return [container, instant.lines.map((line) => catalogueInstantLineText(line, { 'ligne.1': slot!.text }))];
    });
    const drawn = Object.entries(TEXT_CONTAINERS).map(([container, id]) => [container, index.items[id]!.lines.map((line) => line.text)]);
    expect(rewritten).toEqual(drawn);
  });

  test('chaque ligne porte les largeurs de toutes, dans l’ordre du dessin', () => {
    expect(flowsOf([{ key: '0', width: 226.634 }, { key: '3', width: 184.5 }])).toEqual([
      { key: '0', flow: { index: 0, widths: [226.63, 184.5] } },
      { key: '3', flow: { index: 1, widths: [226.63, 184.5] } },
    ]);
  });
});
