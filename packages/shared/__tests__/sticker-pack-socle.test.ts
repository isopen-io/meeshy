/**
 * LE SOCLE DE CHAQUE PACK OFFICIEL (#24016, norme du porteur du 2026-12-15, #23999) — chaque pack officiel Meeshy
 * porte `<pack>.texte`, `<pack>.heure` et `<pack>.position`, remplis à l'envoi, et au moins un direct (compte à
 * rebours ou trajet), dessinés dans SON style par `tools/stickers-generateurs/socle/`. Un sticker du socle déclare sa
 * sorte, sa donnée, 1 à 3 emoji, et son nom et ses mots-clés dans les sept langues ; le relevé des Instants a lu sa
 * ligne de donnée, si bien que le client sait où réécrire.
 *
 * Le socle se livre par familles de packs : `SANS_SOCLE` nomme ceux qui ne l'ont pas encore, et ne fait que
 * DIMINUER — un pack qui reçoit son socle doit en sortir, un pack qui le perd rougit.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { PACK_LANGUAGES } from '../types/content-pack';
import { STICKER_CATALOGUE_PACKS, type StickerCatalogueCore, type StickerCatalogueLanguageDoc } from '../types/sticker-catalogue';
import type { CatalogueInstantIndex } from '../types/sticker-catalogue-instants';
// @ts-expect-error -- module JavaScript du générateur, sans déclaration de types
import { plan } from '../../../tools/stickers-generateurs/socle/build.mjs';
// @ts-expect-error -- module JavaScript du générateur, sans déclaration de types
import { SOCLE_PACKS } from '../../../tools/stickers-generateurs/socle/packs.mjs';

const REPO = join(__dirname, '../../..');
const CATALOGUE = join(REPO, 'apps/web/public/stickers/catalogue');
const readJson = <T,>(path: string): T => JSON.parse(readFileSync(path, 'utf8')) as T;
const core = readJson<StickerCatalogueCore>(join(CATALOGUE, 'core.json')).stickers;
const relevé = readJson<CatalogueInstantIndex>(join(CATALOGUE, 'instants-lignes.json'));
const docs = PACK_LANGUAGES.map((language) => readJson<StickerCatalogueLanguageDoc>(join(CATALOGUE, `${language}.json`)));

/** Les packs officiels qui n'ont pas ENCORE leur socle : la liste ne fait que diminuer. */
const SANS_SOCLE: readonly string[] = [
  'mee-emotions', 'meo-emotions', 'mee-et-meo', 'animes', 'mee-moments', 'meo-moments',
  'langage-jeune', 'amis', 'amour', 'couple', 'famille', 'travail', 'metiers', 'metiers-route', 'actu', 'ecole',
  'main-calendrier', 'main-fetes', 'main-heure', 'main-lieux', 'main-meteo', 'humour', 'mots-doux', 'ras-le-bol', 'aie',
  'bouderie', 'defis',
  'monde-aplat', 'monde-trait', 'monde-papier', 'monde-bombe', 'monde-craie', 'monde-neon', 'animaux', 'situations',
  'trait-meo', 'trait-mee',
  'mdr', 'ptdr', 'moqueries', 'cheh', 'tu-deranges', 'je-denonce', 'non-merci', 'ghoste', 'ca-chauffe', 'il-fait-froid',
  'moqueurs-dessines', 'calendrier', 'meteo-fetes', 'lieux', 'monuments', 'duos', 'kawaii', 'droles', 'culture', 'geek',
];

const SOCLE = [
  { key: 'texte', datum: 'texte', sort: 'instant' },
  { key: 'heure', datum: 'heure', sort: 'instant' },
  { key: 'position', datum: 'lieu', sort: 'instant' },
] as const;
const keyOf = (entry: (typeof core)[number]): string => entry.n ?? entry.id.slice(entry.id.indexOf('.') + 1);
const official = STICKER_CATALOGUE_PACKS.map((pack) => pack.slug).filter((slug) => slug !== 'archive-v1');
const socleOf = (pack: string) => core.filter((entry) => entry.f === pack && /^socle-/.test(entry.id.slice(entry.id.indexOf('.') + 1)));
const graphemes = (text: string): number => [...new Intl.Segmenter('fr', { granularity: 'grapheme' }).segment(text)].length;

describe('le socle de chaque pack officiel (#24016)', () => {
  it('chaque pack qui a son socle porte texte, heure, position et au moins un direct ; les autres sont nommés', () => {
    const complete = (pack: string): boolean => {
      const mine = core.filter((entry) => entry.f === pack);
      return SOCLE.every(({ key, datum, sort }) => mine.some((entry) => keyOf(entry) === key && entry.d === datum && entry.o === sort)) && mine.some((entry) => entry.o === 'live');
    };
    expect(official.filter((pack) => !complete(pack)).sort()).toEqual([...SANS_SOCLE].sort());
  });

  it('chaque sticker du socle déclare sa sorte, sa donnée et 1 à 3 emoji, et se nomme dans les sept langues', () => {
    const stickers = official.flatMap(socleOf);
    expect(stickers.length).toBeGreaterThan(0);
    stickers.forEach((entry) => {
      expect(['instant', 'live']).toContain(entry.o);
      expect(entry.d).toBeDefined();
      expect(graphemes(entry.e ?? '')).toBeGreaterThanOrEqual(1);
      expect(graphemes(entry.e ?? '')).toBeLessThanOrEqual(3);
      expect(entry.k.length).toBeGreaterThanOrEqual(3);
      docs.filter((doc) => doc.lang !== 'fr').forEach((doc) => {
        expect(doc.titles[entry.id], `${entry.id} sans titre en ${doc.lang}`).toBeTruthy();
        entry.k.forEach((word) => expect(doc.keywords[word], `« ${word} » sans traduction en ${doc.lang}`).toBeTruthy());
      });
    });
  });

  it('chaque dessin et chaque entrée du socle sont ceux que le générateur produit : rien n’est retouché à la main', () => {
    const byLang = Object.fromEntries(docs.map((doc) => [doc.lang, doc]));
    type Planned = { readonly id: string; readonly file: string; readonly svg: string; readonly entry: Record<string, unknown>; readonly titles: Record<string, string> };
    (plan(SOCLE_PACKS, byLang) as readonly Planned[]).forEach(({ id, file, svg, entry, titles }) => {
      expect(readFileSync(file, 'utf8') === svg, `${id} : le dessin a dérivé du générateur`).toBe(true);
      const { f: _f, n: _n, o: _o, ...served } = core.find((sticker) => sticker.id === id) as unknown as Record<string, unknown>;
      const { f: _pf, ...planned } = entry;
      expect(served).toEqual(planned);
      Object.entries(titles).forEach(([lang, title]) => expect(byLang[lang]?.titles[id]).toBe(title));
    });
  });

  it('le relevé a lu la ligne de donnée de chaque sticker du socle, dans une police du catalogue', () => {
    official.flatMap(socleOf).forEach((entry) => {
      const lines = relevé.items[entry.id]?.lines ?? [];
      expect(lines.length, `${entry.id} sans ligne relevée`).toBeGreaterThan(0);
      const wanted = entry.o === 'live' ? ['texte', 'distance'] : [SOCLE.find(({ key }) => key === keyOf(entry))?.datum];
      expect(lines.some((line) => wanted.includes(line.datum)), `${entry.id} : ${JSON.stringify(lines.map((line) => line.datum))}`).toBe(true);
    });
  });
});
