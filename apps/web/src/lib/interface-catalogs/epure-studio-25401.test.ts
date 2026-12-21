import { readdirSync, readFileSync } from 'node:fs';

import { describe, expect, test } from 'bun:test';

const CATALOG_DIR = new URL('./', import.meta.url).pathname;
const sources = readdirSync(CATALOG_DIR)
  .filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts'))
  .map((name) => ({ name, source: readFileSync(CATALOG_DIR + name, 'utf8') }));

const valuesOf = (key: string): readonly { readonly name: string; readonly value: string }[] =>
  sources.flatMap(({ name, source }) => {
    const found = new RegExp(`'${key.replace(/\./g, '\\.')}':\\s*'((?:[^'\\\\]|\\\\.)*)'`).exec(source);
    return found === null ? [] : [{ name, value: found[1] ?? '' }];
  });

const DRAWING = /dessin|drawing|dibujo|desenho|disegno|zeichnung|رسم/i;

describe('le studio ne promet que ce qu’il sait faire (#25401)', () => {
  test('l’invitation de la scène vide, écrite dans les sept langues, ne promet aucun dessin', () => {
    const invites = valuesOf('story.studio.scene.empty.invite');
    expect(invites).toHaveLength(7);
    for (const { name, value } of invites) {
      expect(value.length).toBeGreaterThan(10);
      expect(`${name} : ${value}`).not.toMatch(DRAWING);
    }
  });

  test('la phrase des vingt heures n’a plus de lecteur au socle : elle a quitté les sept langues', () => {
    expect(valuesOf('story.studio.hint.duration')).toHaveLength(0);
  });

  test('« Réessayer » n’a plus de lecteur : la reprise d’une publication non envoyée est Publier', () => {
    expect(valuesOf('story.studio.unsent.retry')).toHaveLength(0);
  });

  for (const key of ['story.studio.camera.hint.holding', 'story.studio.camera.hint.locked']) {
    test(`« ${key} » n’a plus de lecteur : en filmant, le viseur ne garde que son chrono`, () => {
      expect(valuesOf(key)).toHaveLength(0);
    });
  }
});
