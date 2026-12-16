/**
 * LE TÉMOIN DES FILMS HÉRITÉS SUR LA TOILE 512 (#23144) — l'index remis aux
 * manifestes des packs (`legacy-films.json`), le magasin de la passerelle et
 * les films d'origine racontent la même chose : chaque film du catalogue et de
 * Mee a son actif, sous son identité et dans sa langue, tiré du film
 * d'aujourd'hui, jugé publiable, et une conversion rejouée redonne ses octets.
 *
 * Il lit hors de `apps/web` (par `repo.ts`) : les films de Mee dans
 * `packages/MeeshySDK/Sources/MeeshyUI/Resources/MeeStickers` et le magasin
 * dans `services/gateway/assets/packs`. Les nommer ici le met dans la voie de
 * parité (`scripts/ci/voie-parite.mjs`), rejouée à chaque poussée : une
 * poussée qui ne toucherait que l'un d'eux ne le saute pas.
 *
 * Le remède est toujours la même commande, depuis `apps/web` :
 * `bun scripts/sticker-rescale/run.ts` (et `--check` pour le rejeu complet).
 */
import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { PUBLICATION_STICKER_FILM_BOUNDS } from '@meeshy/shared/utils/sticker-film-format';

import { judgeOpenedFilm, openPackedFilm } from '../sticker-lottie/film-format';
import { filmDigest } from '../sticker-lottie/film-index';
import { sha256Of } from './convert';
import { readLegacyFilmIndex, type LegacyFilmEntry } from './legacy-index';
import { PACK_STORE, catalogueLegacyFilms, convertFromDisk, currentToolchain, meeLegacyFilms } from './repo';
import { sampleFilms } from './sample';
import type { LegacyFilm } from './sources';

/**
 * Les films hérités, comptés le 2026-12-10 : 29 rayons du catalogue (dont sept langues de « Moqueurs » et de « Calendrier »), et Mee, Meo, Mee & Meo ;
 * puis le socle des packs (#24016) : 49 films des treize packs d'Instants, 84 des vingt et un packs fait main ;
 * puis celui d'« Animés » et du nouveau trait de Mee et de Meo (#24040) : 3 + 4 + 4 films ;
 * puis celui des huit packs du monde réel (#24036) : 8 × 4 films ;
 * puis celui des dix packs moqueurs, écrits, dont chaque dessin vit dans leurs sept langues (#24037) : 10 × 4 × 7 films,
 * et des moqueurs dessinés : 4 films ;
 * puis celui des neuf packs de l'atelier V6 (#24038) : 8 × 4 films, et 4 × 7 pour « Calendrier », écrit ;
 * puis celui des cinq packs de Mee et de Meo, dessinés à leur manière (#24039, #24024) : 5 × 4 films.
 */
const CATALOGUE_FILMS = 6387;
const MEE_FILMS = 264;

const index = readLegacyFilmIndex();
const catalogue = catalogueLegacyFilms();
const mee = meeLegacyFilms();
const films: readonly LegacyFilm[] = [...catalogue, ...mee];
const entries: readonly LegacyFilmEntry[] = index?.films ?? [];
const keyOf = (o: { readonly id: string; readonly lang: string }): string => `${o.id} ${o.lang}`;
const entryOf = new Map(entries.map((entry) => [keyOf(entry), entry]));
const stored = [...new Map(entries.map((entry) => [entry.src, entry])).values()];

/** Chaque actif est lu UNE fois, et chaque témoin relit ce qui en a été retenu. */
const readings = stored.map((entry) => {
  const path = join(PACK_STORE, entry.src);
  const bytes = existsSync(path) ? new Uint8Array(readFileSync(path)) : null;
  const refusals = bytes === null ? [] : judgeOpenedFilm(openPackedFilm(bytes), bytes.length, PUBLICATION_STICKER_FILM_BOUNDS);
  return { entry, bytes, sha256: bytes === null ? null : sha256Of(bytes), refusals: refusals.map((refusal) => `${refusal.reason} ${refusal.path}`) };
});

describe('les films hérités sur la toile 512', () => {
  test('l’index a été écrit (le témoin ne passe pas à vide)', () => {
    expect(index).not.toBeNull();
    expect(entries.length).toBeGreaterThan(0);
  });

  test(`les ${CATALOGUE_FILMS} films du catalogue et les 264 de Mee y sont tous, chacun sous son identité et dans la langue de son dessin`, () => {
    expect({ catalogue: catalogue.length, mee: mee.length }).toEqual({ catalogue: CATALOGUE_FILMS, mee: MEE_FILMS });
    expect(entries.map(keyOf)).toEqual(films.map((film) => keyOf({ id: film.identity, lang: film.lang })).sort());
  });

  test('chaque actif sort du film d’origine d’aujourd’hui (un film changé se reconvertit)', () => {
    const drifted = films.filter((film) => entryOf.get(keyOf({ id: film.identity, lang: film.lang }))?.source !== filmDigest(new Uint8Array(readFileSync(film.path))));
    expect(drifted.map((film) => `${film.identity} [${film.lang}]`)).toEqual([]);
  });

  test('chaque actif est au magasin de la passerelle, au poids et à l’empreinte que l’index déclare', () => {
    const wrong = readings.filter(({ entry, bytes, sha256 }) => bytes === null || bytes.length !== entry.bytes || sha256 !== entry.sha256);
    expect(wrong.map(({ entry }) => entry.src)).toEqual([]);
  });

  test('chaque actif passe le juge de publication : la toile de 512, 96 Ko au plus, le vocabulaire du format', () => {
    expect(readings.filter(({ refusals }) => refusals.length > 0).map(({ entry, refusals }) => `${entry.src} : ${refusals.join(', ')}`)).toEqual([]);
    expect(Math.max(...readings.map(({ entry }) => entry.bytes))).toBeLessThanOrEqual(96 * 1024);
  });

  test('l’index dit avec quel outillage ses octets ont été écrits, celui du dépôt', () => {
    expect(index?.toolchain).toEqual(currentToolchain());
  });

  test('un échantillon de chaque rayon, reconverti, redonne les mêmes octets', () => {
    const replayed = sampleFilms(films, { perShelf: 2 }).map((film) => {
      const conversion = convertFromDisk(film);
      const entry = entryOf.get(keyOf({ id: film.identity, lang: film.lang }));
      const path = entry === undefined ? '' : join(PACK_STORE, entry.src);
      const same = conversion.ok && entry !== undefined && existsSync(path) && Buffer.from(conversion.packed).equals(readFileSync(path));
      return { film, same };
    });
    expect(replayed.length).toBeGreaterThan(60);
    expect(replayed.filter(({ same }) => !same).map(({ film }) => `${film.identity} [${film.lang}]`)).toEqual([]);
  });
});
