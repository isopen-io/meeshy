import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { INDEX, REPO, TOLERANCE, filmDigest, outside, repoFilms } from '../../../tools/stickers-generateurs/cadre/index.mjs';

/**
 * UN STICKER ANIMÉ NE SORT JAMAIS DE SA SCÈNE (#24022, demande du porteur du 2026-12-15). Chaque film animé du
 * dépôt — catalogue, films sans donnée des Instants, Mee, Meo et Mee & Meo — a sa boîte mesurée sur TOUTE son
 * animation dans `tools/stickers-generateurs/cadre/cadre.json`, par `mesure.mjs --index`, et elle tient dans la
 * toile à un pixel de mesure près. Un film neuf ou retourné sans nouvelle mesure rougit : la mesure se rejoue, elle
 * ne se recopie pas.
 */
type Entry = { readonly sha: string; readonly box: readonly [number, number, number, number] | null };
const index = (): Readonly<Record<string, Entry>> => (JSON.parse(readFileSync(INDEX, 'utf8')) as { films: Record<string, Entry> }).films;

describe('le cadre des stickers animés', () => {
  test('la règle : une boîte sort du cadre au-delà d’un pixel de la toile de mesure', () => {
    expect(TOLERANCE).toBe(0.008);
    expect(outside([0, 0, 1, 1])).toBe(false);
    expect(outside([-0.008, 0.2, 1.008, 0.9])).toBe(false);
    expect(outside([-0.016, 0.2, 0.9, 0.9])).toBe(true);
    expect(outside([0.1, 0.1, 0.9, 1.05])).toBe(true);
    expect(outside(null)).toBe(false);
  });

  test('chaque film animé du dépôt est mesuré, sur ses octets d’aujourd’hui', () => {
    expect(existsSync(INDEX)).toBe(true);
    const known = index();
    const films = repoFilms();
    expect(films.length).toBeGreaterThan(6000);
    const unmeasured = films.filter((film) => known[film]?.sha !== filmDigest(readFileSync(join(REPO, film))));
    expect(unmeasured).toEqual([]);
    expect(Object.keys(known).filter((film) => !films.includes(film))).toEqual([]);
  });

  test('aucun film ne dessine hors de sa toile, sur toute son animation', () => {
    const over = Object.entries(index()).filter(([, entry]) => outside(entry.box)).map(([film, entry]) => `${film} ${JSON.stringify(entry.box)}`);
    expect(over).toEqual([]);
  });
});
