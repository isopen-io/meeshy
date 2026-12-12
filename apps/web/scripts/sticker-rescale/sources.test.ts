import { describe, expect, test } from 'bun:test';

import { catalogueFilms, meeFilms, type LegacyFilm } from './sources';

const CATALOGUE = '/depot/catalogue';
const MEE = '/depot/MeeStickers';

const identities = (films: readonly LegacyFilm[]): readonly string[] => films.map((film) => `${film.identity} ${film.lang}`);

describe('les films hérités du catalogue, lus dans son index', () => {
  const shelves = {
    animes: { 'duo-arc': ['c8bf044b', 21, '40bf70de5fa1ed1e'], bisou: ['b867e003', 0, '065499df637afbf2'] },
    moqueurs: { abandonne: ['82be759d', 0, '902a0181671f58d5'] },
    'moqueurs/ar': { abandonne: ['53bd6903', 0, 'a80c22fbbd85e988'] },
  } as const;

  test('chaque film garde l’identité que les messages portent aujourd’hui, `cat.<dossier>.<nom>`, et la langue de son dessin', () => {
    expect(identities(catalogueFilms({ root: CATALOGUE, shelves }))).toEqual([
      'cat.animes.bisou *',
      'cat.animes.duo-arc *',
      'cat.moqueurs.abandonne ar',
      'cat.moqueurs.abandonne fr',
    ]);
  });

  test('un pack écrit a sa langue d’écriture à la racine, et chaque autre langue dans son dossier ; un pack dessiné sans texte sert tout lecteur', () => {
    const [bisou, , ar, fr] = catalogueFilms({ root: CATALOGUE, shelves });
    expect(bisou).toEqual({ identity: 'cat.animes.bisou', lang: '*', path: `${CATALOGUE}/films/animes/bisou.lottie`, loopFrom: 0, digest: '065499df637afbf2' });
    expect(ar).toEqual({ identity: 'cat.moqueurs.abandonne', lang: 'ar', path: `${CATALOGUE}/films/moqueurs/ar/abandonne.lottie`, loopFrom: 0, digest: 'a80c22fbbd85e988' });
    expect(fr).toMatchObject({ lang: 'fr', path: `${CATALOGUE}/films/moqueurs/abandonne.lottie` });
  });

  test('l’image où la boucle d’une fusion commence vient de l’index', () => {
    const [, arc] = catalogueFilms({ root: CATALOGUE, shelves });
    expect(arc).toMatchObject({ identity: 'cat.animes.duo-arc', loopFrom: 21, digest: '40bf70de5fa1ed1e' });
  });

  test('une langue qu’un pack ne dessine pas, ou un pack sans langue qui en déclare une, n’est jamais rangée en silence', () => {
    expect(() => catalogueFilms({ root: CATALOGUE, shelves: { 'moqueurs/xx': { a: ['00000000', 0, '0000000000000000'] } } })).toThrow('moqueurs/xx');
    expect(() => catalogueFilms({ root: CATALOGUE, shelves: { 'moqueurs/fr': { a: ['00000000', 0, '0000000000000000'] } } })).toThrow('moqueurs/fr');
    expect(() => catalogueFilms({ root: CATALOGUE, shelves: { 'animes/en': { a: ['00000000', 0, '0000000000000000'] } } })).toThrow('animes/en');
  });

  test('un Instant qui écrit reçoit, dans chacune de ses variantes, les pièces que ses zones écrivent (#22816) ; les autres n’en ont aucune', () => {
    const films = catalogueFilms({ root: CATALOGUE, shelves, erase: { 'moqueurs.abandonne': ['t:0', 't:2'] } });
    expect(films.map((film) => film.erase ?? null)).toEqual([null, null, ['t:0', 't:2'], ['t:0', 't:2']]);
  });

  test('une liste de pièces qui ne nomme aucun film du catalogue est une erreur, jamais un Instant oublié', () => {
    expect(() => catalogueFilms({ root: CATALOGUE, shelves, erase: { 'instants.fantome': ['t:0'] } })).toThrow('instants.fantome');
  });

  test('un nom ou un dossier hors de la forme d’une identité est refusé', () => {
    expect(() => catalogueFilms({ root: CATALOGUE, shelves: { animes: { 'Bisou.Rouge': ['00000000', 0, '0000000000000000'] } } })).toThrow('Bisou.Rouge');
    expect(() => catalogueFilms({ root: CATALOGUE, shelves: { 'animes/en/x': { a: ['00000000', 0, '0000000000000000'] } } })).toThrow('animes/en/x');
  });
});

describe('les films de Mee, lus dans le dossier du SDK', () => {
  test('un film `mee.<id>.lottie` garde son identité `mee.<id>`, sert tout lecteur et boucle en entier', () => {
    expect(meeFilms({ root: MEE, files: ['mee.duo-coucou.lottie', 'mee.bravo.lottie', 'README.md'] })).toEqual([
      { identity: 'mee.bravo', lang: '*', path: `${MEE}/mee.bravo.lottie`, loopFrom: 0, digest: null },
      { identity: 'mee.duo-coucou', lang: '*', path: `${MEE}/mee.duo-coucou.lottie`, loopFrom: 0, digest: null },
    ]);
  });

  test('un `.lottie` qui n’a pas la forme d’un film Mee n’est jamais écarté en silence', () => {
    expect(() => meeFilms({ root: MEE, files: ['meo.bravo.lottie'] })).toThrow('meo.bravo.lottie');
    expect(() => meeFilms({ root: MEE, files: ['mee.Bravo.lottie'] })).toThrow('mee.Bravo.lottie');
  });
});
